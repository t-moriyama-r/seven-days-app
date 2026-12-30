import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '../src/core/config.ts';
import { MailRefused, type Mail } from '../src/core/deps.ts';
import { queueMail } from '../src/core/db.ts';
import { TERMS } from '../src/core/terms.ts';
import { suspend } from '../src/week/match.ts';
import { sendNews } from '../src/week/news.ts';
import { kit, type Kit } from './kit.ts';

const MIN = 60_000, WAIT = 10 * MIN, MATCH = /新しいマッチがあります。7日たつと消えます。/, TALK = /新しいメッセージが届いています。/;
type Person = InstanceType<Kit['Person']>;
const to = (k: Kit, p: Person) => k.mails.filter((m) => m.to === p.email).map((m) => (MATCH.test(m.text) ? 'マッチ' : '') + (TALK.test(m.text) ? 'メッセージ' : '')), queue = (k: Kit) => k.q('SELECT * FROM news_queue'), say = (p: Person, id: string, body = '土曜はどうですか') => p.req(`/talk/${id}`, { body });
/** マッチしたところ。a が先にいいねを送り、b が返した */
async function start() { const k = await kit(), c = await k.couple(); k.mails.length = 0; return { ...c, k }; }
/** マッチのお知らせが済んだところ */
async function talking() { const s = await start(); await s.a.req('/talk'); assert.equal(queue(s.k).length, 0); return s; }
const pass = async (k: Kit, ms: number) => { k.tick(ms); await k.cron(); };

test('V1 マッチは、先にいいねを送った人に、10分後に1回だけ知らせる。名前は書かず、止め方を書く', async () => {
  const { k, a, b } = await start(); await pass(k, WAIT - 1); assert.equal(k.mails.length, 0); await pass(k, 1); assert.deepEqual(to(k, a), ['マッチ']); assert.deepEqual(to(k, b), []); // 返した人は、画面で見ている
  const m = k.mails[0]!; assert.ok(m.id); assert.equal(m.subject, 'お知らせがあります'); assert.doesNotMatch(m.subject + m.text, /けんた|あや|https?:/); assert.match(m.text, /「メールのお知らせ」で止められます/); assert.equal(queue(k).length, 0);
  for (let i = 0; i < 30; i++) await pass(k, k.HOUR); assert.equal(k.mails.length, 1);
});
test('V2 10分のうちにチャットの一覧を見た人には、送らない', async () => { const { k, a } = await start(); await a.req('/talk'); await pass(k, WAIT); assert.equal(k.mails.length, 0); });
test('V3 メッセージは、10分たっても読んでいない相手にだけ知らせる。送った本人には届かず、中身も名前も書かない', async () => {
  const { k, a, b, id } = await talking(); await say(b, id, '秘密の約束'); await pass(k, WAIT - 1); assert.equal(k.mails.length, 0); await pass(k, 1); assert.deepEqual(to(k, a), ['メッセージ']); assert.deepEqual(to(k, b), []); assert.doesNotMatch(k.mails[0]!.text, /秘密|けんた/);
  await say(a, id); await b.req(`/talk/${id}/new?after=0`); await pass(k, WAIT); assert.deepEqual(to(k, b), []); // 画面を開いたままで、新着として読んだ
});
test('V4 メッセージのお知らせは1日1回まで。続けて届いた分は1通にまとめ、次の日に読んでいなければ、また知らせる', async () => {
  const { k, a, b, id } = await talking(); for (let i = 0; i < 3; i++) await say(b, id, `${i}`); await pass(k, WAIT); assert.equal(k.mails.length, 1); const at = k.clock.t; await a.req(`/talk/${id}`);
  k.tick(k.HOUR); await say(b, id, 'あとの文'); while (k.clock.t < at + k.DAY - 5 * MIN) await pass(k, 5 * MIN); assert.equal(k.mails.length, 1); await pass(k, 5 * MIN); assert.equal(k.mails.length, 2); assert.deepEqual(to(k, a), ['メッセージ', 'メッセージ']);
  k.tick(k.HOUR); await say(b, id, 'さらにあとの文'); await a.req(`/talk/${id}`); await pass(k, k.DAY); assert.equal(k.mails.filter((m) => TALK.test(m.text)).length, 2); // 待っている間に読んだ
});
test('V5 ほかのチャットに読んでいないものが残っていれば、1つを読んでも知らせる。一覧を見れば知らせない', async () => {
  for (const seen of [false, true]) {
    const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('男性', 'そうた'), other = await k.match(a, c); await a.req('/talk'); k.mails.length = 0;
    await say(b, id); await say(c, other); await a.req(seen ? '/talk' : `/talk/${id}`); await pass(k, WAIT); assert.deepEqual(to(k, a), seen ? [] : ['メッセージ']);
  }
});
test('V6 マッチしてすぐメッセージが来たら、2つを1通にまとめる', async () => {
  const { k, a, b, id } = await start(); k.tick(3 * MIN); await say(b, id); await pass(k, 7 * MIN); assert.deepEqual(to(k, a), ['マッチメッセージ']); await pass(k, 5 * MIN); assert.equal(k.mails.length, 1); assert.equal(queue(k).length, 0);
});
test('V7 マイページで止めると、送る前の分も、そのあとの分も届かない。残り24時間のお知らせは届く。また受け取れる', async () => {
  const { k, a, b, id } = await start(); assert.match((await a.req('/me')).text, /メールのお知らせ[\s\S]*?受け取る/); assert.match((await a.req('/me/mail')).text, /お知らせを止める/); await a.req('/me/mail', { on: '0' }); assert.match((await a.req('/me/mail')).text, /止めています[\s\S]*お知らせを受け取る/);
  await say(b, id); await pass(k, WAIT); assert.equal(k.mails.length, 0); assert.equal(queue(k).length, 0); await pass(k, 6 * k.DAY); assert.equal(k.mails.filter((m) => /残りは24時間/.test(m.text)).length, 2); k.mails.length = 0;
  await a.req('/me/mail', { on: '1' }); await say(b, id); await pass(k, WAIT); assert.deepEqual(to(k, a), ['メッセージ']);
  k.q('UPDATE users SET agreed_terms=?', TERMS - 1); assert.match((await a.req('/agree')).text, /href="\/me\/mail"/); assert.equal((await a.req('/me/mail')).status, 200); await a.req('/me/mail', { on: '0' }); assert.equal(k.q('SELECT news FROM users WHERE id=?', a.id)[0].news, 0); // 規約に同意し直す前でも止められる
});
test('V8 マッチが終わったら知らせない。退会した人と止めた人の控えは消える', async () => {
  for (const act of ['end', 'block', 'leave', 'suspend', 'other'] as const) {
    const { k, a, b, id } = await start(); await say(b, id); assert.equal(queue(k).length, 2);
    if (act === 'end') await b.req(`/talk/${id}/end`, {}); if (act === 'block') await b.req(`/report/${id}`, { category: 'そのほか', block: '1' }); if (act === 'leave') await a.req('/me/leave', {}); if (act === 'suspend') await suspend(k.deps, a.id); if (act === 'other') await suspend(k.deps, b.id);
    if (act === 'leave' || act === 'suspend') assert.equal(queue(k).length, 0, act); await pass(k, WAIT); assert.deepEqual(to(k, a), [], act); assert.equal(queue(k).length, 0, act);
  }
});
test('V9 送れなければ間をあけてやり直し、同じ番号で頼む。定期処理が重なっても1回だけ。24時間で消す', async () => {
  const { k, a, b, id } = await start(), tried: Mail[] = [], ok = k.deps.mailer.send; let fail: Error | null = new Error('止まっています'); await say(b, id); k.deps.mailer.send = async (m) => { tried.push(m); await new Promise((r) => setImmediate(r)); if (fail) throw fail; await ok(m); };
  await pass(k, WAIT); assert.equal(tried.length, 1); assert.equal(queue(k).length, 2); assert.equal(k.q("SELECT n FROM rate_limits WHERE k LIKE 'news:%'")[0].n, 0); await pass(k, 5 * MIN - 1); assert.equal(tried.length, 1); fail = null; k.tick(1); await Promise.all([k.cron(), k.cron(), k.cron()]); assert.equal(tried.length, 2); assert.equal(tried[0]!.id, tried[1]!.id); assert.deepEqual(to(k, a), ['マッチメッセージ']); assert.equal(queue(k).length, 0);
  fail = new MailRefused('x'); await a.req(`/talk/${id}`); await say(a, id); await pass(k, WAIT); assert.equal(tried.length, 3); assert.equal(queue(k).length, 0); // 断られたものは、やり直さない
  const s = await start(); s.k.tick(WAIT + s.k.DAY); await s.k.cron(); assert.equal(s.k.mails.length, 0); assert.equal(queue(s.k).length, 0);
});
test('V10 1日に送る数は上限まで。マッチを先に送り、残りは日が変わってから送る。確認コードは止まらない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await a.req('/talk'); await say(b, id); k.tick(1000); const c = await k.person('女性', 'ゆい'), m = await k.person('男性', 'そうた'); await k.match(c, m); k.mails.length = 0;
  const day = () => `news:${new Date(k.clock.t).toISOString().slice(0, 10)}`; k.q('INSERT INTO rate_limits (k,n,expires_at) VALUES (?,?,?)', day(), LIMITS.newsMailsPerDay - 1, k.clock.t + k.DAY); k.tick(WAIT); await k.cron(); await pass(k, k.HOUR);
  assert.deepEqual(to(k, c), ['マッチ']); assert.deepEqual(to(k, a), []); assert.equal(queue(k).length, 1); assert.match((await k.adm('/admin')).text, /今日の上限の30通/); assert.equal((await new k.Person('new@example.test').login()).to, '/home');
  k.clock.t = Date.parse(new Date(k.clock.t).toISOString().slice(0, 10)) + k.DAY; k.tick(-1); await k.cron(); assert.deepEqual(to(k, a), []); k.tick(1); await k.cron(); assert.deepEqual(to(k, a), ['メッセージ']); assert.doesNotMatch((await k.adm('/admin')).text, /今日の上限の/); // 数が戻るのは、日本時間の朝9時
});
test('V11 1回の定期処理では、大事なお知らせを先に送り、残りの数だけを使う', async () => {
  const { k, a, b } = await start(); k.tick(WAIT); for (let i = 0; i < LIMITS.mailsPerRun - 2; i++) await (await queueMail(k.deps, b.id, '題', '大事な文')).run(); const c = await k.person('女性', 'ゆい'), m = await k.person('男性', 'そうた'); await k.match(c, m); k.tick(WAIT); k.mails.length = 0;
  await k.cron(); const all = k.mails.map((x) => x.text); assert.equal(all.length, LIMITS.mailsPerRun - 1); assert.ok(all.slice(0, -1).every((x) => x === '大事な文')); assert.match(all.at(-1)!, MATCH); assert.equal(queue(k).length, 1); await k.cron(); assert.deepEqual([to(k, a), to(k, c)], [['マッチ'], ['マッチ']]);
  const s = await start(); s.k.tick(WAIT + s.k.DAY); assert.equal(await sendNews(s.k.deps, 0), 0); assert.equal(queue(s.k).length, 0); // 1件も送れない回でも、古い分は消す
});
test('V12 上限や障害で待っている間に新しい分が来たら、そこからまた24時間待つ', async () => {
  const { k, a, b, id } = await talking(), full = async (ms: number) => { k.tick(ms); k.q('INSERT OR REPLACE INTO rate_limits (k,n,expires_at) VALUES (?,?,?)', `news:${new Date(k.clock.t).toISOString().slice(0, 10)}`, LIMITS.newsMailsPerDay, k.clock.t + 2 * k.DAY); await k.cron(); };
  await say(b, id); for (let i = 0; i < 24; i++) await full(k.HOUR); await say(b, id, '次の文'); await full(WAIT); assert.deepEqual(to(k, a), []); assert.equal(queue(k).length, 1); await pass(k, 23 * k.HOUR); assert.deepEqual(to(k, a), ['メッセージ']);
});
test('V13 終わったマッチのメッセージは、ほかのお知らせと一緒にも送らない。そのせいで、次のお知らせを遅らせない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('男性', 'そうた'); await a.req('/talk'); const other = await k.match(a, c); await a.req('/talk'); k.tick(k.HOUR); k.mails.length = 0;
  const e = await k.person('男性', 'だいち'); await k.match(a, e); k.mails.length = 0; k.tick(3 * MIN); await say(b, id); await b.req(`/talk/${id}/end`, {}); await pass(k, 7 * MIN); assert.deepEqual(to(k, a), ['マッチ']); await say(c, other); await pass(k, WAIT); assert.deepEqual(to(k, a), ['マッチ', 'メッセージ']);
  const s = await start(), old = await s.k.person('男性', 'たろう'); await s.a.req('/talk'); s.k.tick(s.k.HOUR); const now = await s.k.match(s.a, old); await old.req(`/talk/${now}/end`, {}); s.k.mails.length = 0; await pass(s.k, WAIT); assert.deepEqual(to(s.k, s.a), []); // 前から続いているマッチがあっても、終わった新しいマッチは知らせない
});
test('V14 マッチのお知らせと重なっても、送っている間に次が届いても、メッセージのお知らせは24時間より早く出さない', async () => {
  const { k, a, b, id } = await talking(); await say(b, id); await pass(k, WAIT); const at = k.clock.t; await a.req(`/talk/${id}`); const c = await k.person('男性', 'そうた'); k.clock.t = at + k.DAY - 12 * MIN; await k.match(a, c); await say(b, id, '次の文'); k.mails.length = 0;
  await pass(k, WAIT); assert.deepEqual(to(k, a), ['マッチ']); k.clock.t = at + k.DAY; await k.cron(); assert.deepEqual(to(k, a), ['マッチ', 'メッセージ']);
  const s = await talking(), ok = s.k.deps.mailer.send; let once = true; await say(s.b, s.id); s.k.deps.mailer.send = async (m) => { await ok(m); if (once) { once = false; await s.a.req(`/talk/${s.id}`); s.k.tick(1000); await say(s.b, s.id, 'すぐ次の文'); } };
  await pass(s.k, WAIT); for (let i = 0; i < 23; i++) await pass(s.k, s.k.HOUR); assert.equal(s.k.mails.length, 1); await pass(s.k, s.k.HOUR); assert.equal(s.k.mails.length, 2);
});
test('V14 メッセージのお知らせから24時間になる直前に、マッチと次のメッセージが続いても、早く出さない', async () => {
  const { k, a, b, id } = await talking(); await say(b, id); await pass(k, WAIT); const at = k.clock.t; await a.req(`/talk/${id}`); const c = await k.person('男性', 'そうた'); k.clock.t = at + k.DAY - 15 * MIN; await k.match(a, c); k.tick(6 * MIN); await say(b, id, '次の文'); k.mails.length = 0;
  await pass(k, 4 * MIN); assert.deepEqual(to(k, a), ['マッチ']); await pass(k, 6 * MIN); assert.deepEqual(to(k, a), ['マッチ', 'メッセージ']);
});
test('V13 前に知らせた古いメッセージを、終わったマッチのメッセージをきっかけに、もう一度知らせない', async () => {
  const { k, a, b, id } = await talking(), c = await k.person('男性', 'そうた'), other = await k.match(a, c); await a.req('/talk'); await say(c, other); await pass(k, WAIT); await a.req('/talk'); k.mails.length = 0;
  await pass(k, 25 * k.HOUR); await say(b, id); await b.req(`/talk/${id}/end`, {}); await pass(k, WAIT); assert.deepEqual(to(k, a), []); assert.equal(queue(k).length, 0);
});
test('V9 新しい分が来続けて何日も失敗しても、間は1時間までで、直れば届く', async () => {
  const { k, a, b, id } = await talking(), ok = k.deps.mailer.send; let tried = 0; k.deps.mailer.send = async () => { tried++; throw new Error('止まっています'); }; await say(b, id);
  for (let i = 0; i < 4 * 24; i++) { if (i % 12 === 0) await say(b, id, `${i}`); await pass(k, k.HOUR); } const n = tried; for (let i = 0; i < 6; i++) await pass(k, 5 * MIN); assert.ok(tried - n <= 1); assert.ok(queue(k)[0].next_at > 0); k.deps.mailer.send = ok; await pass(k, k.HOUR); assert.deepEqual(to(k, a), ['メッセージ']);
});
test('V15 届いたのに失敗と見えたときも、やり直しは同じ番号と同じ文にする。増えた分は、そのあとに送る', async () => {
  const { k, a, b, id } = await start(), sent: Mail[] = []; let lost = true; k.deps.mailer.send = async (m) => { sent.push(m); if (lost) throw new Error('時間切れ'); };
  await pass(k, WAIT); await say(b, id); lost = false; await pass(k, 5 * MIN); assert.equal(sent.length, 2); assert.deepEqual(sent[0], sent[1]); await pass(k, 5 * MIN); assert.equal(sent.length, 3); assert.match(sent[2]!.text, TALK); assert.doesNotMatch(sent[2]!.text, MATCH); assert.equal(sent[2]!.to, a.email);
});
test('V16 何人かに送っている途中で次の回が動いても、1人に1回だけ。1人に失敗したら、ほかの人は次の回まで待つ', async () => {
  const { k, a } = await start(), c = await k.person('女性', 'ゆい'), m = await k.person('男性', 'そうた'); await k.match(c, m); k.mails.length = 0; const ok = k.deps.mailer.send; let first = true, tried = 0;
  k.deps.mailer.send = async (x) => { tried++; if (first) { first = false; await k.cron(); } await ok(x); }; await pass(k, WAIT); assert.equal(k.mails.length, 2); assert.deepEqual([to(k, a), to(k, c)], [['マッチ'], ['マッチ']]);
  const r = await start(), p = await r.k.person('女性', 'ゆい'), q = await r.k.person('男性', 'そうた'), talk = await r.k.match(p, q), real = r.k.deps.mailer.send; r.k.mails.length = 0; let one = true;
  r.k.deps.mailer.send = async (z) => { await real(z); if (one) { one = false; await p.req('/talk'); await say(q, talk); } }; await pass(r.k, WAIT); assert.deepEqual([to(r.k, r.a), to(r.k, p)], [['マッチ'], []]); await pass(r.k, WAIT); assert.deepEqual(to(r.k, p), ['メッセージ']); // 順番を待っている間に見て、すぐ次が届いた人には、そこから10分待つ
  const s = await start(), x = await s.k.person('女性', 'ゆい'), y = await s.k.person('男性', 'そうた'); await s.k.match(x, y); tried = 0; s.k.deps.mailer.send = async () => { tried++; throw new Error('止まっています'); }; await pass(s.k, WAIT); assert.equal(tried, 1);
});
