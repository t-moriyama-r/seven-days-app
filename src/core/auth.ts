import { DAY, LIMITS } from './config.ts';
import { randomDigits, randomId } from './crypto.ts';
import { one, run, st } from './db.ts';
import type { Deps, User } from './deps.ts';
import { keepApart } from './people.ts';
const USER = 'SELECT u.*, p.nickname FROM users u LEFT JOIN profiles p ON p.user_id=u.id';
export const userById = (d: Deps, id: string) => one<User>(d, `${USER} WHERE u.id=?`, id);

/** 返す値は、コードを頼んだ画面の印。送れなければ null(やり直さず、画面で知らせる)。コードは画面ごとに持つので、ほかの人が頼んでも、番号を試しても、本人のコードは使える */
export async function issueCode(d: Deps, email: string): Promise<string | null> {
  const h = await d.keys.hash('email', email), code = randomDigits(6), ticket = randomId(), t = await d.keys.hash('ticket', ticket);
  await run(d, `INSERT INTO login_codes (email_hash,code_hash,ticket_hash,expires_at) VALUES (?,?,?,?)`, h, await d.keys.hash('code', h + code), t, d.now() + LIMITS.codeMinutes * 60000);
  try { await d.mailer.send({ to: email, subject: '確認コードのお知らせ', text: `確認コード: ${code}\n\n${LIMITS.codeMinutes}分以内に、開いている画面へ入力してください。\n心当たりがない場合は、このメールを消してください。` }); } catch { console.error('mail failed'); await run(d, 'DELETE FROM login_codes WHERE ticket_hash=?', t); return null; }
  return ticket;
}
export async function verifyCode(d: Deps, email: string, code: string, ticket: string): Promise<User | string> {
  const h = await d.keys.hash('email', email), now = d.now();
  // 先に回数を増やしてから照合する(同時に試されても上限を超えない)
  const row = await one<{ code_hash: string }>(d, 'UPDATE login_codes SET attempts=attempts+1 WHERE email_hash=? AND ticket_hash=? AND expires_at>? AND attempts<5 RETURNING code_hash', h, await d.keys.hash('ticket', ticket), now);
  if (!row || row.code_hash !== (await d.keys.hash('code', h + code))) return 'コードが違うか、期限が切れています。5回まちがえたときは、もう一度送ってください。';
  await run(d, 'DELETE FROM login_codes WHERE email_hash=?', h);
  const person = await d.keys.hash('person', email);
  if (await one(d, 'SELECT 1 FROM banned WHERE person_key=? AND until>?', person, now)) return 'このメールアドレスでは利用できません。';
  const found = await one<User>(d, `${USER} WHERE u.email_hash=?`, h);
  if (found) return found.status === 'active' ? found : 'このメールアドレスでは利用できません。';
  const id = randomId();
  await d.db.batch([st(d, 'INSERT INTO users (id,person_key,email_hash,email_enc,created_at) VALUES (?,?,?,?,?)', id, person, h, await d.keys.seal('email:' + id, email), now), ...keepApart(d, person, null)]);
  return (await userById(d, id))!;
}
export async function startSession(d: Deps, userId: string): Promise<string> {
  const token = randomId(32); await run(d, 'UPDATE users SET seen_at=? WHERE id=?', d.now(), userId);
  await run(d, 'INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)', await d.keys.hash('session', token), userId, d.now() + LIMITS.sessionDays * DAY);
  return token;
}
export async function sessionUser(d: Deps, token: string | undefined): Promise<User | null> {
  return token ? one<User>(d, `SELECT u.*, p.nickname FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN profiles p ON p.user_id=u.id
    WHERE s.token_hash=? AND s.expires_at>? AND u.status='active'`, await d.keys.hash('session', token), d.now()) : null;
}
export type Stage = 'basic' | 'profile' | 'age' | 'waiting' | 'ready';
export const stageOf = (u: User): Stage => (!u.gender ? 'basic' : !u.nickname ? 'profile' : u.age_status === 'approved' ? 'ready' : u.age_status === 'pending' ? 'waiting' : 'age');
