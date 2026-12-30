import { HOUR, LIMITS } from './config.ts';
import { randomId, type Bytes } from './crypto.ts';
import { MailRefused, type Deps, type Mail } from './deps.ts';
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
/** 画像を消す。返す値は、消せたか。失敗しても控えが残るので、housekeeping がまた試す */
export async function dropFiles(d: Deps, keys: string[]): Promise<boolean> {
  if (!keys.length) return true;
  try { await d.files.delete(keys); await d.db.batch(keys.map((k) => st(d, 'DELETE FROM file_drafts WHERE k=?', k))); return true; } catch { console.error('file delete failed'); return false; }
}
export async function readFile(d: Deps, key: string): Promise<Bytes | null> { const b = await d.files.get(key); return b ? d.keys.openBytes(key, b) : null; }

// ---- お知らせのメール ----
export const sealMail = (d: Deps, subject: string, text: string) => d.keys.seal('mail', JSON.stringify([subject, text]));
/** お知らせを控える文。宛先と短い文だけで、相手の名前や会話は書かない。ほかの変更と同じまとまりで書けば、途中で落ちても知らせ忘れない。userId が null なら運営あて。when は控える条件で、値は ?6 から */
export const queueMail = async (d: Deps, userId: string | null, subject: string, text: string, id = randomId(), kind: 'age' | 'stop' | null = null, when = '1', ...p: P) => st(d, `INSERT INTO mail_queue (id,user_id,body_enc,next_at,created_at,kind) SELECT ?1,?2,?3,?4,?4,?5 WHERE ${when}`, id, userId, await sealMail(d, subject, text), d.now(), kind, ...p);
/** queueAge に渡す条件。この年齢確認が、まだ確かめられていないとき */
export const STILL = "EXISTS (SELECT 1 FROM age_checks WHERE id=?6 AND status='pending')";
/** 年齢確認のお知らせを控える文。控えたら、同じ人の古い年齢確認のお知らせは消す */
export const queueAge = async (d: Deps, userId: string, subject: string, text: string, id = randomId(), when = '1', ...p: P) => [
  await queueMail(d, userId, subject, text, id, 'age', when, ...p),
  st(d, "DELETE FROM mail_queue WHERE user_id=?1 AND kind='age' AND id<>?2 AND EXISTS (SELECT 1 FROM mail_queue WHERE id=?2)", userId, id),
];
interface Queued { id: string; user_id: string | null; body_enc: string; email_enc: string | null }
/** 控えたお知らせを、多くても max 件送り、試した数を返す。送る前に次に試す時刻(5分後から、長くて1時間後)を書くので、同時に動いても同じものは送らない。
 *  送った直後に落ちると、届かないより2回になる方を選んで、もう一度送る。そのときも id が同じなので、メール会社の側で1回になる */
export async function sendMails(d: Deps, max: number, id: string | null = null): Promise<number> {
  let done: D1PreparedStatement[] = [], n = 0;
  for (; n < max; n++) {
    const now = d.now(), next = st(d, `UPDATE mail_queue SET tries=tries+1, next_at=?1+60000*MIN(60, 5<<tries) WHERE id=(
      SELECT q.id FROM mail_queue q LEFT JOIN users u ON u.id=q.user_id LEFT JOIN matches m ON m.id=q.match_id
      WHERE q.next_at<=?1 AND q.created_at>?2 AND (?3 IS NULL OR q.id=?3) AND (q.user_id IS NULL OR u.status=CASE WHEN q.kind='stop' THEN 'suspended' ELSE 'active' END) AND (q.match_id IS NULL OR (m.ended_at IS NULL AND m.expires_at>?1))
      ORDER BY q.next_at LIMIT 1) RETURNING id, user_id, body_enc, (SELECT email_enc FROM users WHERE id=user_id) AS email_enc`, now, now - LIMITS.mailHours * HOUR, id);
    const m = (await d.db.batch<Queued>([...done, next])).at(-1)!.results[0]; if (!m) return n;
    done = (await sendOne(d, m)) ? [st(d, 'DELETE FROM mail_queue WHERE id=?', m.id)] : [];
  }
  if (done.length) await d.db.batch(done);
  return n;
}
/** 返す値は、もう試さなくてよいか */
async function sendOne(d: Deps, m: Queued): Promise<boolean> {
  try {
    const to = m.user_id ? await d.keys.open('email:' + m.user_id, m.email_enc!) : d.operator, [subject, text] = JSON.parse(await d.keys.open('mail', m.body_enc)) as [string, string];
    if (to) await d.mailer.send({ id: m.id, to, subject, text });
    return true;
  } catch (e) { const refused = e instanceof MailRefused; console.error(refused ? 'mail refused' : 'mail failed'); return refused; }
}
export const SUBJECT = 'お知らせがあります';
/** 停止のお知らせを控える文。まだ使っている人だけに控えるので、同時に止めても1通になる。止める前に、同じまとまりで書く */
export const queueStop = (d: Deps, userId: string, text: string) => queueMail(d, userId, SUBJECT, text, undefined, 'stop', "EXISTS (SELECT 1 FROM users WHERE id=?2 AND status='active')");
/** 控えた停止のお知らせを、すぐに送ってみる */
export const sendStop = async (d: Deps, userId: string) => { for (const m of await all<{ id: string }>(d, "SELECT id FROM mail_queue WHERE user_id=? AND kind='stop'", userId)) await sendNow(d, m.id); };
/** 控えた1件を、すぐに送ってみる。だめでも控えが残るので、定期処理がまた試す */
export async function sendNow(d: Deps, id: string): Promise<void> { try { await sendMails(d, 1, id); } catch { console.error('mail failed'); } }
/** 控えずに、1回だけ送ってみる */
export async function sendOnce(d: Deps, m: Mail): Promise<void> { try { await d.mailer.send(m); } catch { console.error('mail failed'); } }
export const OPERATOR_SUBJECT = '運営へのお知らせ', URGENT_SUBJECT = `【急ぎ】${OPERATOR_SUBJECT}`;
/** 運営への知らせ。中身は書かず、画面で確かめてもらう。急ぐものは、題だけで分かるようにする。表がこわれていても知らせられるように、控えられなければそのまま送る */
export async function tellOperator(d: Deps, text: string, urgent = false): Promise<void> {
  if (!d.operator) return; const id = randomId(), subject = urgent ? URGENT_SUBJECT : OPERATOR_SUBJECT;
  try { await (await queueMail(d, null, subject, text, id)).run(); } catch {
    console.error('mail queue failed');
    return sendOnce(d, { to: d.operator, subject, text });
  }
  await sendNow(d, id);
}

// ---- 定期処理の見張り ----
/** 定期処理が、1つも失敗せずに最後まで動いたことを残す */
export const beat = (d: Deps) => run(d, 'INSERT INTO cron_beat (id,at) VALUES (1,?1) ON CONFLICT(id) DO UPDATE SET at=?1', d.now());
/** 最後に終わった時刻と、止まっているか。まだ一度も終わっていなければ、止まっていると見る */
export async function lastBeat(d: Deps): Promise<{ at: number | null; stopped: boolean }> {
  const at = (await one<{ at: number }>(d, 'SELECT at FROM cron_beat'))?.at ?? null;
  return { at, stopped: at === null || at <= d.now() - LIMITS.cronStopMinutes * 60_000 };
}
