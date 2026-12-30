import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STOP_REASONS } from '../src/core/stop.ts';
import { restore, stopMinor, suspendPerson } from '../src/week/match.ts';
import { jpeg, kit } from './kit.ts';

type Kit = Awaited<ReturnType<typeof kit>>;
const WHY = '申し出を確かめ、間違いと分かったため';
/** マッチした2人を作り、女性が通報して、男性を止める */
async function stopped(k: Kit, act = 'stop', category = 'しつこい、こわい、失礼') { const x = await k.couple(); await x.a.req(`/report/${x.id}`, { category }); const rid = k.q("SELECT id FROM reports WHERE status='open'")[0].id; await k.adm(`/admin/reports/${rid}`, { do: act, why: STOP_REASONS[0] }); return { ...x, rid }; }
const user = (k: Kit, id: string) => k.q('SELECT * FROM users WHERE id=?', id)[0], lift = (k: Kit, id: string, why = WHY) => k.adm(`/admin/members/${id}`, { why }), message = (r: { to: string | null }) => decodeURIComponent(r.to!);

test('K1 止めている会員の一覧に、名前、止めた日、通報の理由、情報が消えるまでの日数が出る', async () => {
  const k = await kit(), { a, b } = await stopped(k); k.tick(10 * k.DAY + k.HOUR); const r = await k.adm('/admin/members');
  assert.match(r.text, /けんたさん/); assert.match(r.text, /2月10日 \d\d:\d\dに停止/); assert.match(r.text, /「しつこい、こわい、失礼」の通報/); assert.match(r.text, /あと80日/); assert.doesNotMatch(r.text, /あやさん/); assert.ok(r.text.includes(`/admin/members/${b.id}`)); assert.equal((await k.adm(`/admin/members/${a.id}`)).status, 404);
  assert.match((await k.adm(`/admin/members/${b.id}`)).text, /data-confirm="けんたさんの停止を解きますか/);
});
test('K2 停止を解くと、同じアドレスでまた使える。終わったマッチは戻らず、同じ相手にも出ない', async () => {
  const k = await kit(), { a, b, id } = await stopped(k), c = await k.person('女性', 'まゆ'); assert.match((await b.login()).text, /利用できません/); assert.equal((await lift(k, b.id)).to, '/admin/members?ok=1');
  const old = b.id; assert.equal((await b.login()).to, '/home'); assert.equal(b.id, old); assert.equal((await b.req('/home')).to, '/search'); assert.equal(k.row(id).end_reason, 'suspended'); assert.equal((await b.req(`/talk/${id}`)).status, 404); assert.equal((await a.req(`/talk/${id}`)).status, 404);
  assert.match((await b.req('/search')).text, /まゆ/); assert.match((await c.req('/search')).text, /けんた/); await b.req(`/u/${c.id}/pass`, { from: '/search' }); assert.doesNotMatch((await b.req('/search')).text, /あや/); assert.doesNotMatch((await a.req('/search')).text, /けんた/);
  await a.req(`/u/${b.id}/like`, {}); await b.req(`/u/${a.id}/like`, {}); assert.equal(k.q('SELECT * FROM matches').length, 1); assert.doesNotMatch((await k.adm('/admin/members')).text, /けんた/);
});
test('K3 理由がなければ解けない。解いた人、時刻、理由は1回だけ記録に残り、もう一度止められる', async () => {
  const k = await kit(), { b } = await stopped(k), log = () => k.q("SELECT actor,target,note,at FROM audit_log WHERE action='member_restore'"); assert.match(message(await lift(k, b.id, ' 　')), /理由を書いてください/); assert.equal(user(k, b.id).status, 'suspended'); assert.equal(log().length, 0);
  await lift(k, b.id); assert.deepEqual({ ...log()[0] }, { actor: 'owner', target: b.id, note: WHY, at: k.clock.t }); assert.match(message(await lift(k, b.id)), /解けません/); assert.equal(log().length, 1);
  const c = await k.person('女性', 'まゆ'); await b.login(); k.tick(k.DAY); const m = await k.match(c, b); await c.req(`/report/${m}`, { category: 'お金のやり取りを求められた' }); await k.adm(`/admin/reports/${k.q("SELECT id FROM reports WHERE status='open'")[0].id}`, { do: 'stop', why: STOP_REASONS[0] });
  const t = (await k.adm('/admin/members')).text; assert.match(t, /お金のやり取り/); assert.doesNotMatch(t, /しつこい/); assert.match((await b.login()).text, /利用できません/);
});
test('K4 18歳未満として止めた人は、一覧に出ず、直接送っても解けない', async () => {
  const k = await kit(), { b } = await stopped(k, 'minor', '18歳未満と思われる'), y = new k.Person('young@example.test'), banned = () => k.q('SELECT * FROM banned').length;
  await y.login(); await y.req('/start/basic', k.basic({ birth_year: '2009' })); await y.req('/start/profile', { nickname: 'ゆう', job: '会社員' }); await y.req('/start/age', { doc_type: '在留カード', image: jpeg() }); await k.approve(y, '2009-12-01');
  for (const p of [b, y]) { assert.equal(user(k, p.id).status, 'left'); assert.equal(k.q('SELECT * FROM profiles WHERE user_id=?', p.id).length, 0); assert.equal((await k.adm(`/admin/members/${p.id}`)).status, 404); assert.match(message(await lift(k, p.id)), /解けません/); assert.match((await p.login()).text, /利用できません/); }
  assert.equal(banned(), 2); assert.match((await k.adm('/admin/members')).text, /止めている会員はいません/);
  // 先に止めた人が、あとで18歳未満と分かり、情報を消すのに失敗したとき。半端な状態にはならず、もう一度押すと終わる
  const k2 = await kit(), s = await stopped(k2), key = user(k2, s.b.id).person_key, before = user(k2, s.b.id), real = k2.deps.db.batch.bind(k2.deps.db); let n = 0; (k2.deps.db as any).batch = (l: any) => { if (n++) throw new Error('こわれた'); return real(l); }; await assert.rejects(stopMinor(k2.deps, key)); (k2.deps.db as any).batch = real; assert.deepEqual(user(k2, s.b.id), before);
  await stopMinor(k2.deps, key); assert.equal(user(k2, s.b.id).email_enc, null); assert.doesNotMatch((await k2.adm('/admin/members')).text, /けんた/); assert.equal((await k2.adm(`/admin/members/${s.b.id}`)).status, 404); assert.match(message(await lift(k2, s.b.id)), /解けません/); assert.match((await s.b.login()).text, /利用できません/);
});
test('K5 90日の直前までは解ける。ちょうど90日からは、片付けの前でも解けない。解いたあとは、登録の途中でも30日残る', async () => {
  const k = await kit(), { b, id } = await stopped(k), t0 = user(k, b.id).suspended_at; k.clock.t = t0 + 90 * k.DAY; assert.equal((await k.adm(`/admin/members/${b.id}`)).status, 404); assert.match(message(await lift(k, b.id)), /解けません/);
  k.clock.t--; assert.match((await k.adm('/admin/members')).text, /あと1日/); k.q("UPDATE users SET age_status='none' WHERE id=?", b.id); assert.equal((await lift(k, b.id)).to, '/admin/members?ok=1'); k.tick(29 * k.DAY); await k.cron(); assert.equal(user(k, b.id).status, 'active'); assert.ok(user(k, b.id).email_enc); assert.equal(k.row(id), undefined);
  const k2 = await kit(), s = await stopped(k2); k2.tick(90 * k2.DAY); await k2.cron(); assert.equal(user(k2, s.b.id).status, 'left'); assert.match(message(await lift(k2, s.b.id)), /解けません/); assert.match((await s.b.login()).text, /利用できません/);
});
test('K6 操作の記録は、だれが、いつ、何をを、新しい順に50件ずつ日本語で出す。番号は先頭だけ', async () => {
  const k = await kit(), { b, rid } = await stopped(k); await k.adm(`/admin/reports/${rid}`); await lift(k, b.id); const t = (await k.adm('/admin/log')).text, order = ['停止を解いた', '通報を開いた', '通報を受けて利用を止めた', '年齢を確認した'].map((x) => t.indexOf(x));
  assert.ok(order[0]! > 0); assert.deepEqual(order, [...order].sort((x, y) => x - y)); assert.ok(t.includes('理由: ' + WHY)); assert.match(t, /owner、番号 /); assert.ok(t.includes(b.id.slice(0, 6))); for (const id of [b.id, rid]) assert.equal(t.includes(id), false); assert.doesNotMatch(t, /そのほかの操作|古いものへ/);
  for (let i = 0; i < 100; i++) k.q('INSERT INTO audit_log (actor,action,target,at) VALUES (?,?,?,?)', 'staff@example.test', 'photo_ok', `n${String(i).padStart(3, '0')}xxxxxx`, k.clock.t);
  const ids = async (p: string) => { const r = await k.adm('/admin/log' + p); assert.equal(r.status, 200); assert.doesNotMatch(r.text, /example\.test/); return [...r.text.matchAll(/番号 (n\d\d\d)/g)].map((m) => m[1]); }, one = await ids(''), two = await ids('?p=2');
  assert.deepEqual([one.length, one[0], one.at(-1), two[0], two.at(-1)], [50, 'n099', 'n050', 'n049', 'n000']); assert.match((await k.adm('/admin/log?p=3')).text, /停止を解いた/); for (const p of ['?p=0', '?p=-1', '?p=x', '?p=99999999999999999999']) assert.deepEqual(await ids(p), one);
});
test('K7 この画面から、会話、書類、メールアドレスは見えない。運営でなければ、開くことも解くこともできない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await b.req(`/talk/${id}`, { body: '秘密の約束' }); await a.req(`/report/${id}`, { category: 'そのほか', detail: '困った話', talk: '1' }); await k.adm(`/admin/reports/${k.q('SELECT id FROM reports')[0].id}`, { do: 'stop', why: STOP_REASONS[0] });
  for (const p of ['/admin/members', `/admin/members/${b.id}`, '/admin/log']) { const r = await k.adm(p); assert.equal(r.status, 200); assert.doesNotMatch(r.text, /秘密の約束|困った話|example\.test|<img|運転免許証/); assert.equal((await a.req(p)).status, 404); }
  assert.equal((await a.req(`/admin/members/${b.id}`, { why: WHY })).status, 404); assert.equal(user(k, b.id).status, 'suspended');
});
test('K8 停止と解除が、どこで重なっても、「使用中なのに登録し直せない」ままにならない', async () => {
  for (let at = 0; at < 4; at++) {
    const k = await kit(), { b } = await stopped(k), db = k.deps.db; let n = 0; const between = async () => { if (n++ === at) assert.ok(await restore(k.deps, b.id, 'owner', WHY)); };
    const slow = { prepare: (q: string) => ({ bind: (...p: any[]) => { const s = db.prepare(q).bind(...p); return { all: async () => { await between(); return s.all(); }, run: async () => { await between(); return s.run(); }, s }; } }), batch: async (l: any[]) => { await between(); return db.batch(l.map((x) => x.s)); } };
    await suspendPerson({ ...k.deps, db: slow as any }, user(k, b.id).person_key); assert.equal(user(k, b.id).status === 'active', k.q('SELECT * FROM banned').length === 0, `${at}番目`); assert.ok((await k.adm(`/admin/members/${b.id}`)).status === 200 || (await b.login()).to === '/home');
  }
});
test('K9 止める途中で失敗しても、通報の画面からもう一度止められる', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), real = k.deps.db.batch.bind(k.deps.db); await a.req(`/report/${id}`, { category: 'そのほか' }); const path = `/admin/reports/${k.q('SELECT id FROM reports')[0].id}`;
  let n = 0; (k.deps.db as any).batch = (l: any) => { if (n++) throw new Error('こわれた'); return real(l); }; assert.equal((await k.adm(path, { do: 'stop', why: STOP_REASONS[0] })).status, 500); (k.deps.db as any).batch = real; assert.equal(user(k, b.id).status, 'active');
  const t = (await k.adm(path)).text; assert.match(t, /この会員を止める/); assert.doesNotMatch(t, /もう止まっています/); await k.adm(path, { do: 'stop', why: STOP_REASONS[0] }); assert.equal(user(k, b.id).status, 'suspended'); assert.match((await k.adm('/admin/members')).text, /けんたさん/);
});
test('K10 停止を解く画面に、その人へのほかの通報の数と、まだ確かめていない数が出る。ほかの人への通報は数えない', async () => {
  const k = await kit(), { a, b, id } = await stopped(k), see = async () => (await k.adm(`/admin/members/${b.id}`)).text; assert.match(await see(), /ほかの通報はありません/);
  const file = async () => { await a.req(`/report/${id}`, { category: 'そのほか' }); return k.q("SELECT id FROM reports WHERE status='open' ORDER BY created_at DESC")[0].id; }; await k.adm(`/admin/reports/${await file()}`, { do: 'done' }); assert.match(await see(), /ほかの通報が1件あります。すべて確かめています。/);
  await file(); const c = await k.person('女性', 'まゆ'); await c.req(`/u/${a.id}/report`, { category: 'そのほか' }); assert.match(await see(), /ほかの通報が2件あります。うち1件は、まだ確かめていません。/);
});
