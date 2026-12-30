import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { LIMITS, OPEN_AREAS, REGIONS } from '../src/core/config.ts';
import { queueMail } from '../src/core/db.ts';
import { MailRefused, type Mail } from '../src/core/deps.ts';
import { sendOpened, startOpened } from '../src/core/waitlist.ts';
import { kit } from './kit.ts';

const MIN = 60_000, TOLD = /送れずに止まっている人が(\d+)人/, first = OPEN_AREAS.length, open = (...areas: string[]) => void (OPEN_AREAS as string[]).push(...areas.flatMap((x) => REGIONS[x] ?? [x]));
afterEach(() => { (OPEN_AREAS as string[]).length = first; });
/** 待っている人とメール会社の代わり。fail の間は送れず、tried に頼んだ回数を残す */
async function setup(...areas: string[]) {
  const k = await kit(), box = { fail: null as Error | null, tried: [] as Mail[], during: null as null | (() => Promise<unknown>) }, ok = k.deps.mailer.send;
  const wait = async (email: string, area: string) => { const p = new k.Person(email); await p.login(); assert.equal((await p.req('/start/outside', { area })).status, 200); return p; };
  for (const [i, area] of areas.entries()) await wait(`w${i}@example.test`, area);
  k.mails.length = 0; k.deps.mailer.send = async (m) => { box.tried.push(m); await box.during?.(); await new Promise((r) => setImmediate(r)); if (box.fail) throw box.fail; await ok(m); };
  const list = () => k.q('SELECT * FROM waitlist ORDER BY rowid'), press = (area = '関西') => k.adm('/admin/waitlist', { area }), said = (r: { to: string | null }) => decodeURIComponent(r.to!), news = () => k.mails.filter((m) => /登録できるようになりました/.test(m.text));
  return { ...k, box, wait, list, press, said, news };
}
const many = (n: number, area = '関西') => Array.from({ length: n }, () => area);

test('O1 開いた地域の人だけに知らせ、送れた人は待つ人から消える。ほかの地域の人は残る', async () => {
  const k = await setup('関西', '東北', '関西'); open('関西'); await k.cron(); assert.equal(k.box.tried.length, 0); // 運営が始めるまでは送らない
  const t = (await k.adm('/admin/waitlist')).text; assert.match(t, /関西 2人/); assert.match(t, /関西の2人に/); assert.match(t, /東北 1人/); assert.match(t, /まだ登録できない県があります/); assert.doesNotMatch(t, /example\.test/);
  assert.equal((await k.press()).to, '/admin/waitlist?ok=1'); assert.equal(k.box.tried.length, 0); assert.match((await k.adm('/admin/waitlist')).text, /2人に知らせている途中です/);
  await k.cron(); assert.deepEqual(k.news().map((m) => m.to), ['w0@example.test', 'w2@example.test']); assert.match(k.news()[0]!.subject, /関西/); assert.deepEqual(k.list().map((w) => w.area), ['東北']);
  k.tick(k.DAY); await k.cron(); assert.equal(k.news().length, 2); assert.match(k.said(await k.press()), /これから知らせる人はいません/);
});
test('O2 開いていない地域には、画面からも、直接送っても知らせられない。一部の県だけが開いた地域も同じ', async () => {
  const k = await setup('関西'), no = async () => { assert.doesNotMatch((await k.adm('/admin/waitlist')).text, /開いたことを知らせる</); assert.match(k.said(await k.press()), /まだ登録できない県がある/); assert.equal(await startOpened(k.deps, '関西', 'owner'), 0); await k.cron(); assert.equal(k.box.tried.length, 0); assert.equal(k.list().length, 1); };
  await no(); open('大阪府', '京都府'); await no(); for (const x of ['', 'constructor', '東京', '火星']) assert.match(k.said(await k.press(x)), /まだ登録できない/); assert.equal(k.q("SELECT * FROM audit_log WHERE action='area_open'").length, 0);
  assert.equal((await new k.Person('x@example.test').req('/admin/waitlist', { area: '関西' })).status, 404);
  // 始めたあとに閉じ直した
  open('関西'); await k.press(); (OPEN_AREAS as string[]).length = first; await k.cron(); assert.equal(k.box.tried.length, 0); assert.equal(k.list().length, 1);
});
test('O3 開いた地域は、待つ地域として選べない', async () => {
  const k = await setup(), p = new k.Person('new@example.test'); await p.login(); assert.match((await p.req('/start/outside')).text, /関西/); open('関西'); const t = (await p.req('/start/outside')).text; assert.doesNotMatch(t, /value="関西"/); assert.match(t, /value="東北"/);
  assert.equal((await p.req('/start/outside', { area: '関西' })).to, '/start/outside'); assert.equal(k.list().length, 0);
});
test('O4 1回に送る数と、1日に送る数には上限がある。残りは次に送り、全員に1回ずつ届いて空になる', async () => {
  const n = LIMITS.openMailsPerDay + 7, k = await setup(...many(n)); open('関西'); await k.press(); await k.cron(); assert.equal(k.box.tried.length, LIMITS.openMailsPerRun);
  for (let i = 0; i < 20; i++) { k.tick(5 * MIN); await k.cron(); } assert.equal(k.box.tried.length, LIMITS.openMailsPerDay); assert.equal(k.list().length, 7);
  for (let i = 0; i < 24; i++) { k.tick(k.HOUR); await k.cron(); } assert.equal(k.list().length, 0); assert.equal(k.news().length, n); assert.equal(new Set(k.news().map((m) => m.to)).size, n);
});
test('O5 会員あてのお知らせを先に送り、合わせても1回の上限をこえない', async () => {
  const k = await setup(...many(6)), a = await k.person('女性'); k.box.tried.length = 0; open('関西'); await k.press(); const add = async (n: number) => { for (let i = 0; i < n; i++) await (await queueMail(k.deps, a.id, '題', '会員あて')).run(); };
  await add(LIMITS.mailsPerRun); await k.cron(); assert.equal(k.box.tried.length, LIMITS.mailsPerRun - 1); assert.equal(k.news().length, 0); // 残った会員あての1件も、次の回で先に送る
  await add(LIMITS.mailsPerRun - 4); k.box.tried.length = 0; k.tick(5 * MIN); await k.cron(); assert.equal(k.box.tried.length, LIMITS.mailsPerRun - 1); assert.equal(k.news().length, 2); assert.match(k.box.tried.at(-1)!.text, /登録できるように/);
});
test('O6 送れなかった人は残り、間をあけて、同じ番号でやり直す', async () => {
  const k = await setup('関西'); open('関西'); await k.press(); k.box.fail = new Error('止まっています'); await k.cron(); assert.equal(k.list().length, 1); k.tick(5 * MIN - 1); await k.cron(); assert.equal(k.box.tried.length, 1); k.tick(1); await k.cron(); assert.equal(k.box.tried.length, 2);
  k.box.fail = null; k.tick(k.HOUR); await k.cron(); assert.equal(k.news().length, 1); assert.equal(k.list().length, 0); assert.ok(k.box.tried[0]!.id); assert.equal(new Set(k.box.tried.map((m) => m.id)).size, 1); assert.equal(new Set(k.box.tried.map((m) => m.text)).size, 1);
});
test('O7 送った直後に落ちても、同じ番号でもう一度頼むので、メール会社の側で1回になる。番号は人ごとに違う', async () => {
  const k = await setup('関西', '関西'), real = k.deps.db.prepare.bind(k.deps.db); open('関西'); await k.press();
  (k.deps.db as any).prepare = (q: string) => { if (q.startsWith('DELETE FROM waitlist WHERE')) throw new Error('落ちた'); return real(q); }; await assert.rejects(k.cron(), /open/); assert.equal(k.list().length, 2); k.deps.db.prepare = real;
  k.tick(5 * MIN); await k.cron(); assert.equal(k.list().length, 0); const to = k.box.tried.filter((m) => /登録できる/.test(m.text)); assert.equal(to.length, 3); assert.equal(new Set(to.map((m) => `${m.to} ${m.id}`)).size, 2); assert.equal(new Set(to.map((m) => m.id)).size, 2);
});
test('O8 定期処理が重なっても、続けて押しても、1人に1回だけ', async () => {
  const k = await setup(...many(4)); open('関西'); const r = await Promise.all([k.adm('/admin/waitlist', { area: '関西' }), startOpened(k.deps, '関西', 'owner')]); assert.ok(r); assert.equal(k.q("SELECT * FROM audit_log WHERE action='area_open'").length, 1);
  await Promise.all([k.cron(), k.cron(), k.cron()]); assert.match(k.said(await k.press()), /これから知らせる人はいません/); assert.equal(k.box.tried.length, 4); assert.equal(k.list().length, 0);
});
test('O9 24時間たっても送れなかった人は、消えずに止まり、運営に知らせる。もう一度始めると届く', async () => {
  const k = await setup('関西'); open('関西'); await k.press(); k.box.fail = new Error('止まっています'); for (let i = 0; i < 26 * 12; i++) { k.tick(5 * MIN); await k.cron(); }
  const n = k.box.tried.filter((m) => /登録できる/.test(m.text)).length; assert.ok(n > 10 && n < 40, String(n)); const w = k.list()[0]; assert.equal(w.next_at, null); assert.ok(w.email_enc);
  assert.match((await k.adm('/admin/waitlist')).text, /1人は送れずに止まっています/); k.box.fail = null; k.tick(k.HOUR); await k.cron(); assert.equal(k.news().length, 0); assert.ok(k.mails.some((m) => m.to === 'owner@example.test' && TOLD.test(m.text)));
  const old = k.box.tried[0]!.id; await k.press(); await k.cron(); assert.equal(k.news().length, 1); assert.notEqual(k.news()[0]!.id, old); assert.equal(k.list().length, 0); // メール会社が番号を忘れたあとなので、新しい番号にする
});
test('O10 メール会社に断られた人も消さずに止める。24時間のうちに始め直すときは、同じ番号を使う', async () => {
  const k = await setup('関西', '関西'); open('関西'); await k.press(); k.box.fail = new MailRefused('x'); await k.cron(); k.box.fail = null; assert.equal(k.list().length, 2); assert.equal(k.list().filter((w) => w.next_at === null).length, 1);
  k.tick(5 * MIN); await k.cron(); assert.equal(k.list().length, 1); k.tick(k.HOUR); await k.cron(); assert.equal(k.list().length, 1); await k.press(); await k.cron(); assert.equal(k.list().length, 0); assert.equal(k.news().length, 2); assert.equal(k.news()[1]!.id, k.box.tried[0]!.id);
});
test('O11 送る前に本人が登録したら送らない。別の地域で待ち直したら、その記録は残り、前の地域の知らせは届かない', async () => {
  const k = await setup('関西', '関西', '関西'), [a, b] = [new k.Person('w0@example.test'), new k.Person('w1@example.test')]; open('関西'); await k.press();
  await a.login(); await a.req('/start/basic', k.basic()); await b.login(); await b.req('/start/outside', { area: '東北' }); k.box.tried.length = 0; await k.cron(); assert.deepEqual(k.news().map((m) => m.to), ['w2@example.test']); assert.deepEqual(k.list().map((w) => [w.area, w.next_at]), [['東北', null]]);
  // 送っている、ちょうどその間に待ち直した
  (OPEN_AREAS as string[]).length = first; const j = await setup('関西'), p = new j.Person('w0@example.test'); await p.login(); open('関西'); await j.press(); j.box.during = async () => { j.box.during = null; await p.req('/start/outside', { area: '東北' }); }; await j.cron(); assert.equal(j.news().length, 1); assert.deepEqual(j.list().map((w) => w.area), ['東北']);
  open('東北'); await j.press('東北'); await j.cron(); assert.match(j.news()[1]!.text, /東北/); assert.equal(j.list().length, 0);
});
test('O12 操作の記録には、地域と始めた人だけを残す。どこにも宛先を出さない', async () => {
  const k = await setup('関西', '関西'), log = console.error, logs: string[] = []; open('関西'); await k.press(); console.error = (...x) => void logs.push(x.join(' '));
  try { k.box.fail = new Error('w0@example.test'); await k.cron(); k.box.fail = new MailRefused('w1@example.test'); await sendOpened(k.deps, 9); } finally { console.error = log; }
  assert.deepEqual(logs, ['open mail failed', 'open mail refused']); const rows = k.q("SELECT * FROM audit_log WHERE action='area_open'"); assert.deepEqual(rows.map((r) => [r.actor, r.target, r.note]), [['owner', '関西', null]]);
  assert.match((await k.adm('/admin/log')).text, /地域が開いたことを知らせ始めた<\/b><small>[^<]*、owner、関西</); assert.doesNotMatch(JSON.stringify([k.q('SELECT * FROM audit_log'), k.list(), k.q('SELECT * FROM mail_queue')]), /example\.test/);
});
test('O13 全員が断られて、運営あてのメールも届かない間は、運営の「はじめ」に人数が赤く出る。残る間は半日ごとにも知らせる', async () => {
  const k = await setup('関西', '関西', '関西'), home = async () => (await k.adm('/admin')).text, told = () => k.mails.filter((m) => m.to === 'owner@example.test' && TOLD.test(m.text)); open('関西'); assert.doesNotMatch(await home(), TOLD);
  await k.press(); k.box.fail = new MailRefused('x'); for (let i = 0; i < 24; i++) { k.tick(k.HOUR); await k.cron(); }
  assert.equal(k.list().length, 3); assert.equal(told().length, 0); assert.match(await home(), /class="flash bad"[^>]*>[^<]*送れずに止まっている人が3人/);
  k.box.fail = null; for (let i = 0; i < 48; i++) { k.tick(k.HOUR); await k.cron(); } assert.ok(told().length >= 3 && told().length <= 5, String(told().length)); assert.equal(k.news().length, 0);
  await k.press(); assert.doesNotMatch(await home(), TOLD); await k.cron(); assert.equal(k.list().length, 0); const n = told().length; for (let i = 0; i < 48; i++) { k.tick(k.HOUR); await k.cron(); } assert.equal(told().length, n); // 届いたら、もう知らせない
});
test('O14 長く送れずに止まった人も、「はじめ」に出て、半日ごとに知らせる。会員あてのお知らせで1回の上限を使い切っていても同じ', async () => {
  const k = await setup('関西', '関西'), a = await k.person('女性'); open('関西'); await k.press(); k.box.fail = new Error('止まっています'); await k.cron(); k.tick(5 * MIN); await k.cron();
  for (let i = 0; i < 26; i++) { k.tick(k.HOUR); for (let j = 0; j < LIMITS.mailsPerRun; j++) await (await queueMail(k.deps, a.id, '題', '会員あて')).run(); await k.cron(); }
  assert.equal((await k.adm('/admin')).text.match(TOLD)?.[1], '2'); k.box.fail = null; k.q('DELETE FROM mail_queue'); k.mails.length = 0; for (let i = 0; i < 25; i++) { k.tick(k.HOUR); await k.cron(); } assert.equal(k.mails.filter((m) => TOLD.test(m.text)).length, 2);
});
test('O15 失敗した分は、1日に送る数に数えない。失敗が続いても、試すのは1時間に決まった数まで', async () => {
  const n = LIMITS.openMailsPerDay + 5, k = await setup(...many(n)); k.clock.t = Date.parse('2027-03-01T00:00:00Z'); open('関西'); await k.press(); k.box.fail = new Error('止まっています'); k.box.tried.length = 0;
  const tries = () => k.box.tried.filter((m) => /登録できるように/.test(m.text)).length; for (let i = 0; i < 12 * 12; i++) { await k.cron(); k.tick(5 * MIN); } assert.ok(tries() >= 12 && tries() <= 12 * LIMITS.openMissesPerHour, String(tries()));
  k.box.fail = null; k.tick(k.HOUR); for (let i = 0; i < 10 * 12; i++) { await k.cron(); k.tick(5 * MIN); } assert.equal(k.news().length, LIMITS.openMailsPerDay); // 同じ日のうちに、1日の分をすべて送れる
});
test('O16 始めたあとに地域を閉じ直したら、「途中」ではなく止まった扱いにする。開き直して始めると届く', async () => {
  const k = await setup('関西', '東北'), page = async () => (await k.adm('/admin/waitlist')).text; open('関西'); await k.press(); (OPEN_AREAS as string[]).length = first; await k.cron();
  assert.doesNotMatch(await page(), /途中です/); assert.match(await page(), /1人は送れずに止まっています/); assert.equal((await k.adm('/admin')).text.match(TOLD)?.[1], '1'); assert.equal(k.box.tried.length, 0);
  open('関西'); await k.cron(); assert.equal(k.news().length, 0); await k.press(); await k.cron(); assert.deepEqual(k.news().map((m) => m.to), ['w0@example.test']); assert.doesNotMatch((await k.adm('/admin')).text, TOLD);
});
test('O17 始め直したら、最初に試してから24時間たっていても、必ず1回は試す。24時間をこえたら新しい番号にする', async () => {
  for (const wait of [4 * MIN, 30 * 60 * MIN]) { // 24時間の直前に始め直し、すぐに試す回が来る場合と、ずっとあとに来る場合
    (OPEN_AREAS as string[]).length = first; const k = await setup('関西'); open('関西'); await k.press(); k.box.fail = new MailRefused('x'); await k.cron(); const id = k.box.tried[0]!.id; k.box.fail = null; k.tick(k.DAY - 3 * MIN); await k.press(); k.tick(wait); await k.cron();
    assert.equal(k.news().length, 1); assert.equal(k.list().length, 0); assert.notEqual(k.news()[0]!.id, id);
  }
  (OPEN_AREAS as string[]).length = first; const k = await setup('関西'); open('関西'); await k.press(); k.box.fail = new MailRefused('x'); await k.cron(); k.tick(k.DAY - 3 * MIN); await k.press(); await k.cron(); assert.equal(k.box.tried.filter((m) => /登録できるように/.test(m.text)).length, 2); assert.equal(k.list()[0].next_at, null);
});
test('O18 失敗が続いて休んでいる間でも、始め直したら、すぐに送る', async () => {
  const k = await setup('関西', '関西'); open('関西'); await k.press(); k.box.fail = new MailRefused('x'); for (let i = 0; i < LIMITS.openMissesPerHour; i++) { await k.cron(); k.tick(MIN); }
  k.box.fail = null; const tried = k.box.tried.length; assert.equal(k.list().filter((w) => w.next_at === null).length, 2); await k.press(); await k.cron(); assert.equal(k.box.tried.length, tried + 2); assert.equal(k.news().length, 2); assert.equal(k.list().length, 0);
});
