import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGE_REJECT, LIMITS } from '../src/core/config.ts';
import { randomId } from '../src/core/crypto.ts';
import { queueMail, sendMails, sendNow, tellOperator } from '../src/core/db.ts';
import { MailRefused, type Deps, type Mail } from '../src/core/deps.ts';
import { makeDeps } from '../src/platform.ts';
import { suspend } from '../src/week/match.ts';
import { jpeg, kit } from './kit.ts';

const MIN = 60_000, WARN = /残りは24時間/;
/** 控えてから、すぐに送る */
const mail = async (d: Deps, u: { id: string }, subject: string, text: string) => { const id = randomId(); await (await queueMail(d, u.id, subject, text, id)).run(); await sendNow(d, id); };
/** メール会社の代わり。fail の間は送れず、tried に頼んだ回数を残す */
async function post() {
  const k = await kit(), box = { fail: null as Error | null, tried: [] as Mail[] }, ok = k.deps.mailer.send;
  k.deps.mailer.send = async (m) => { box.tried.push(m); await new Promise((r) => setImmediate(r)); if (box.fail) throw box.fail; await ok(m); };
  const queue = () => k.q('SELECT * FROM mail_queue'), user = (id: string) => k.q('SELECT * FROM users WHERE id=?', id)[0];
  return { ...k, box, queue, user, down: () => { box.fail = new Error('止まっています'); }, up: () => { box.fail = null; }, clean: () => { k.mails.length = 0; box.tried.length = 0; } };
}
type Post = Awaited<ReturnType<typeof post>>;
/** 年齢確認の画像を送ったところまで進めた人 */
async function waiting(k: Post, email = 'half@example.test') { const p = new k.Person(email); await p.login(); await p.req('/start/basic', k.basic()); await p.req('/start/profile', { nickname: 'あ', job: 'い' }); await p.req('/start/age', { doc_type: '在留カード', image: jpeg() }); return p; }
const ageId = (k: Post, id: string) => k.q("SELECT id FROM age_checks WHERE user_id=? AND status='pending'", id)[0].id;
/** 残り24時間のお知らせを、2人とも送れなかったところまで進める */
async function unsent() { const k = await post(), c = await k.couple(); k.clean(); k.down(); k.tick(6 * k.DAY); await k.cron(); assert.equal(k.box.tried.length, 2); assert.equal(k.queue().length, 2); return { ...k, ...c }; }

test('M1 1回目が失敗したお知らせは、間をあけて2回目で届き、控えも消える', async () => {
  const k = await unsent(); assert.equal(k.mails.length, 0); k.up();
  k.tick(5 * MIN - 1); await k.cron(); assert.equal(k.mails.length, 0); k.tick(1); await k.cron(); assert.deepEqual(k.mails.map((m) => m.to).sort(), [k.a.email, k.b.email].sort());
  assert.equal(k.queue().length, 0); for (let i = 0; i < 12; i++) { k.tick(k.HOUR); await k.cron(); } assert.equal(k.mails.length, 2);
});
test('M2 控えには、宛先も文面もそのまま書かない', async () => { const k = await unsent(); assert.doesNotMatch(JSON.stringify(k.queue()), /example\.test|マッチ|お知らせ/); });
test('M3 間は5分から広がって1時間まで。24時間で控えを消し、もう送らない', async () => {
  const k = await post(), a = await k.person('女性'), at: number[] = [], from = k.clock.t; k.clean(); k.down(); await mail(k.deps, k.user(a.id), '題', '文');
  for (let i = 0, n = 1; i < 12 * 24 - 1; i++) { k.tick(5 * MIN); await k.cron(); if (k.box.tried.length > n) { n = k.box.tried.length; at.push((k.clock.t - from) / MIN); } }
  assert.deepEqual(at.slice(0, 6), [5, 15, 35, 75, 135, 195]); assert.equal(k.queue().length, 1); k.up(); k.tick(k.HOUR); await sendMails(k.deps, 9); assert.equal(k.mails.length, 0); await k.cron(); assert.equal(k.queue().length, 0); assert.equal(k.mails.length, 0);
});
test('M4 メール会社に断られたものは、やり直さない', async () => {
  const k = await post(), a = await k.person('女性'); k.clean(); k.box.fail = new MailRefused('x'); await mail(k.deps, k.user(a.id), '題', '文'); assert.equal(k.queue().length, 0); k.up(); k.tick(k.HOUR); await k.cron(); assert.equal(k.box.tried.length, 1);
});
test('M5 定期処理が重なっても、同じお知らせは1回だけ', async () => {
  const k = await unsent(); k.up(); k.tick(5 * MIN); k.box.tried.length = 0; await Promise.all([k.cron(), k.cron(), k.cron()]); assert.equal(k.box.tried.length, 2);
  const j = await post(); await j.couple(); j.clean(); j.tick(6 * j.DAY); await Promise.all([j.cron(), j.cron()]); assert.equal(j.mails.filter((m) => WARN.test(m.text)).length, 2);
  const h = await post(); await waiting(h);
  h.clean(); h.tick(72 * h.HOUR); await Promise.all([h.cron(), h.cron()]); assert.equal(h.mails.filter((m) => /間に合いませんでした/.test(m.text)).length, 1);
});
test('M6 送った直後に落ちたら、同じ番号でもう一度頼む。メール会社の側で1回になる', async () => {
  const k = await post(), a = await k.person('女性'), real = k.deps.db.batch.bind(k.deps.db); let broken = true; k.clean();
  k.deps.db.batch = (async (l: any[]) => { if (broken && l.some((s) => s.sql.startsWith('DELETE FROM mail_queue WHERE id'))) throw new Error('落ちた'); return real(l); }) as typeof real;
  await mail(k.deps, k.user(a.id), '題', '文'); assert.equal(k.mails.length, 1); broken = false; k.tick(5 * MIN); await k.cron(); assert.equal(k.mails.length, 2); assert.ok(k.mails[0]!.id); assert.equal(k.mails[0]!.id, k.mails[1]!.id); assert.equal(k.queue().length, 0);
});
test('M7 退会した人と止めた人には、残っていたお知らせを送らない', async () => {
  for (const out of ['leave', 'suspend'] as const) {
    const k = await unsent(); if (out === 'leave') await k.a.req('/me/leave', {}); else await suspend(k.deps, k.a.id); assert.equal(k.queue().filter((x) => x.user_id === k.a.id).length, 0);
    k.up(); k.tick(5 * MIN); await k.cron(); assert.equal(k.mails.length, 0); // 相手にも、もう消えたマッチのことは知らせない
  }
  const k = await post(), a = await k.person('女性'), b = await k.person('男性'), old = [a, b].map((p) => k.user(p.id)); await a.req('/me/leave', {}); await suspend(k.deps, b.id); k.clean(); for (const u of old) await mail(k.deps, u, '題', '文'); assert.equal(k.box.tried.length, 0); // 退会や停止と同時に控えた分
});
test('M8 マッチが終わったか、2人とも「会った」を押したら、残り24時間のお知らせは送らない', async () => {
  for (const act of ['end', 'met', 'over'] as const) {
    const k = await unsent(); if (act === 'end') await k.a.req(`/talk/${k.id}/end`, {}); if (act === 'met') for (const p of [k.a, k.b]) await p.req(`/talk/${k.id}/met`, {});
    k.up(); k.tick(act === 'over' ? k.DAY - 1 : 5 * MIN); if (act === 'over') { k.tick(1); await sendMails(k.deps, 9); } await k.cron(); assert.equal(k.mails.filter((m) => WARN.test(m.text)).length, 0, act);
  }
});
test('M9 1回の定期処理で送る数は上限まで。残りは次の回に、1人1回ずつ届く', async () => {
  const k = await post(), a = []; for (let i = 0; i < 13; i++) a.push(await k.couple()); k.clean(); k.clock.t = a[0]!.at + 6.5 * k.DAY; const real = k.deps.db.prepare.bind(k.deps.db); (k.deps.db as any).prepare = (q: string) => { if (q.includes("end_reason='expired'")) throw new Error('こわれた'); return real(q); };
  await assert.rejects(k.cron(), /settle/); assert.equal(k.box.tried.length, LIMITS.mailsPerRun); assert.equal(k.mails.filter((m) => /失敗/.test(m.text)).length, 1); k.deps.db.prepare = real;
  for (let i = 0; i < 4; i++) { const n = k.box.tried.length; k.tick(5 * MIN); await k.cron(); assert.ok(k.box.tried.length - n <= LIMITS.mailsPerRun); } const to = k.mails.filter((m) => WARN.test(m.text)).map((m) => m.to); assert.equal(to.length, 26); assert.equal(new Set(to).size, 26);
});
test('M10 確認コードはやり直さず、送れなかったことを画面で知らせる', async () => {
  const k = await post(), p = new k.Person('c@example.test'); k.down(); const r = await p.req('/login', { email: p.email }); assert.equal(r.status, 503); assert.match(r.text, /メールを送れませんでした/); assert.match(r.text, /value="c@example\.test"/); assert.doesNotMatch(r.text, /name="ticket"/);
  assert.equal(k.queue().length, 0); assert.equal(k.q('SELECT * FROM login_codes').length, 0); k.up(); k.tick(k.HOUR); await k.cron(); assert.equal(k.mails.length, 0); assert.equal((await p.login()).to, '/home');
});
test('M11 運営への知らせもやり直す。控えられないときは、そのまま送る', async () => {
  const k = await post(); k.down(); await tellOperator(k.deps, '知らせ'); k.up(); k.tick(5 * MIN); await k.cron(); assert.deepEqual(k.mails.map((m) => [m.to, m.text]), [['owner@example.test', '知らせ']]);
  k.q('DROP TABLE mail_queue'); await tellOperator(k.deps, '別の知らせ'); assert.equal(k.mails.at(-1)!.text, '別の知らせ');
});
test('M12 メール会社には控えの番号を渡す。捨てるのは中身が原因で断られたものだけで、鍵の間違いや混雑はやり直す。記録には番号だけを出す', async () => {
  const real = globalThis.fetch, log = console.error, seen: Headers[] = [], logs: string[] = []; let status = 200, name = ''; globalThis.fetch = (async (_u: string, i: RequestInit) => { seen.push(new Headers(i.headers)); return new Response(name === 'html' ? '<html>' : JSON.stringify({ name, message: 'a@example.test 文' }), { status }); }) as typeof fetch; console.error = (...x) => void logs.push(x.join(' '));
  try {
    const { mailer } = await makeDeps({ APP_SECRET: 'x'.repeat(40), MAIL_KEY: 'k', MAIL_FROM: 'no-reply@example.test' } as any), m = { id: 'n1', to: 'a@example.test', subject: '題', text: '文' };
    await mailer.send(m); await mailer.send({ ...m, id: undefined }); assert.deepEqual(seen.map((h) => h.get('idempotency-key')), ['n1', null]);
    for (const [s, no, n = ''] of [[400, true], [413, true], [422, true], [409, true, 'invalid_idempotent_request'], [409, false, 'concurrent_idempotent_requests'], [409, false, 'html'], [401, false], [403, false], [404, false], [408, false], [429, false], [500, false], [503, false]] as const) { status = s; name = n; logs.length = 0; await assert.rejects(mailer.send(m), (e) => (e instanceof MailRefused) === no, `${s} ${n}`); assert.deepEqual(logs, [`mail status ${s}`]); }
  } finally { globalThis.fetch = real; console.error = log; }
});
test('M13 年齢確認の結果を書いた直後に落ちても、お知らせは控えに残り、次の回に届く', async () => {
  for (const [form, text] of [[{ do: 'ok', birth: '1996-04-01' }, /確認が終わりました/], [{ do: 'no', reason: AGE_REJECT[0]! }, /確認できませんでした/]] as const) {
    const k = await post(), p = await waiting(k); k.clean(); const real = k.deps.db.prepare.bind(k.deps.db); (k.deps.db as any).prepare = (q: string) => { if (q.includes('INTO audit_log')) throw new Error('落ちた'); return real(q); };
    assert.equal((await k.adm(`/admin/age/${ageId(k, p.id)}`, form)).status, 500); k.deps.db.prepare = real; assert.notEqual(k.user(p.id).age_status, 'pending'); assert.equal(k.queue().length, 1); await k.cron(); assert.deepEqual(k.mails.map((m) => m.to), [p.email]); assert.match(k.mails[0]!.text, text);
  }
});
test('M14 送れないうちに新しい年齢確認の結果が出たら、古いお知らせは送らない。ほかのお知らせは残す', async () => {
  const k = await post(), p = await waiting(k), other = await waiting(k, 'other@example.test'), again = () => p.req('/start/age', { doc_type: '在留カード', image: jpeg() }), no = (id: string) => k.adm(`/admin/age/${ageId(k, id)}`, { do: 'no', reason: AGE_REJECT[0]! }); k.clean(); k.down();
  await mail(k.deps, k.user(p.id), '題', 'ほかの知らせ'); await no(other.id); await no(p.id); await again(); await k.approve(p); assert.equal(k.queue().length, 3); k.up(); k.tick(5 * MIN); await k.cron();
  const to = (x: { email: string }) => k.mails.filter((m) => m.to === x.email).map((m) => m.text); assert.equal(to(other).length, 1); assert.equal(to(p).length, 2); assert.ok(to(p).includes('ほかの知らせ')); assert.ok(to(p).some((t) => /確認が終わりました/.test(t)));
  // 時間切れのお知らせも、次の結果が出たら古くなる
  const j = await post(), q = await waiting(j); j.clean(); j.down(); j.tick(72 * j.HOUR); await j.cron(); assert.equal(j.queue().filter((x) => x.user_id === q.id).length, 1); await q.req('/start/age', { doc_type: '在留カード', image: jpeg() }); await j.approve(q); j.up(); j.tick(5 * MIN); await j.cron(); const got = j.mails.filter((m) => m.to === q.email); assert.equal(got.length, 1); assert.match(got[0]!.text, /確認が終わりました/);
});
test('M15 次に送るものは、控えをすべて読まずに見つける', async () => {
  const k = await post(), real = k.deps.db.prepare.bind(k.deps.db); let sql = ''; (k.deps.db as any).prepare = (q: string) => { if (q.startsWith('UPDATE mail_queue')) sql = q; return real(q); }; await sendMails(k.deps, 1);
  assert.match(k.q('EXPLAIN QUERY PLAN ' + sql, 0, 0, null).map((r) => r.detail).join('\n'), /SEARCH q USING INDEX mail_queue_next/);
});
