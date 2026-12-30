import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { OPEN_AREAS, REGIONS } from '../src/core/config.ts';
import { STOP_REASONS } from '../src/core/stop.ts';
import { restore, suspendPerson } from '../src/week/match.ts';
import { afterRead, jpeg, kit, type Kit } from './kit.ts';

type Person = InstanceType<Kit['Person']>;
const HOME = '/admin/requests', first = OPEN_AREAS.length; afterEach(() => { (OPEN_AREAS as string[]).length = first; });
const ticketOf = (r: { text: string }) => r.text.match(/name="ticket" value="([^"]+)"/)?.[1] ?? '', message = (r: { to: string | null }) => decodeURIComponent(r.to!), user = (k: Kit, id: string) => k.q('SELECT * FROM users WHERE id=?', id)[0];
const find = (k: Kit, email: string) => k.adm(HOME, { email }), file = async (k: Kit, email: string) => k.adm(`${HOME}/file`, { ticket: ticketOf(await find(k, email)) });
const remove = (k: Kit, ticket: string, form: Record<string, string> = { do: 'delete', sure: '1' }) => k.adm(`${HOME}/delete`, { ticket, ...form }), acts = (k: Kit) => k.q("SELECT actor,action,target,note FROM audit_log WHERE action LIKE 'request%' ORDER BY seq").map((r) => ({ ...r }));
const stop = (k: Kit, p: Person, why: string | null = STOP_REASONS[0]) => suspendPerson(k.deps, user(k, p.id).person_key, { by: 'owner', why });
const wait = async (k: Kit, email: string, area = '関西') => { const p = new k.Person(email); await p.login(); await p.req('/start/outside', { area }); return p; };
/** 会話、通報、メモ、ブロックがひととおりある2人。b の情報を取り出す */
async function full() {
  const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('女性', 'りんご'), live = await k.match(c, b); await b.req('/me/photo', { image: jpeg() }); await b.req('/me/edit', { nickname: 'けんた', job: '会社員', about: '<b>自己紹介です</b>', area: '千葉県' });
  await a.req(`/talk/${id}`, { body: 'あいてのことば' }); await b.req(`/talk/${id}`, { body: 'じぶんのことば' }); await b.req(`/talk/${live}`, { body: 'つづいていることば' }); await a.req(`/report/${id}`, { category: 'しつこい、こわい、失礼', detail: 'うけた通報の文', talk: '1' });
  await k.adm(`/admin/reports/${k.q('SELECT id FROM reports')[0].id}/note`, { note: 'うんえいのメモ' }); await b.req(`/report/${id}`, { category: 'そのほか', detail: 'じぶんが書いた通報', talk: '1', block: '1' }); return { ...k, k, a, b, c, id, live };
}

test('Q1 取り出すのは、本人の登録の情報と本人が書いたものだけ。相手、会話の本文、受けた通報、メモ、照合用の値は入らない', async () => {
  const { k, a, b, c } = await full(), r = await file(k, b.email); assert.equal(r.status, 200); assert.match(r.headers.get('content-disposition')!, /^attachment; filename="my-data-2027-02-10\.html"$/); assert.equal(r.headers.get('cache-control'), 'no-store');
  for (const x of [b.email, '男性', '1996年', '千葉県', 'けんた', '会社員', '&lt;b&gt;自己紹介です&lt;/b&gt;', '確認済み', 'data:image/jpeg;base64,/9j/', 'じぶんが書いた通報', 'そのほか', '2027-02-10 12:']) assert.ok(r.text.includes(x), x);
  for (const [k, v] of [['続いているマッチ', '1件'], ['終わって30日以内のマッチ', '1件'], ['あなたが送り、まだ残っているメッセージ', '2通']]) assert.ok(r.text.includes(`<dt>${k}</dt><dd>${v}</dd>`), k); assert.match(r.text, /ブロックした相手<\/h2><p>1人/);
  const u = user(k, b.id), other = user(k, a.id), secret = [u.person_key, u.email_hash, u.email_enc, other.person_key, a.id, b.id, c.id, a.email, 'あや', 'りんご', 'あいてのことば', 'じぶんのことば', 'つづいていることば', 'うけた通報の文', 'しつこい', 'うんえいのメモ']; for (const x of secret) assert.ok(!r.text.includes(x), x);
  // 止めていても、知らせていなくても、ファイルには何も書かない。あるかどうかにかかわらず入れていないことだけを書く
  const before = await file(k, c.email); await stop(k, c, null); const after = await file(k, c.email), plain = (x: string) => x.replace(/<dt>(続いているマッチ|終わって30日以内のマッチ)<\/dt><dd>\d+件<\/dd>/g, ''); assert.equal(plain(after.text), plain(before.text)); assert.match((await find(k, c.email)).text, /利用を止めています/);
});
test('Q2 アドレスは完全に同じときだけ見つかる。アドレスと照合用の値は、画面、移る先、操作の記録に出ない。取り出したことは残る', async () => {
  const { k, b } = await full(), u = user(k, b.id), hidden = [b.email, b.email.split('@')[0]! + '@', u.email_hash, u.person_key]; for (const email of [b.email.slice(1), 'x' + b.email, '%', b.email.replace('@', '+1@')]) assert.match(message(await find(k, email)), /このアドレスの情報はありません|形を確かめて/);
  const log = acts(k).length, seen = await find(k, ` ${b.email.toUpperCase()} `), out = await k.adm(`${HOME}/file`, { ticket: ticketOf(seen) }); assert.deepEqual(acts(k).slice(log), [{ actor: 'owner', action: 'request_find', target: b.id, note: null }, { actor: 'owner', action: 'request_file', target: b.id, note: null }]); assert.equal(out.status, 200);
  const pages = [seen.text, (await k.adm(HOME)).text, (await k.adm('/admin/log')).text, message(await find(k, 'none@example.test')), JSON.stringify(k.q('SELECT * FROM audit_log'))]; for (const p of pages) for (const x of [...hidden, 'none@']) assert.ok(!p.includes(x), x); assert.match(pages[2]!, /本人に渡す情報を取り出した/); assert.doesNotMatch(pages[2]!, /そのほかの操作/);
  assert.equal((await b.req(HOME)).status, 404); assert.equal((await b.req(`${HOME}/file`, { ticket: ticketOf(seen) })).status, 404); // 会員には開かない
});
test('Q3 退会した人に残っているのは時刻だけ。待っている人の情報も取り出せる', async () => {
  const { k, b } = await full(); await b.req('/me/leave', {}); const r = await file(k, b.email); assert.match(r.text, /情報を消した登録/); for (const x of ['けんた', '会社員', '千葉県', b.email]) assert.ok(!r.text.includes(x), x);
  k.tick(31 * k.DAY); await k.cron(); assert.match(message(await find(k, b.email)), /このアドレスの情報はありません/); const w = await wait(k, 'wait@example.test'), t = await file(k, w.email); assert.ok(t.text.includes('関西') && t.text.includes(w.email)); assert.equal(acts(k).at(-1)!.target, null);
});
test('Q4 札は10分で切れ、ほかの値では開かない。探したあとで変わっていれば、取り出しも削除もしない', async () => {
  const k = await kit(), a = await k.person('女性'), bad = async (ticket: string) => { for (const p of ['file', 'delete']) assert.match(message(await k.adm(`${HOME}/${p}`, { ticket, do: 'delete', sure: '1' })), /もう一度探して/); };
  const t = ticketOf(await find(k, a.email)); k.tick(600_000 - 1); assert.equal((await k.adm(`${HOME}/file`, { ticket: t })).status, 200); k.tick(1); await bad(t); for (const x of ['', 'x', a.id, user(k, a.id).email_enc]) await bad(x);
  const old = ticketOf(await find(k, a.email)); await stop(k, a); await bad(old); const w = await wait(k, 'w@example.test'), was = ticketOf(await find(k, w.email)); k.tick(31_000); await wait(k, w.email, '東海'); await bad(was); assert.equal(k.q('SELECT area FROM waitlist')[0].area, '東海'); assert.equal(user(k, a.id).status, 'suspended');
});
test('Q5 待っている人の情報を消すと、知らせも届かない。確かめの画面でチェックを入れるまでは消えない', async () => {
  const k = await kit(), a = await wait(k, 'a@example.test'), b = await wait(k, 'b@example.test'), t = ticketOf(await find(k, a.email)), n = () => k.q('SELECT * FROM waitlist').length;
  const ask = await remove(k, t, {}); assert.equal(ask.status, 200); assert.match(ask.text, /消す内容を確かめる/); assert.match(ask.text, /data-confirm="この人の、待っている情報を消しますか。元に戻せません。"/); assert.equal((await remove(k, t, { do: 'delete' })).status, 400); assert.equal(n(), 2); assert.ok(!acts(k).some((x) => /delete/.test(x.action)));
  assert.match((await remove(k, ticketOf(ask))).to!, /ok=1/); assert.equal(n(), 1); assert.deepEqual(acts(k).at(-1), { actor: 'owner', action: 'request_wait_delete', target: null, note: null }); assert.match(message(await remove(k, t)), /もう一度探して/); assert.equal(acts(k).filter((x) => /delete/.test(x.action)).length, 1);
  (OPEN_AREAS as string[]).push(...REGIONS['関西']!); k.mails.length = 0; await k.adm('/admin/waitlist', { area: '関西' }); await k.cron(); assert.deepEqual(k.mails.map((m) => m.to), [b.email]); assert.equal((await a.login()).to, '/home'); // 断る印はないので、また登録できる
});
test('Q6 止めた会員の情報を消すと、90日たったときと同じ状態になる。登録し直しは断り続け、通報と証拠は残る', async () => {
  const run = async (early: boolean) => {
    const { k, a, b, id } = await full(); await stop(k, b); const who = b.id, until = k.q('SELECT until FROM banned')[0].until, reports = k.q('SELECT * FROM reports ORDER BY id');
    if (early) { const ask = await remove(k, ticketOf(await find(k, b.email)), {}); assert.match(ask.text, /この人への通報が1件、まだ対応していません/); assert.match(ask.text, /停止も解けなくなります/); assert.match((await remove(k, ticketOf(ask))).to!, /ok=1/); assert.deepEqual(acts(k).at(-1), { actor: 'owner', action: 'request_delete', target: b.id, note: null }); } else { k.tick(90 * k.DAY); await k.cron(); }
    const u = user(k, who); assert.equal(k.q('SELECT until FROM banned')[0].until, until); assert.deepEqual(k.q('SELECT * FROM reports ORDER BY id'), reports); assert.match((await b.login()).text, /このメールアドレスでは利用できません/); assert.match((await k.adm(`/admin/reports/${reports.find((r) => r.target_id === who).id}`)).text, /あいてのことば/);
    assert.equal(k.files.m.size, 0); assert.deepEqual([u.email_hash, u.email_enc, u.gender, u.birth_year, u.area, u.left_at], [null, null, null, null, null, k.clock.t - 31_000]); assert.equal(await restore(k.deps, who, 'owner', 'x'), false); if (early) { assert.equal(k.q('SELECT * FROM messages WHERE match_id=?', id).length, 2); k.tick(30 * k.DAY); await k.cron(); assert.equal(k.q('SELECT * FROM messages').length, 0); assert.equal(user(k, who), undefined); assert.equal(k.q('SELECT * FROM banned').length, 1); }
    return [u.status, u.age_status, ...['profiles', 'photos', 'age_checks', 'sessions', 'mail_queue'].map((t) => k.q(`SELECT * FROM ${t} WHERE user_id=?`, who).length), k.q('SELECT * FROM likes').length, a.email];
  };
  assert.deepEqual(await run(true), await run(false));
});
test('Q7 同時に停止を解いたときは、消さないか、解けないかのどちらかになる。途中で落ちても、定期の片付けが続きを消す', async () => {
  const k = await kit(), a = await k.person('女性'); await stop(k, a); let t = ticketOf(await find(k, a.email)); const hit = afterRead(k, 'WITH u AS', () => restore(k.deps, a.id, 'owner', 'まちがい'));
  assert.match(message(await remove(k, t)), /もう一度探して/); assert.ok(hit()); assert.equal(user(k, a.id).status, 'active'); assert.equal((await a.login()).to, '/home'); assert.ok(!acts(k).some((x) => x.action === 'request_delete'));
  await stop(k, a); t = ticketOf(await find(k, a.email)); const db = k.deps.db as any, real = db.batch; let n = 0; db.batch = (l: any) => { if (n++) throw new Error('落ちた'); return real(l); }; assert.equal((await remove(k, t)).status, 500); db.batch = real;
  assert.ok(user(k, a.id).email_enc); assert.equal(await restore(k.deps, a.id, 'owner', 'x'), false); assert.match((await find(k, a.email)).text, /情報を消している途中です/); await k.cron(); assert.deepEqual([user(k, a.id).status, user(k, a.id).email_enc], ['left', null]); assert.equal(k.q('SELECT * FROM banned').length, 1);
});
test('Q8 使っている登録は、この画面からは消せない。送れていない停止のお知らせがあれば、消す前に分かる', async () => {
  const k = await kit(), a = await k.person('女性'), r = await find(k, a.email); assert.match(r.text, /ここからは消せません/); assert.doesNotMatch(r.text, /requests\/delete/); assert.match(message(await remove(k, ticketOf(r))), /もう一度探して/); assert.equal(user(k, a.id).status, 'active');
  const ok = k.deps.mailer.send; k.deps.mailer.send = async () => { throw new Error('止まっています'); }; await stop(k, a); k.deps.mailer.send = ok; assert.match((await remove(k, ticketOf(await find(k, a.email)), {})).text, /お知らせが、まだ送れていません/);
});

// ---- 新しい登録の停止 ----
const turn = (k: Kit, to: string) => k.adm('/admin/signup', { do: to }), codes = (k: Kit) => k.mails.filter((m) => /確認コード/.test(m.subject)).map((m) => m.to);
test('Q9 新しい登録を止めると、すぐに、登録のない人へ確認コードを送らなくなる。会員と、登録の途中の人は続けられる。始め直すと元に戻る', async () => {
  const k = await kit(), a = await k.person('女性'), half = new k.Person('half@example.test'), asked = new k.Person('asked@example.test'), fresh = new k.Person('fresh@example.test'); await half.login(); k.tick(31_000);
  const page = await asked.req('/login', { email: asked.email }), code = k.mails.at(-1)!.text.match(/\d{6}/)![0]!; await turn(k, 'stop'); await turn(k, 'stop'); assert.match((await fresh.req('/login')).text, /いまは、新しい登録を受け付けていません。登録が済んでいる方/); k.mails.length = 0;
  assert.equal((await fresh.login()).status, 400); assert.equal((await a.login()).to, '/home'); assert.equal((await a.req('/search')).status, 200); assert.deepEqual(codes(k), [a.email]);
  assert.equal((await half.login()).to, '/home'); await half.req('/start/basic', k.basic()); await half.req('/start/profile', { nickname: 'まゆ', job: '会社員' }); assert.equal((await half.req('/start/age', { doc_type: '運転免許証', image: jpeg() })).text, '{"to":"/home"}'); await k.approve(half); assert.equal((await half.req('/home')).to, '/search');
  const late = await asked.req('/login/verify', { email: asked.email, ticket: ticketOf(page), code }); assert.equal(late.status, 400); assert.match(late.text, /いまは、新しい登録を受け付けていません/); assert.equal(k.q('SELECT * FROM users').length, 2); // 止める前に頼んだコードでも、登録がなければ断る
  assert.match((await k.adm('/admin')).text, /新しい登録を止めています/); await turn(k, 'start'); assert.doesNotMatch((await k.adm('/admin')).text, /新しい登録を止めて/); assert.equal((await fresh.login()).to, '/home'); assert.deepEqual(k.q("SELECT action FROM audit_log WHERE action LIKE 'signup%'").map((x) => x.action), ['signup_stop', 'signup_start']);
});
test('Q10 止めている間は、会員かどうかが、画面の文からも、返事を待つ間の仕事からも分からない。送れなかったことも出さない', async () => {
  const k = await kit(), a = await k.person('女性'), gone = await k.person('男性'); await stop(k, gone); await turn(k, 'stop'); const real = k.deps.db, held: Promise<unknown>[] = []; k.deps.later = (_c, w) => { held.push(w); }; let log: string[] = []; const tried: string[] = [];
  const spy = { prepare: (q: string) => { log.push(q); return real.prepare(q); }, batch: (l: any) => real.batch(l) } as any, same = (x: string, email: string, ticket: string) => x.replaceAll(email, 'E').replaceAll(ticket, 'T');
  const ask = async (email: string) => { const p = new k.Person(email); k.tick(31_000); k.deps.db = spy; log = []; let free = () => {}; const gate = new Promise<void>((ok) => { free = ok; }); k.deps.mailer.send = async (m) => { tried.push(m.to); await gate; throw new Error('送れない'); }; const r = await p.req('/login', { email }), work = log.slice(); free(); await Promise.all(held.splice(0)); k.deps.db = real; // メールは、返事のあとまで終わらせない
    const t = ticketOf(r), v = await p.req('/login/verify', { email, ticket: t, code: '000000' }), once = work.slice(0, work.findIndex((q) => q.includes('SELECT 1 FROM users WHERE email_hash')) + 1); return { status: r.status, text: same(r.text, email, t), work: once, wrong: [v.status, same(v.text, email, t)] }; };
  const [member, stopped, none] = [await ask(a.email), await ask(gone.email), await ask('none@example.test')]; assert.deepEqual(member, none); assert.deepEqual(stopped, none); assert.deepEqual(tried, [a.email, gone.email]); assert.ok(none.work.length > 4); assert.match(none.text, /登録していれば、確認コードが届きます/); assert.match(none.wrong[1] as string, /コードが違うか/);
});
test('Q11 設定を読めないときは登録を受け付け、運営の画面に赤く出す。切り替えると直る', async () => {
  const k = await kit(); await turn(k, 'stop'); k.q('DELETE FROM signup'); assert.equal((await new k.Person('a@example.test').login()).to, '/home'); for (const p of ['/admin', '/admin/signup']) assert.match((await k.adm(p)).text, /設定を読めません/);
  await turn(k, 'stop'); assert.doesNotMatch((await k.adm('/admin')).text, /読めません/); assert.equal((await new k.Person('b@example.test').login()).status, 400); k.q('ALTER TABLE signup RENAME TO off'); assert.equal((await new k.Person('b@example.test').login()).to, '/home'); assert.match((await k.adm('/admin')).text, /設定を読めません/);
});
test('Q12 止めている間は、待つ人の受け付けも、地域が開いた知らせも止まる。始め直すと、続きから送る', async () => {
  const k = await kit(), a = await wait(k, 'a@example.test'), half = new k.Person('half@example.test'); await half.login(); (OPEN_AREAS as string[]).push(...REGIONS['関西']!); await k.adm('/admin/waitlist', { area: '関西' }); await turn(k, 'stop'); k.mails.length = 0; await k.cron(); k.tick(2 * k.DAY); await k.cron(); assert.equal(k.mails.length, 0); assert.equal(k.q('SELECT * FROM waitlist').length, 1);
  await wait(k, 'new@example.test', '東海'); assert.equal(k.q('SELECT * FROM waitlist').length, 1); assert.match(message(await k.adm('/admin/waitlist', { area: '関西' })), /新しい登録を止めているので/); assert.match((await half.req('/start/outside', { area: '東海' })).text, /受け付けました/); // 登録の途中の人は、待つ方も選べる
  await turn(k, 'start'); k.mails.length = 0; await k.cron(); assert.deepEqual(k.mails.map((m) => m.to), [a.email]);
});
