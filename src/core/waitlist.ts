import { config, DAY, HOUR, isOpen, LIMITS, OPEN_AREAS, REGIONS } from './config.ts';
import { all, one, OPERATOR_SUBJECT, queueMail, rateLimit, run, st } from './db.ts';
import { MailRefused, type Deps } from './deps.ts';
import { signup } from './signup.ts';
// 首都圏の外で待っている人に、地域が開いたことを知らせる。運営が画面から始め、定期処理が少しずつ送る

/** 始めたのに、いまは送る予定がない人。断られた、24時間送れなかった、地域が閉じ直された、控えから戻した、のどれか */
const STUCK = 'next_at IS NULL AND notice_id IS NOT NULL';
export interface Waiting { area: string; n: number; sending: number; stuck: number }
/** 地域ごとの、待っている人、いま知らせている人、送れずに止まっている人の数 */
export const waiting = (d: Deps) => all<Waiting>(d, `SELECT area, COUNT(*) AS n, COUNT(next_at) AS sending, SUM(${STUCK}) AS stuck FROM waitlist GROUP BY area ORDER BY n DESC, area`);
export const stuckCount = async (d: Deps) => (await one<{ n: number }>(d, `SELECT COUNT(*) AS n FROM waitlist WHERE ${STUCK}`))!.n;
export const stuckText = (n: number) => `地域が開いたことを知らせるメールを、送れずに止まっている人が${n}人います。運営の画面の「待っている人」で確かめてください。`;
/** 止まっている人が残っている間は、半日ごとに運営へ知らせる。新しい登録を止めている間は、始め直せないので知らせない。同じメール会社で送るので、これが届かないときのために「はじめ」の画面にも出す */
export async function tellStuck(d: Deps): Promise<void> {
  const n = await stuckCount(d); if (n && !(await signup(d)).stopped && (await rateLimit(d, 'tell:open', 1, LIMITS.remindEveryHours * HOUR))) await (await queueMail(d, null, OPERATOR_SUBJECT, stuckText(n))).run();
}
/** 続けて失敗したときに、少し休むための数 */
const MISS = 'open:miss';
/** 知らせ始める。止まっている人も、もう一度始める。番号はそのままにして、送る直前に、まだ使えるかを確かめる。返す値は、始めた人数 */
export async function startOpened(d: Deps, area: string, actor: string): Promise<number> {
  if (!isOpen(area)) return 0;
  const r = await d.db.batch([
    st(d, "INSERT INTO audit_log (actor,action,target,at) SELECT ?2,'area_open',?1,?3 WHERE EXISTS (SELECT 1 FROM waitlist WHERE area=?1 AND next_at IS NULL)", area, actor, d.now()),
    st(d, 'UPDATE waitlist SET next_at=?2, tries=0, notice_id=COALESCE(notice_id, lower(hex(randomblob(16)))) WHERE area=?1 AND next_at IS NULL', area, d.now()),
    st(d, 'DELETE FROM rate_limits WHERE k=?', MISS), // 設定を直したあとは、休まずにすぐ試す
  ]);
  return r[1]!.meta.changes;
}
/** 多くても max 人に送る。送る前に次に試す時刻を書くので、同時に動いても同じ人には送らない。送れた人は消し、送れなかった人は残す。
 *  消すのは番号が同じ行だけなので、送っている間に本人が別の地域で待ち直しても、その記録は残る */
export async function sendOpened(d: Deps, max: number): Promise<void> {
  const { stopped, at } = await signup(d); if (stopped) return; // 「登録できます」と知らせても登録できないので、受け付けを始めるまで、そのまま待つ
  const now = d.now(), old = now - LIMITS.mailHours * HOUR, open = JSON.stringify([...OPEN_AREAS, ...Object.keys(REGIONS).filter(isOpen)]), due = 'next_at<=?1 AND area IN (SELECT value FROM json_each(?2))';
  // 閉じ直した地域の人と、始めてから1回は試して、最初から24時間たった人は止める。1人も送れない回でも、ここまでは行う。
  // 受け付けを始め直してから24時間は、待っていた間の分で止めてしまわないように、時間では止めない
  await run(d, 'UPDATE waitlist SET next_at=NULL WHERE next_at IS NOT NULL AND (area NOT IN (SELECT value FROM json_each(?2)) OR (next_at<=?1 AND tries>0 AND first_at<=?3 AND ?4<=?3))', now, open, old, at);
  if (max <= 0 || (await one(d, 'SELECT 1 FROM rate_limits WHERE k=? AND n>=? AND expires_at>?', MISS, LIMITS.openMissesPerHour, now))) return;
  const today = `open:${new Date(now).toISOString().slice(0, 10)}`; // メール会社の1日と同じく、UTCの日付で数える
  const list = await all<{ email_hash: string }>(d, `SELECT email_hash FROM waitlist WHERE ${due} ORDER BY next_at LIMIT ?3`, now, open, max);
  for (const { email_hash: h } of list) {
    if (!(await rateLimit(d, today, LIMITS.openMailsPerDay, DAY))) break;
    // メール会社が番号を覚えている24時間は同じものを使い、もう届いていた人にも2回は届かないようにする。間は5分から広がって、長くて1時間
    const w = (await d.db.batch<{ area: string; email_enc: string; notice_id: string }>([
      st(d, 'DELETE FROM waitlist AS w WHERE w.email_hash=? AND EXISTS (SELECT 1 FROM banned b WHERE b.person_key=w.person_key AND b.until>?)', h, now), // 登録を断る人には送らず、消す
      st(d, `UPDATE waitlist SET tries=tries+1, notice_id=CASE WHEN first_at<=?4 THEN lower(hex(randomblob(16))) ELSE notice_id END, first_at=CASE WHEN first_at>?4 THEN first_at ELSE ?1 END, next_at=?1+60000*MIN(60, 5<<tries)
      WHERE email_hash=?3 AND ${due} RETURNING area, email_enc, notice_id`, now, open, h, old)]))[1]!.results[0];
    const unused = () => run(d, 'UPDATE rate_limits SET n=n-1 WHERE k=?', today); // 送れなかった分は、1日の数に入れない
    if (!w) { await unused(); continue; } // ほかの回が先に送ったか、本人が登録したか、待ち直したか、登録を断る人だった
    try {
      await d.mailer.send({ id: w.notice_id, to: await d.keys.open('wait:' + h, w.email_enc), subject: `${w.area}でも始まりました`, text: `「${config.serviceName}」に、${w.area}でも登録できるようになりました。ログインの画面から、このメールアドレスで登録できます。\n\n開いたら知らせてほしいと残してくださった方に、1回だけ送っています。残していただいた地域とメールアドレスは、このメールを送ったら消します。` });
    } catch (e) {
      // 断られるのは、多くは文面か設定の間違い。人は消さずに止め、直したあとに運営が画面からもう一度始める
      const refused = e instanceof MailRefused; console.error(refused ? 'open mail refused' : 'open mail failed'); if (refused) await run(d, 'UPDATE waitlist SET next_at=NULL WHERE notice_id=?', w.notice_id);
      await unused(); await rateLimit(d, MISS, LIMITS.openMissesPerHour, HOUR);
      break; // ほかの人も送れない見込みが高いので、次の回まで待つ
    }
    await run(d, 'DELETE FROM waitlist WHERE email_hash=? AND notice_id=?', h, w.notice_id);
  }
}
