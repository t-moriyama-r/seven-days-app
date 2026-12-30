import { one, st } from './db.ts';
import type { Deps } from './deps.ts';
/** SQL: 見る人 ?1 から u が見えてよいか。さがす、いいね、プロフィール、写真のすべてで同じ条件を使う。
 *  照合用の値で比べるので、退会して同じアドレスで登録し直しても、終わった相手とブロックした相手には出ない */
export const VISIBLE = `u.status='active' AND u.age_status='approved' AND p.user_id IS NOT NULL AND u.id<>?1
  AND u.gender<>(SELECT gender FROM users WHERE id=?1)
  AND NOT EXISTS (SELECT 1 FROM pairs x JOIN users me ON me.id=?1 WHERE x.a_key=MIN(me.person_key,u.person_key) AND x.b_key=MAX(me.person_key,u.person_key))
  AND NOT EXISTS (SELECT 1 FROM blocks b JOIN users me ON me.id=?1 WHERE (b.from_key=me.person_key AND b.to_key=u.person_key) OR (b.from_key=u.person_key AND b.to_key=me.person_key))`;
/** 二度と出さない印の、この人の側の期限。使っている間は期限なし、退会したら1年。when は変える条件で、値は ?3 から */
export const keepApart = (d: Deps, personKey: string, until: number | null, when = '1', ...p: string[]) => [
  st(d, `UPDATE pairs SET a_until=CASE WHEN a_key=?1 THEN ?2 ELSE a_until END, b_until=CASE WHEN b_key=?1 THEN ?2 ELSE b_until END WHERE (a_key=?1 OR b_key=?1) AND ${when}`, personKey, until, ...p),
  st(d, `UPDATE blocks SET from_until=CASE WHEN from_key=?1 THEN ?2 ELSE from_until END, to_until=CASE WHEN to_key=?1 THEN ?2 ELSE to_until END WHERE (from_key=?1 OR to_key=?1) AND ${when}`, personKey, until, ...p)];
export const FROM = 'FROM users u LEFT JOIN profiles p ON p.user_id=u.id';
export interface Card { id: string; nickname: string; birth_year: number; area: string; job: string; about: string; photo: number; liked: number; likes_me: number }
export const CARD = `u.id, p.nickname, u.birth_year, u.area, p.job, p.about,
  EXISTS (SELECT 1 FROM photos f WHERE f.user_id=u.id AND f.status='approved') AS photo,
  EXISTS (SELECT 1 FROM likes l WHERE l.from_id=?1 AND l.to_id=u.id) AS liked,
  EXISTS (SELECT 1 FROM likes l WHERE l.from_id=u.id AND l.to_id=?1) AS likes_me`;
export const visibleCard = (d: Deps, me: string, other: string) => one<Card>(d, `SELECT ${CARD} ${FROM} WHERE ${VISIBLE} AND u.id=?2`, me, other);
/** 並びの先頭からたどり、見せてよい人が見つかったところで止まる。飛ばす人の多くは見送った人なので、その条件を先に見る */
const first = (d: Deps, me: string, join: string, more: string, order: string) => one<Card>(d, `SELECT ${CARD} ${FROM} ${join} WHERE NOT EXISTS (SELECT 1 FROM passes l WHERE l.from_id=?1 AND l.to_id=u.id)
  AND NOT EXISTS (SELECT 1 FROM likes l WHERE l.from_id=?1 AND l.to_id=u.id) AND ${VISIBLE} ${more} ORDER BY ${order} DESC, u.id LIMIT 1`, me);
/** 次に見せる1人。いいねをくれた人を、届いたのが新しい順に出す。いなければ、登録が新しい順。性別を = でも書くのは、索引 users_search を使うため */
export const nextCard = async (d: Deps, me: string) => (await first(d, me, 'JOIN likes k ON k.from_id=u.id AND k.to_id=?1', '', 'k.created_at'))
  ?? first(d, me, '', "AND u.gender=(SELECT CASE gender WHEN 'f' THEN 'm' WHEN 'm' THEN 'f' END FROM users WHERE id=?1)", 'u.created_at');
