import { DAY, LIMITS, URGENT } from '../core/config.ts';
import { randomId } from '../core/crypto.ts';
import { all, dropFiles, dropped, one, queueStop, rateLimit, run, sendOnce, sendStop, st, SUBJECT, tellOperator, willDropOf } from '../core/db.ts';
import type { Deps, User } from '../core/deps.ts';
import { FROM, keepApart, VISIBLE, type Card } from '../core/people.ts';
import { stopText, type Notice } from '../core/stop.ts';
import { jstDay } from '../core/util.ts';
import { queueMatch, queueTalk, seenTalk } from './news.ts';
import { alive, endedAt, KEEP_MS, MATCH_MS } from './rules.ts';

const MONTH = `strftime('%Y-%m', m.created_at/1000+32400, 'unixepoch')`;
/** 件数を足す文。where に当たるマッチの数を、マッチした月ごとに数える */
const count = (d: Deps, k: string, where: string, ...p: (string | number)[]) => st(d, `INSERT INTO stats (month,k,n) SELECT ${MONTH}, '${k}', COUNT(*) FROM matches m WHERE ${where} GROUP BY 1
  ON CONFLICT(month,k) DO UPDATE SET n=n+excluded.n`, ...p);

// ---- いいねとマッチ ----
export async function like(d: Deps, me: User, other: Card): Promise<{ matchId: string | null } | { error: string }> {
  const now = d.now();
  if (!other.liked) {
    // 届いたいいねに返すときは、1日の上限に数えない
    if (!other.likes_me && !(await rateLimit(d, `like:${me.id}:${jstDay(now)}`, LIMITS.likesPerDay, 2 * DAY))) return { error: `今日のいいねは${LIMITS.likesPerDay}人までです。日付が変わると、また送れます。` };
    await run(d, `INSERT OR IGNORE INTO likes (from_id,to_id,created_at) SELECT ?1,u.id,?3 ${FROM} WHERE ${VISIBLE} AND u.id=?2 AND EXISTS (SELECT 1 FROM users WHERE id=?1 AND status='active')`, me.id, other.id, now); // 画面に出したあとで、どちらかが使えなくなったかもしれない
  }
  const [a, b] = me.id < other.id ? [me.id, other.id] : [other.id, me.id], id = randomId();
  // 4つをまとめて行う。同時に押されても、マッチは1つしかできない
  await d.db.batch([
    st(d, `INSERT INTO matches (id,a_id,b_id,a_name,b_name,created_at,expires_at,last_at)
      SELECT ?1, a.id, b.id, pa.nickname, pb.nickname, ?4, ?5, ?4 FROM users a JOIN users b ON b.id=?3 JOIN profiles pa ON pa.user_id=a.id JOIN profiles pb ON pb.user_id=b.id
      WHERE a.id=?2 AND a.status='active' AND b.status='active'
        AND EXISTS (SELECT 1 FROM likes WHERE from_id=?2 AND to_id=?3) AND EXISTS (SELECT 1 FROM likes WHERE from_id=?3 AND to_id=?2)
        AND NOT EXISTS (SELECT 1 FROM pairs WHERE a_key=MIN(a.person_key,b.person_key) AND b_key=MAX(a.person_key,b.person_key))
        AND NOT EXISTS (SELECT 1 FROM blocks WHERE (from_key=a.person_key AND to_key=b.person_key) OR (from_key=b.person_key AND to_key=a.person_key))`, id, a, b, now, now + MATCH_MS),
    st(d, `INSERT INTO pairs (a_key,b_key) SELECT MIN(a.person_key,b.person_key), MAX(a.person_key,b.person_key) FROM matches m JOIN users a ON a.id=m.a_id JOIN users b ON b.id=m.b_id WHERE m.id=?`, id),
    st(d, 'DELETE FROM likes WHERE EXISTS (SELECT 1 FROM matches WHERE id=?1) AND ((from_id=?2 AND to_id=?3) OR (from_id=?3 AND to_id=?2))', id, a, b),
    count(d, 'matched', 'm.id=?', id), queueMatch(d, id, other.id),
  ]);
  return { matchId: (await matchFor(d, me.id, id))?.id ?? null };
}

// ---- 生きているマッチ ----
export interface Match {
  id: string; other: string; name: string; created_at: number; expires_at: number | null; kept_at: number | null;
  my_met: number | null; other_met: number | null; read_at: number; last_at: number; last_sender: string | null; photo: number;
}
const side = (a: string, b: string) => `CASE WHEN m.a_id=?1 THEN ${a} ELSE ${b} END`;
const MATCH = `SELECT m.id, ${side('m.b_id', 'm.a_id')} AS other, COALESCE((SELECT nickname FROM profiles WHERE user_id=${side('m.b_id', 'm.a_id')}), ${side('m.b_name', 'm.a_name')}) AS name, m.created_at, m.expires_at, m.kept_at,
  ${side('m.a_met_at', 'm.b_met_at')} AS my_met, ${side('m.b_met_at', 'm.a_met_at')} AS other_met, ${side('m.a_read_at', 'm.b_read_at')} AS read_at, m.last_at, m.last_sender,
  EXISTS (SELECT 1 FROM photos f WHERE f.user_id=${side('m.b_id', 'm.a_id')} AND f.status='approved') AS photo
  FROM matches m WHERE (m.a_id=?1 OR m.b_id=?1) AND ${alive('?2')}`;
export const matchFor = (d: Deps, me: string, id: string) => one<Match>(d, `${MATCH} AND m.id=?3`, me, d.now(), id);
/** 消えるのが早い順。残ったチャットはそのあと、新しい順 */
export const myMatches = (d: Deps, me: string) => all<Match>(d, `${MATCH} ORDER BY m.expires_at IS NULL, m.expires_at, m.last_at DESC`, me, d.now());
export const matchWith = (d: Deps, me: string, other: string) => one<Match>(d, `${MATCH} AND (m.a_id=?3 OR m.b_id=?3)`, me, d.now(), other);
export const unread = async (d: Deps, me: string) => (await one<{ n: number }>(d, `SELECT COUNT(*) AS n FROM matches m WHERE (m.a_id=?1 OR m.b_id=?1) AND ${alive('?2')}
  AND m.last_sender<>?1 AND m.last_at>${side('m.a_read_at', 'm.b_read_at')}`, me, d.now()))!.n;

export interface Msg { seq: number; mine: boolean; text: string; at: number }
export async function messages(d: Deps, me: string, matchId: string, after: number | undefined = undefined, before = Number.MAX_SAFE_INTEGER, limit = LIMITS.messagesPerPage): Promise<Msg[]> {
  const rows = await all<{ seq: number; sender_id: string; body_enc: string; created_at: number }>(d, `SELECT * FROM (SELECT * FROM messages WHERE match_id=? AND seq>? AND seq<? ORDER BY ${after === undefined ? 'seq DESC' : 'seq'} LIMIT ?) ORDER BY seq`, matchId, after ?? 0, before, limit);
  return Promise.all(rows.map(async (r) => ({ seq: r.seq, mine: r.sender_id === me, text: await d.keys.open('msg:' + matchId, r.body_enc), at: r.created_at })));
}
/** 同じ番号の同じ文を見分ける、照合用の値 */
const onceOf = (d: Deps, me: string, no: string | null, text: string) => no && d.keys.hash('once', [me, no, text].join('\0'));
/** 同じ番号の同じ文が、もう届いているか */
export async function arrived(d: Deps, me: string, matchId: string, text: string, no: string | null): Promise<boolean> { const once = await onceOf(d, me, no, text); return !!once && !!(await one(d, 'SELECT 1 FROM messages WHERE match_id=? AND once=?', matchId, once)); }
/** 生きているかを、書き込む文の中で確かめる。期限と同時に送っても入らない。
 *  no は画面が付けた番号。同じ番号で同じ文が何回、同時に届いても、残るのは1通だけ。文を直してから送ったものは、別の1通になる */
export async function send(d: Deps, me: string, matchId: string, text: string, no: string | null = null): Promise<boolean> {
  const now = d.now(), body = await d.keys.seal('msg:' + matchId, text), once = await onceOf(d, me, no, text), mine = `m.id=?1 AND (m.a_id=?2 OR m.b_id=?2) AND ${alive('?3')}`;
  const r = await d.db.batch([
    st(d, `INSERT INTO messages (match_id,sender_id,body_enc,created_at,once) SELECT m.id,?2,?4,?3,?5 FROM matches m WHERE ${mine} ON CONFLICT DO NOTHING`, matchId, me, now, body, once),
    count(d, 'talked', `${mine} AND (m.talked | CASE WHEN m.a_id=?2 THEN 1 ELSE 2 END)=3 AND m.talked<>3`, matchId, me, now), // 2人とも1通は送ったマッチ
    st(d, `UPDATE matches AS m SET last_at=?3, last_sender=?2, talked=m.talked | CASE WHEN m.a_id=?2 THEN 1 ELSE 2 END WHERE ${mine}
      AND EXISTS (SELECT 1 FROM messages WHERE seq=(SELECT MAX(seq) FROM messages WHERE match_id=?1) AND sender_id=?2 AND created_at=?3)`, matchId, me, now), // もう届いていたときは、最後の時刻を変えない
    queueTalk(d, matchId, me),
  ]);
  return r[0]!.meta.changes === 1 || (await arrived(d, me, matchId, text, no));
}
export const markRead = (d: Deps, me: string, id: string, upTo: number) => d.db.batch([st(d, 'UPDATE matches SET a_read_at=CASE WHEN a_id=?1 THEN ?2 ELSE a_read_at END, b_read_at=CASE WHEN b_id=?1 THEN ?2 ELSE b_read_at END WHERE id=?3 AND (a_id=?1 OR b_id=?1)', me, upTo, id), seenTalk(d, me)]);

/** 「会った」を押す。2人目が押したときに、同じ文の中で時計を外す */
export async function met(d: Deps, me: string, matchId: string): Promise<boolean> {
  const now = d.now(), mine = `m.id=?1 AND (m.a_id=?2 OR m.b_id=?2) AND m.kept_at IS NULL AND ${alive('?3')}`, both = '(CASE WHEN m.a_id=?2 THEN m.b_met_at ELSE m.a_met_at END) IS NOT NULL';
  const r = await d.db.batch([
    count(d, 'kept', `${mine} AND ${both}`, matchId, me, now),
    st(d, `UPDATE matches AS m SET a_met_at=CASE WHEN m.a_id=?2 THEN COALESCE(m.a_met_at,?3) ELSE m.a_met_at END, b_met_at=CASE WHEN m.b_id=?2 THEN COALESCE(m.b_met_at,?3) ELSE m.b_met_at END,
      kept_at=CASE WHEN ${both} THEN ?3 END, expires_at=CASE WHEN ${both} THEN NULL ELSE m.expires_at END WHERE ${mine}`, matchId, me, now),
  ]);
  return r[1]!.meta.changes === 1;
}

// ---- 終わり ----
type Reason = 'ended' | 'blocked' | 'left' | 'suspended';
/** 当たるマッチをその場で終わらせる文。where では m と ?2 以降を使う */
const endWhere = (d: Deps, reason: Reason, where: string, ...p: string[]) => [
  count(d, 'ended', `${alive('?1')} AND m.kept_at IS NULL AND ${where}`, d.now(), ...p),
  st(d, `UPDATE matches AS m SET ended_at=?1, end_reason='${reason}' WHERE ${alive('?1')} AND ${where}`, d.now(), ...p),
];
export const end = (d: Deps, me: string, matchId: string) => d.db.batch(endWhere(d, 'ended', 'm.id=?2 AND (m.a_id=?3 OR m.b_id=?3)', matchId, me));
/** 印の、その人の側の期限。画面を開いている間に退会していれば、退会したときと同じく1年にする */
const goneUntil = (u: string) => `CASE WHEN NOT EXISTS (SELECT 1 FROM users x WHERE x.person_key=${u}.person_key AND x.status<>'left') THEN ?3 END`;
export const block = (d: Deps, me: string, other: string) => d.db.batch([
  st(d, `INSERT OR IGNORE INTO blocks (from_key,to_key,from_until,to_until) SELECT a.person_key,b.person_key,${goneUntil('a')},${goneUntil('b')} FROM users a JOIN users b ON b.id=?2 WHERE a.id=?1`, me, other, d.now() + LIMITS.personKeyDays * DAY),
  st(d, 'DELETE FROM likes WHERE (from_id=?1 AND to_id=?2) OR (from_id=?2 AND to_id=?1)', me, other),
  ...endWhere(d, 'blocked', 'm.a_id=MIN(?2,?3) AND m.b_id=MAX(?2,?3)', me, other),
]);
/** 本人の情報をすぐ消す文。行は通報に備えて30日だけ残す(中身は照合用の値だけ) */
const leaving = (d: Deps, id: string, key: string, waitlistToo: boolean) => [
  ...endWhere(d, 'left', '(m.a_id=?2 OR m.b_id=?2)', id),
  ...keepApart(d, key, d.now() + LIMITS.personKeyDays * DAY),
  ...['profiles', 'photos', 'age_checks', 'sessions', 'mail_queue', 'news_queue'].map((t) => st(d, `DELETE FROM ${t} WHERE user_id=?`, id)),
  st(d, 'DELETE FROM likes WHERE from_id=?1 OR to_id=?1', id), st(d, 'DELETE FROM passes WHERE from_id=?1 OR to_id=?1', id),
  ...(waitlistToo ? ['login_codes', 'waitlist'] : ['login_codes']).map((t) => st(d, `DELETE FROM ${t} WHERE email_hash=(SELECT email_hash FROM users WHERE id=?)`, id)),
  st(d, "UPDATE users SET status='left', left_at=?2, email_hash=NULL, email_enc=NULL, gender=NULL, birth_year=NULL, area=NULL, age_status='none' WHERE id=?1", id, d.now()),
];
/** 退会 */
export async function leave(d: Deps, id: string, waitlistToo = true): Promise<void> {
  const who = await one<{ person_key: string }>(d, 'SELECT person_key FROM users WHERE id=?', id); if (!who) return;
  await dropFiles(d, dropped((await d.db.batch([willDropOf(d, id), ...leaving(d, id, who.person_key, waitlistToo)]))[0]));
}
/** 登録し直しを断る印。書けたら、首都圏の外で待っている情報も同じまとまりで消す。free なら、いま使っている登録がないときだけ書く。log は、同じまとまりで書く記録。返す値は、書けたか */
export async function ban(d: Deps, key: string, free = false, log: D1PreparedStatement[] = []): Promise<boolean> {
  const until = d.now() + LIMITS.personKeyDays * DAY;
  const r = await d.db.batch([st(d, `INSERT OR REPLACE INTO banned (person_key,until) SELECT ?1,?2 ${free ? "WHERE NOT EXISTS (SELECT 1 FROM users WHERE person_key=?1 AND status='active')" : ''}`, key, until),
    st(d, 'DELETE FROM waitlist WHERE person_key=?1 AND EXISTS (SELECT 1 FROM banned WHERE person_key=?1 AND until=?2)', key, until), ...log]);
  return r[0]!.meta.changes > 0;
}
const ACTIVE = "EXISTS (SELECT 1 FROM users WHERE id=?1 AND status='active')", UNSENT = `SELECT id FROM mail_queue WHERE user_id=?1 AND kind='stop' AND NOT ${ACTIVE}`;
/** 止める文。1つ目は、本人に知らせたかの記録で、使っていた人だけに書く。探して止めたときは、その理由の記録も、止めた時刻と同じ時刻で書く。over なら、先に止めた人のお知らせがまだ送れていないときも、それを消して書く。queue は、記録と同じまとまりで控えるお知らせ */
const stopping = (d: Deps, id: string, tell: Notice | undefined, over: boolean, queue: D1PreparedStatement[] = []) => {
  const due = over ? `(${ACTIVE} OR EXISTS (${UNSENT}))` : ACTIVE, now = d.now();
  return [
    ...(tell ? [st(d, `INSERT INTO audit_log (actor,action,target,at,note) SELECT ?2,?3,?1,?4,?5 WHERE ${due}`, id, tell.by, tell.why ? 'stop_told' : 'stop_quiet', now, tell.why)] : []),
    ...(tell?.found ? [st(d, `INSERT INTO audit_log (actor,action,target,at,note) SELECT ?2,'member_stop',?1,?3,?4 WHERE ${ACTIVE}`, id, tell.by, now, tell.found)] : []),
    st(d, `DELETE FROM mail_queue WHERE user_id=?1 AND ${due}`, id), st(d, 'DELETE FROM news_queue WHERE user_id=?', id), ...queue,
    ...endWhere(d, 'suspended', '(m.a_id=?2 OR m.b_id=?2)', id),
    st(d, 'DELETE FROM sessions WHERE user_id=?', id), st(d, 'DELETE FROM likes WHERE from_id=?1 OR to_id=?1', id),
    st(d, "UPDATE users SET status='suspended', suspended_at=?2 WHERE id=?1 AND status='active'", id, now),
    st(d, 'INSERT OR REPLACE INTO banned (person_key,until) SELECT person_key,?2 FROM users WHERE id=?1', id, now + LIMITS.personKeyDays * DAY),
  ];
};
export const suspend = async (d: Deps, id: string, tell?: Notice) => d.db.batch(stopping(d, id, tell, !!tell && !tell.why, tell?.why ? [await queueStop(d, id, stopText(tell.why))] : []));
/** 運営が止める。退会と登録し直しで逃げられないよう、同じアドレスのいまの登録もすべて止める。
 *  登録し直しを断る印を先に書いてから、使用中の登録を探す。同時に停止が解かれても、解いたあとの登録を見つけて止めるので、印だけが残ることはない。
 *  tell は、本人に知らせる理由と、止めた運営の人。知らせないときは、もう止まっている人も見て、まだ送れていないお知らせを消す */
export async function suspendPerson(d: Deps, key: string, tell?: Notice): Promise<void> {
  await ban(d, key);
  for (const u of await all<{ id: string }>(d, `SELECT id FROM users WHERE person_key=? AND ${tell && !tell.why ? "status<>'left'" : "status='active'"}`, key)) { await suspend(d, u.id, tell); if (tell?.why) await sendStop(d, u.id); }
}
/** 退会した会員を、探して止めた記録。いま使っているか止まっている登録がないときだけ、1件書く */
const logLeft = (d: Deps, id: string, by: string, why: string) => st(d, `INSERT INTO audit_log (actor,action,target,at,note) SELECT ?2,'member_stop',u.id,?3,?4 FROM users u WHERE u.id=?1 AND u.status='left'
  AND NOT EXISTS (SELECT 1 FROM users x WHERE x.person_key=u.person_key AND x.status<>'left') AND NOT EXISTS (SELECT 1 FROM audit_log l WHERE l.action='member_stop' AND l.target=u.id AND l.at>=u.left_at)`, id, by, d.now(), why);
interface Who { id: string; person_key: string }
/** 通報がなくても、運営が会員を探して止める。途中で本人が退会しても、登録し直しを断り、記録を残す */
export async function stopFound(d: Deps, who: Who, by: string, why: string, quiet: boolean): Promise<void> {
  await suspendPerson(d, who.person_key, { by, why: quiet ? null : why, found: why }); await logLeft(d, who.id, by, why).run();
}
/** 退会した会員が登録し直せないようにする。返す値は、できたか。もう登録し直していれば、何もしない */
export const banLeft = (d: Deps, who: Who, by: string, why: string) => ban(d, who.person_key, true, [logLeft(d, who.id, by, why)]);
/** 18歳未満と分かった人を止めて、情報をすぐに消す。止める、18歳未満の印、記録、消すのを1つのまとまりで行うので、途中で落ちても、情報だけが残ることはない。
 *  宛先も消えるので、先に読んでおき、消したあとで1回だけ知らせる。先に止めた人のお知らせがまだ送れていなければ、その番号で送る。送った直後に落ちていても、メール会社の側で1回になる。
 *  who は、書類で分かったか、運営が探した会員で、action がその記録の名前。印がまだないときだけ記録するので、同時に押しても、途中で本人が退会しても1件残る */
export async function stopMinor(d: Deps, key: string, tell?: Notice, who: string | null = null, action: 'age_minor' | 'member_minor' = 'age_minor'): Promise<void> {
  await ban(d, key);
  const mark = [...(who && tell ? [st(d, 'INSERT INTO audit_log (actor,action,target,at) SELECT ?2,?4,id,?3 FROM users WHERE id=?1 AND minor_at IS NULL', who, tell.by, d.now(), action)] : []), st(d, 'UPDATE users SET minor_at=? WHERE person_key=?', d.now(), key)];
  for (const u of await all<{ id: string; email_enc: string }>(d, "SELECT id,email_enc FROM users WHERE person_key=? AND status<>'left'", key)) {
    const to = tell?.why ? await d.keys.open('email:' + u.id, u.email_enc).catch(() => null) : null;
    const [files, unsent, told] = await d.db.batch([willDropOf(d, u.id), st(d, UNSENT, u.id), ...stopping(d, u.id, tell, true), ...mark, ...leaving(d, u.id, key, true)]);
    await dropFiles(d, dropped(files));
    if (to && told!.meta.changes) await sendOnce(d, { id: (unsent!.results[0] as { id: string } | undefined)?.id ?? randomId(), to, subject: SUBJECT, text: stopText(tell!.why!) });
  }
  await d.db.batch(mark); // 先に本人が退会していたとき
}

// ---- 停止を解く ----
/** 停止を解ける人。18歳未満として止めた人と、情報を消す期限を過ぎた人は入らない。?1 は期限の長さだけ前の時刻 */
const LIFTABLE = "u.status='suspended' AND u.minor_at IS NULL AND u.suspended_at>?1";
const liftSince = (d: Deps) => d.now() - LIMITS.suspendedDays * DAY;
export interface Stopped { id: string; nickname: string | null; suspended_at: number; found: string | null; category: string | null }
/** 止めた理由。found は、通報がなくても探して止めたときの理由、category は、止めるもとになった通報の種類 */
const STOPPED = `SELECT u.id, p.nickname, u.suspended_at, (SELECT l.note FROM audit_log l WHERE l.action='member_stop' AND l.target=u.id AND l.at=u.suspended_at) AS found, (SELECT r.category FROM reports r WHERE r.target_key=u.person_key AND r.action='利用を止めた' AND r.closed_at>=u.suspended_at ORDER BY r.closed_at LIMIT 1) AS category ${FROM} WHERE ${LIFTABLE}`;
export const stoppedMembers = (d: Deps, limit: number, skip: number) => all<Stopped>(d, `${STOPPED} ORDER BY u.suspended_at DESC, u.id LIMIT ?2 OFFSET ?3`, liftSince(d), limit, skip);
export const stoppedMember = (d: Deps, id: string) => one<Stopped>(d, `${STOPPED} AND u.id=?2`, liftSince(d), id);
/** 情報が消えるまでの日数 */
export const daysLeft = (m: Stopped, now: number) => Math.ceil((m.suspended_at + LIMITS.suspendedDays * DAY - now) / DAY);
/** その会員への通報の数。open は、まだ確かめていないもの */
export const reportsOn = async (d: Deps, id: string) => (await one<{ n: number; open: number }>(d, "SELECT COUNT(*) AS n, COALESCE(SUM(status='open'),0) AS open FROM reports WHERE target_key=(SELECT person_key FROM users WHERE id=?)", id))!;
/** 停止を解く。記録も同じまとまりで書く。終わったマッチは戻さず、二度と出さない印(pairs)も残す */
export async function restore(d: Deps, id: string, actor: string, why: string): Promise<boolean> {
  const since = liftSince(d), who = `u.id=?2 AND ${LIFTABLE}`;
  const r = await d.db.batch([
    st(d, `INSERT INTO audit_log (actor,action,target,at,note) SELECT ?3,'member_restore',u.id,?4,?5 FROM users u WHERE ${who}`, since, id, actor, d.now(), why),
    st(d, `DELETE FROM banned WHERE person_key=(SELECT u.person_key FROM users u WHERE ${who})`, since, id),
    st(d, `UPDATE users AS u SET status='active', suspended_at=NULL, seen_at=?3 WHERE ${who}`, since, id, d.now()), // 登録の途中だった人が、すぐに消えないようにする
  ]);
  return r[2]!.meta.changes === 1;
}

// ---- 終わったマッチと通報 ----
export interface Ended { id: string; other: string; name: string; ended: number }
const ENDED = `SELECT m.id, ${side('m.b_id', 'm.a_id')} AS other, ${side('m.b_name', 'm.a_name')} AS name, ${endedAt('?2')} AS ended FROM matches m WHERE (m.a_id=?1 OR m.b_id=?1) AND ${endedAt('?2')}>?2-${KEEP_MS}`;
export const endedMatches = (d: Deps, me: string) => all<Ended>(d, `${ENDED} ORDER BY ended DESC LIMIT 100`, me, d.now());
export const endedMatch = (d: Deps, me: string, id: string) => one<Ended>(d, `${ENDED} AND m.id=?3`, me, d.now(), id);
/** 通報。会話を添えるときは、マッチに入っている本人だけが、その会話の最後の分を写せる */
export async function report(d: Deps, me: string, target: { id: string; name: string }, matchId: string | null, category: string, detail: string): Promise<string> {
  const id = randomId(), talk = matchId ? (await messages(d, me, matchId, undefined, undefined, LIMITS.evidenceMessages)).map((m) => ({ by: m.mine ? '通報した人' : '相手', at: m.at, text: m.text })) : null;
  await run(d, 'INSERT INTO reports (id,reporter_id,target_id,target_key,target_name,category,detail_enc,evidence_enc,created_at) SELECT ?1,?2,u.id,u.person_key,?4,?5,?6,?7,?8 FROM users u WHERE u.id=?3',
    id, me, target.id, target.name, category, detail ? await d.keys.seal('report:' + id, detail) : null, talk?.length ? await d.keys.seal('evidence:' + id, JSON.stringify(talk)) : null, d.now());
  const urgent = (URGENT as readonly string[]).includes(category); await tellOperator(d, `${urgent ? '急ぐ' : ''}通報が届きました。運営の画面で確かめてください。`, urgent); // 1件ごとに、すぐ知らせる。間引かない
  return id;
}

// ---- 定期処理 ----
/** 期限を過ぎたマッチに、終わりの印を付ける。印の時刻は期限の時刻にする */
export const settle = (d: Deps) => { const due = 'm.ended_at IS NULL AND m.expires_at<=?1'; return d.db.batch([count(d, 'expired', due, d.now()), st(d, `UPDATE matches AS m SET ended_at=m.expires_at, end_reason='expired' WHERE ${due}`, d.now())]); };
/** 終わって30日たった会話と、退会した人の行を消す */
export const purge = (d: Deps) => d.db.batch([
  st(d, 'DELETE FROM matches WHERE ended_at<=?', d.now() - KEEP_MS), // 会話も一緒に消える
  st(d, "DELETE FROM users WHERE status='left' AND left_at<=?1", d.now() - KEEP_MS),
  st(d, 'DELETE FROM pairs WHERE a_until<=?1 OR b_until<=?1', d.now()), st(d, 'DELETE FROM blocks WHERE from_until<=?1 OR to_until<=?1', d.now()), st(d, 'DELETE FROM banned WHERE until<=?', d.now()),
]);
