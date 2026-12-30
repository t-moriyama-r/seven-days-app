import { b64 } from '../core/crypto.ts';
import { all, one, readFile, st } from '../core/db.ts';
import type { Deps } from '../core/deps.ts';
import { STOP_MINOR } from '../core/stop.ts';
import { normalizeEmail } from '../core/util.ts';
import { leave } from './match.ts';
import { alive } from './rules.ts';
// 会員から、自分の情報を見たい、消したいと頼まれたときの部品。メールアドレスの完全一致だけで探す

/** 見つかった人。画面には暗号化した札として渡し、アドレスも照合用の値も出さない。stopped は止めた時刻、wait は待ち始めた時刻で、なければ null */
export interface Asked { hash: string; key: string; id: string | null; status: Seen['status']; stopped: number | null; wait: number | null; at: number }
/** apart は、二度と出さないための値があるか。hushed は、18歳未満として止めて、そのことを本人に知らせていないか */
interface Seen { status: 'active' | 'suspended' | 'left' | null; name: string | null; barred: number | null; reports: number; open: number; unsent: number; apart: number; hushed: number }
export interface Found extends Seen { asked: Asked }
/** 札を使える長さ */
export const TICKET_MINUTES = 10;
const look = async (d: Deps, hash: string, key: string): Promise<Found> => {
  // 止めた記録は、情報を消したのと同じまとまりで書かれる。その時刻のあとだけを読む
  const { id, suspended_at, wait, ...seen } = (await one<Seen & { id: string | null; suspended_at: number | null; wait: number | null }>(d, `WITH u AS (SELECT id, status, suspended_at, minor_at, left_at FROM users WHERE person_key=?2 ORDER BY status='left', left_at DESC LIMIT 1)
    SELECT u.id, u.status, u.suspended_at, (SELECT nickname FROM profiles WHERE user_id=u.id) AS name, (SELECT created_at FROM waitlist WHERE email_hash=?1) AS wait, (SELECT until FROM banned WHERE person_key=?2 AND until>?3) AS barred,
      (SELECT COUNT(*) FROM reports WHERE target_key=?2) AS reports, (SELECT COUNT(*) FROM reports WHERE target_key=?2 AND status='open') AS open, (SELECT COUNT(*) FROM mail_queue q WHERE q.user_id=u.id AND q.kind='stop') AS unsent,
      EXISTS (SELECT 1 FROM pairs WHERE a_key=?2 OR b_key=?2) OR EXISTS (SELECT 1 FROM blocks WHERE from_key=?2 OR to_key=?2) AS apart,
      u.minor_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM audit_log WHERE at>=u.left_at-60000 AND target=u.id AND action='stop_told' AND note=?4) AS hushed
    FROM (SELECT 1) LEFT JOIN u`, hash, key, d.now(), STOP_MINOR))!;
  return { asked: { hash, key, id, status: seen.status, stopped: seen.status === 'suspended' ? suspended_at : null, wait, at: d.now() }, ...seen };
};
export const find = async (d: Deps, email: string) => look(d, await d.keys.hash('email', email), await d.keys.hash('person', email));
export const seal = (d: Deps, a: Asked) => d.keys.seal('asked', JSON.stringify(a));
/** 札を開く。古いか、探したあとで登録、停止、待つ記録のどれかが変わっていれば null */
export async function reopen(d: Deps, ticket: unknown): Promise<Found | null> {
  const a = await d.keys.open('asked', String(ticket ?? '')).then((x) => JSON.parse(x) as Asked, () => null); if (!a || a.at <= d.now() - TICKET_MINUTES * 60_000) return null;
  const f = await look(d, a.hash, a.key), n = f.asked; return n.id === a.id && n.status === a.status && n.stopped === a.stopped && n.wait === a.wait ? f : null;
}

/** もう一度入れてもらったアドレスが、探した人のものか。別の人を消す取り違えを防ぐ */
export async function sameEmail(d: Deps, a: Asked, email: unknown): Promise<boolean> { const e = normalizeEmail(email); return !!e && (await d.keys.hash('email', e)) === a.hash; }

/** 渡すもの。1つの登録ごとの情報と、本人が書いた通報 */
export interface Own {
  users: { email: string | null; gender: 'f' | 'm' | null; birth_year: number | null; area: string | null; age_status: string; reason: string | null; agreed_at: number | null; agreed_terms: number; news: number; created_at: number; seen_at: number; left_at: number | null; nickname: string | null; job: string | null; about: string | null; photo: string | null; picture: string | null; likes: number; passes: number; live: number; ended: number; sent: number }[];
  wait: { email: string; area: string; created_at: number } | null; reports: { category: string; text: string | null; talk: number; created_at: number }[]; blocks: number;
}
/** 本人に渡す情報を読む。相手が分かるもの、相手が書いた文、会話の本文、受けた通報と停止のこと、運営のメモ、照合用の値は、ここで読まない */
export async function ownData(d: Deps, { hash, key }: Asked): Promise<Own> {
  const mine = 'FROM matches m WHERE (m.a_id=u.id OR m.b_id=u.id)';
  const users = await all<Omit<Own['users'][number], 'email' | 'picture'> & { id: string; email_enc: string | null; file_key: string | null }>(d, `SELECT u.id, u.email_enc, u.gender, u.birth_year, u.area, u.age_status, u.agreed_at, u.agreed_terms, u.news, u.created_at, u.seen_at, u.left_at, p.nickname, p.job, p.about, f.status AS photo, f.file_key,
    CASE WHEN u.age_status='rejected' THEN (SELECT reason FROM age_checks WHERE user_id=u.id ORDER BY submitted_at DESC LIMIT 1) END AS reason,
    (SELECT COUNT(*) FROM likes WHERE from_id=u.id) AS likes, (SELECT COUNT(*) FROM passes WHERE from_id=u.id) AS passes, (SELECT COUNT(*) ${mine} AND ${alive('?2')}) AS live, (SELECT COUNT(*) ${mine} AND NOT (${alive('?2')})) AS ended,
    (SELECT COUNT(*) FROM matches m JOIN messages x ON x.match_id=m.id WHERE (m.a_id=u.id OR m.b_id=u.id) AND x.sender_id=u.id) AS sent
    FROM users u LEFT JOIN profiles p ON p.user_id=u.id LEFT JOIN photos f ON f.user_id=u.id WHERE u.person_key=?1 ORDER BY u.created_at DESC`, key, d.now());
  const wait = await one<{ email_enc: string; area: string; created_at: number }>(d, 'SELECT email_enc, area, created_at FROM waitlist WHERE email_hash=?', hash);
  const reports = await all<{ id: string; category: string; detail_enc: string | null; talk: number; created_at: number }>(d, 'SELECT id, category, detail_enc, evidence_enc IS NOT NULL AS talk, created_at FROM reports WHERE reporter_id IN (SELECT id FROM users WHERE person_key=?) ORDER BY created_at', key);
  return {
    users: await Promise.all(users.map(async ({ id, email_enc, file_key, ...u }) => { const b = file_key && (await readFile(d, file_key)); return { ...u, email: email_enc && (await d.keys.open('email:' + id, email_enc)), picture: b ? b64(b).replaceAll('-', '+').replaceAll('_', '/') : null }; })),
    wait: wait && { area: wait.area, created_at: wait.created_at, email: await d.keys.open('wait:' + hash, wait.email_enc) },
    reports: await Promise.all(reports.map(async (r) => ({ category: r.category, talk: r.talk, created_at: r.created_at, text: r.detail_enc && (await d.keys.open('report:' + r.id, r.detail_enc)) }))),
    blocks: (await one<{ n: number }>(d, 'SELECT COUNT(*) AS n FROM blocks WHERE from_key=?', key))!.n,
  };
}
/** 画面から消せるもの。使っている登録は、本人が退会する */
export const erasable = (f: Found) => f.asked.wait !== null || f.asked.stopped !== null;
/** 待つ記録と、止めた会員の情報を消す。探したときから変わっていれば何もしない。返す値は、消したか。
 *  止めた会員は、止めた時刻を0にして、90日たった人と同じにしてから消す。そうすると、同時に停止を解くことができなくなり、途中で落ちても定期の片付けが続きを消す。
 *  登録し直しを断る印と通報は、退会のときと同じように残る */
export async function erase(d: Deps, { hash, id, stopped, wait }: Asked, actor: string): Promise<boolean> {
  const row = 'FROM waitlist WHERE email_hash=?1 AND created_at=?2', user = "id=?1 AND status='suspended' AND suspended_at=?2", log = 'INSERT INTO audit_log (actor,action,target,at) SELECT ?3';
  const r = await d.db.batch([
    ...(wait === null ? [] : [st(d, `${log},'request_wait_delete',NULL,?4 ${row}`, hash, wait, actor, d.now()), st(d, `DELETE ${row}`, hash, wait)]),
    ...(stopped === null ? [] : [st(d, `${log},'request_delete',id,?4 FROM users WHERE ${user}`, id, stopped, actor, d.now()), st(d, `UPDATE users SET suspended_at=0 WHERE ${user}`, id, stopped)]),
  ]), done = r.at(-1)?.meta.changes === 1;
  if (done && stopped !== null) await leave(d, id!);
  return done;
}
