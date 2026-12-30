import { config, DAY, HOUR, isOpen, LIMITS, OPEN_AREAS, REGIONS } from './config.ts';
import { all, one, OPERATOR_SUBJECT, queueMail, rateLimit, run, st } from './db.ts';
import { MailRefused, type Deps } from './deps.ts';
// 首都圏の外で待っている人に、地域が開いたことを知らせる。運営が画面から始め、定期処理が少しずつ送る

export interface Waiting { area: string; n: number; sending: number; stuck: number }
/** 地域ごとの、待っている人、いま知らせている人、送れずに止まっている人の数 */
export const waiting = (d: Deps) => all<Waiting>(d, 'SELECT area, COUNT(*) AS n, COUNT(next_at) AS sending, SUM(next_at IS NULL AND first_at IS NOT NULL) AS stuck FROM waitlist GROUP BY area ORDER BY n DESC, area');
/** メール会社が番号を覚えているのは24時間。これより前に最初に試したものは、同じ番号でやり直さない */
const since = (d: Deps) => d.now() - LIMITS.mailHours * HOUR;
/** 知らせ始める。止まっている人も、もう一度始める。24時間のうちは同じ番号を使うので、もう届いていた人にも2回は届かない。返す値は、始めた人数 */
export async function startOpened(d: Deps, area: string, actor: string): Promise<number> {
  if (!isOpen(area)) return 0;
  const r = await d.db.batch([
    st(d, "INSERT INTO audit_log (actor,action,target,at) SELECT ?2,'area_open',?1,?3 WHERE EXISTS (SELECT 1 FROM waitlist WHERE area=?1 AND next_at IS NULL)", area, actor, d.now()),
    st(d, 'UPDATE waitlist SET next_at=?2, notice_id=CASE WHEN first_at>?3 THEN notice_id ELSE lower(hex(randomblob(16))) END, first_at=CASE WHEN first_at>?3 THEN first_at END WHERE area=?1 AND next_at IS NULL', area, d.now(), since(d)),
  ]);
  return r[1]!.meta.changes;
}
/** 多くても max 人に送る。送る前に次に試す時刻を書くので、同時に動いても同じ人には送らない。送れた人は消し、送れなかった人は残す。
 *  消すのは番号が同じ行だけなので、送っている間に本人が別の地域で待ち直しても、その記録は残る */
export async function sendOpened(d: Deps, max: number): Promise<void> {
  if (max <= 0) return;
  const due = 'next_at<=?1 AND area IN (SELECT value FROM json_each(?2))', open = JSON.stringify([...OPEN_AREAS, ...Object.keys(REGIONS).filter(isOpen)]);
  const [stop, list] = await d.db.batch<{ email_hash: string }>([
    st(d, 'UPDATE waitlist SET next_at=NULL WHERE next_at<=?1 AND first_at<=?2', d.now(), since(d)),
    st(d, `SELECT email_hash FROM waitlist WHERE ${due} ORDER BY next_at LIMIT ?3`, d.now(), open, max)]);
  let stuck = stop!.meta.changes;
  for (const { email_hash: h } of list!.results) {
    if (!(await rateLimit(d, `open:${new Date(d.now()).toISOString().slice(0, 10)}`, LIMITS.openMailsPerDay, DAY))) break; // メール会社の1日と同じく、UTCの日付で数える
    // 間は5分から広がって、長くて1時間
    const w = await one<{ area: string; email_enc: string; notice_id: string }>(d, `UPDATE waitlist SET first_at=COALESCE(first_at,?1), next_at=?1+MIN(3600000, MAX(300000, ?1-COALESCE(first_at,?1))) WHERE email_hash=?3 AND ${due} RETURNING area, email_enc, notice_id`, d.now(), open, h);
    if (!w) continue; // ほかの回が先に送ったか、本人が登録したか、待ち直した
    try {
      await d.mailer.send({ id: w.notice_id, to: await d.keys.open('wait:' + h, w.email_enc), subject: `${w.area}でも始まりました`, text: `「${config.serviceName}」に、${w.area}でも登録できるようになりました。ログインの画面から、このメールアドレスで登録できます。\n\n開いたら知らせてほしいと残してくださった方に、1回だけ送っています。残していただいた地域とメールアドレスは、このメールを送ったら消します。` });
    } catch (e) {
      // 断られるのは、多くは文面か設定の間違い。人は消さずに止め、直したあとに運営が画面からもう一度始める
      const refused = e instanceof MailRefused; console.error(refused ? 'open mail refused' : 'open mail failed'); if (refused) stuck += await run(d, 'UPDATE waitlist SET next_at=NULL WHERE notice_id=?', w.notice_id);
      break; // ほかの人も送れない見込みが高いので、次の回まで待つ
    }
    await run(d, 'DELETE FROM waitlist WHERE email_hash=? AND notice_id=?', h, w.notice_id);
  }
  if (stuck && (await rateLimit(d, 'tell:open', 1, 12 * HOUR))) await (await queueMail(d, null, OPERATOR_SUBJECT, '地域が開いた知らせを、送れなかった人がいます。運営の画面の「待っている人」で確かめてください。')).run();
}
