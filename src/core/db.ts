import { randomId, type Bytes } from './crypto.ts';
import type { Deps } from './deps.ts';
type P = (string | number | null)[];
export const st = (d: Deps, sql: string, ...p: P) => d.db.prepare(sql).bind(...p);
export const one = <T>(d: Deps, sql: string, ...p: P) => st(d, sql, ...p).first<T>();
export const all = async <T>(d: Deps, sql: string, ...p: P) => (await st(d, sql, ...p).all<T>()).results;
export const run = async (d: Deps, sql: string, ...p: P) => (await st(d, sql, ...p).run()).meta.changes ?? 0;
export const audit = (d: Deps, actor: string, action: string, target: string | null = null) => run(d, 'INSERT INTO audit_log (actor,action,target,at) VALUES (?,?,?,?)', actor, action, target, d.now());

export async function rateLimit(d: Deps, key: string, max: number, windowMs: number): Promise<boolean> {
  const now = d.now();
  const r = await one<{ n: number }>(d, `INSERT INTO rate_limits (k,n,expires_at) VALUES (?1,1,?2)
    ON CONFLICT(k) DO UPDATE SET n=CASE WHEN expires_at<?3 THEN 1 ELSE n+1 END, expires_at=CASE WHEN expires_at<?3 THEN ?2 ELSE expires_at END RETURNING n`, key, now + windowMs, now);
  return (r?.n ?? 1) <= max;
}
/** 暗号化して置く。save は、行を書くのと同じまとまりで控えを消す(kept)。失敗したら画像も消す。処理ごと落ちても、控えを見て housekeeping が消す */
export async function putFile(d: Deps, prefix: string, bytes: Bytes, ttlSec: number | undefined, save: (key: string) => Promise<boolean>): Promise<boolean> {
  const key = `${prefix}/${randomId()}`;
  await run(d, 'INSERT INTO file_drafts (k,at) VALUES (?,?)', key, d.now());
  let ok = false;
  try { await d.files.put(key, await d.keys.sealBytes(key, bytes), ttlSec); ok = await save(key); } catch { console.error('file save failed'); }
  if (!ok) await dropFiles(d, [key]);
  return ok;
}
/** 消す画像の控え。画像を指す行を消すのと同じまとまりで書く */
export const willDrop = (d: Deps, keys: string[]) => keys.map((k) => st(d, 'INSERT OR REPLACE INTO file_drafts (k,at) VALUES (?,?)', k, d.now()));
export const kept = (d: Deps, key: string) => st(d, 'DELETE FROM file_drafts WHERE k=?1 AND (EXISTS (SELECT 1 FROM photos WHERE file_key=?1) OR EXISTS (SELECT 1 FROM age_checks WHERE file_key=?1))', key);
/** 会員の画像すべてを、消す控えに写す文。結果の行が、消す画像になる */
export const willDropOf = (d: Deps, userId: string, age = true) => st(d, `INSERT OR REPLACE INTO file_drafts (k,at) SELECT file_key, ?2 FROM photos WHERE user_id=?1${age ? ' UNION SELECT file_key, ?2 FROM age_checks WHERE user_id=?1 AND file_key IS NOT NULL' : ''} RETURNING k`, userId, d.now());
export const dropped = (r: D1Result | undefined) => ((r?.results ?? []) as { k: string }[]).map((x) => x.k);
/** 画像を消す。失敗しても控えが残るので、housekeeping がまた試す */
export async function dropFiles(d: Deps, keys: string[]): Promise<void> {
  if (!keys.length) return;
  try { await d.files.delete(keys); await d.db.batch(keys.map((k) => st(d, 'DELETE FROM file_drafts WHERE k=?', k))); } catch { console.error('file delete failed'); }
}
export async function readFile(d: Deps, key: string): Promise<Bytes | null> { const b = await d.files.get(key); return b ? d.keys.openBytes(key, b) : null; }
/** 運営への知らせ。中身は書かず、画面で確かめてもらう */
export async function tellOperator(d: Deps, text: string): Promise<void> {
  if (d.operator) try { await d.mailer.send({ to: d.operator, subject: '運営へのお知らせ', text }); } catch { console.error('mail failed'); }
}
/** 宛先と短い文だけを送る。相手の名前や会話は書かない */
export async function mail(d: Deps, u: { id: string; email_enc: string | null }, subject: string, text: string): Promise<void> {
  if (!u.email_enc) return;
  try { await d.mailer.send({ to: await d.keys.open('email:' + u.id, u.email_enc), subject, text }); } catch { console.error('mail failed'); }
}
