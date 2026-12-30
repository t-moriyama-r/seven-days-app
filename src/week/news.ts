import { DAY, HOUR, LIMITS } from '../core/config.ts';
import { all, one, rateLimit, run, st, SUBJECT } from '../core/db.ts';
import { MailRefused, type Deps } from '../core/deps.ts';
import { alive, MATCH_MS } from './rules.ts';
// マッチと新しいメッセージのお知らせ。画面を見ている人に送らないよう、10分待ち、その間に見たら送らない

const WAIT = LIMITS.newsWaitMinutes * 60_000, KEEP = LIMITS.mailHours * HOUR;
const put = (kind: 'match' | 'talk', due: string, from: string) => `INSERT INTO news_queue (user_id,kind,id,since,next_at,until) SELECT u.id,'${kind}',lower(hex(randomblob(16))),?1,${due},${due}+${KEEP} FROM ${from} AND u.status='active' AND u.news=1 ON CONFLICT DO UPDATE SET until=MAX(until,excluded.until)`; // もう待っている行があれば、消す時刻だけを延ばす
/** できたマッチを、先にいいねを送っていた人に知らせる文。あとから押した人は、画面で見ている */
export const queueMatch = (d: Deps, matchId: string, to: string) => st(d, put('match', `?1+${WAIT}`, 'matches m JOIN users u ON u.id=?3 WHERE m.id=?2'), d.now(), matchId, to);
/** いま届いたメッセージを、相手に知らせる文。前に知らせてから1日たつまでは、待ってから送る */
export const queueTalk = (d: Deps, matchId: string, from: string) => st(d, put('talk', `MAX(?1+${WAIT},u.news_at+${DAY})`, 'matches m JOIN users u ON u.id=CASE WHEN m.a_id=?3 THEN m.b_id ELSE m.a_id END WHERE m.id=?2 AND m.last_at=?1 AND m.last_sender=?3'), d.now(), matchId, from);

const mine = (u: string, now: string) => `matches m WHERE (m.a_id=${u} OR m.b_id=${u}) AND ${alive(now)}`;
/** 続いているマッチに、まだ読んでいないメッセージがあるか */
const UNREAD = (u: string, now: string, more = '') => `EXISTS (SELECT 1 FROM ${mine(u, now)} AND m.last_sender<>${u} AND m.last_at>CASE WHEN m.a_id=${u} THEN m.a_read_at ELSE m.b_read_at END ${more})`;
/** SQL: q の行を、いまも知らせてよいか。終わったマッチと、もう読んだメッセージのことは知らせない */
const WANTED = `CASE WHEN q.kind='match' THEN EXISTS (SELECT 1 FROM ${mine('q.user_id', '?1')} AND m.created_at>=q.since) ELSE ${UNREAD('q.user_id', '?1', 'AND m.last_at>=q.since')} END`;
/** チャットの一覧を見た。並べる前に消すので、そのあとに届いた分は、また知らせる */
export const seenAll = (d: Deps, me: string) => run(d, 'DELETE FROM news_queue WHERE user_id=?', me);
/** チャットを読んだ。ほかに読んでいないものがなければ、もう知らせない */
export const seenTalk = (d: Deps, me: string) => st(d, `DELETE FROM news_queue WHERE user_id=?1 AND kind='talk' AND NOT ${UNREAD('?1', '?2')}`, me, d.now());
/** お知らせを受け取るかを変える。止めたら、送る前の分も消す */
export const setNews = (d: Deps, me: string, on: boolean) => d.db.batch([st(d, "UPDATE users SET news=?2 WHERE id=?1 AND status='active'", me, on ? 1 : 0), ...(on ? [] : [st(d, 'DELETE FROM news_queue WHERE user_id=?', me)])]);

const LINE = { match: `新しいマッチがあります。${MATCH_MS / DAY}日たつと消えます。`, talk: '新しいメッセージが届いています。' };
/** 今日送った数の名前。メール会社の1日と同じく、UTCの日付で数える */
const today = (d: Deps) => `news:${new Date(d.now()).toISOString().slice(0, 10)}`;
/** 今日の上限に届いていれば、運営の「はじめ」に出す文 */
export const newsText = async (d: Deps) => ((await one(d, 'SELECT 1 FROM rate_limits WHERE k=? AND n>=?', today(d), LIMITS.newsMailsPerDay)) ? `マッチと新しいメッセージのお知らせが、今日の上限の${LIMITS.newsMailsPerDay}通に届きました。続くようなら、docs/limits.md の「足りなくなったら」を見てください。` : null);
/** 多くても max 人に送り、試した数を返す。マッチを先にし、同じ人の分は1通にまとめる。送る前に次に試す時刻を書くので、同時に動いても同じ人には送らない */
export async function sendNews(d: Deps, max: number): Promise<number> {
  const now = d.now(); // 時刻が来ても、いまは知らせることがない分は、送らずに消す。1人も送れない回でも、ここまでは行う
  await run(d, `DELETE FROM news_queue AS q WHERE until<=?1 OR (next_at<=?1 AND NOT ${WANTED})`, now); if (max <= 0) return 0;
  const list = await all<{ user_id: string }>(d, "SELECT user_id FROM news_queue WHERE next_at<=? GROUP BY user_id ORDER BY MAX(kind='match') DESC, MIN(next_at) LIMIT ?", now, max); let n = 0;
  for (const { user_id: u } of list) {
    if (!(await rateLimit(d, today(d), LIMITS.newsMailsPerDay, DAY))) break; // 残りは、日が変わるか、24時間たって消えるまで待つ
    const unused = () => run(d, 'UPDATE rate_limits SET n=n-1 WHERE k=?', today(d));
    // 一緒に送るのは、時刻が来た分と、起きてから10分待っているだけの分。やり直しのときは、前と同じ番号で同じ文になるように、前に試した分だけにする
    const rows = await all<{ kind: 'match' | 'talk'; id: string; email_enc: string }>(d, `UPDATE news_queue AS q SET tries=tries+1, next_at=?1+60000*MIN(60, 5<<MIN(tries,4)) WHERE user_id=?2 AND (next_at<=?1 OR (next_at<=since+${WAIT} AND (kind='match' OR EXISTS (SELECT 1 FROM users WHERE id=?2 AND news_at+${DAY}<=?1)))) AND ${WANTED}
      AND EXISTS (SELECT 1 FROM news_queue x WHERE x.user_id=?2 AND x.next_at<=?1) AND (tries>0 OR NOT EXISTS (SELECT 1 FROM news_queue x WHERE x.user_id=?2 AND x.tries>0))
      RETURNING kind, id, (SELECT email_enc FROM users WHERE id=user_id) AS email_enc`, now, u);
    if (!rows.length) { await unused(); continue; } // ほかの回が先に送ったか、本人が見たか、止めた
    rows.sort((a, b) => (a.kind < b.kind ? -1 : 1)); n++;
    try {
      await d.mailer.send({ id: rows.map((r) => r.id).join('-'), to: await d.keys.open('email:' + u, rows[0]!.email_enc), subject: SUBJECT, text: `${rows.map((r) => LINE[r.kind]).join('\n')}\nログインしてご確認ください。\n\nこのお知らせは、マイページの「メールのお知らせ」で止められます。` });
    } catch (e) {
      const refused = e instanceof MailRefused; console.error(refused ? 'news mail refused' : 'news mail failed');
      if (!refused) { await unused(); break; } // ほかの人も送れない見込みが高いので、次の回まで待つ
    }
    await d.db.batch([...rows.map((r) => st(d, 'DELETE FROM news_queue WHERE user_id=? AND kind=? AND id=?', u, r.kind, r.id)), ...(rows.some((r) => r.kind === 'talk') ? [st(d, "UPDATE users SET news_at=? WHERE id=? AND status='active'", now, u), st(d, "UPDATE news_queue SET next_at=MAX(next_at,?1), until=MAX(until,?2) WHERE user_id=?3 AND kind='talk'", now + DAY, now + DAY + KEEP, u)] : [])]); // 送っている間に届いた分も、1日待つ
  }
  return n;
}
