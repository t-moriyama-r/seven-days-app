import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changesSince, TERMS } from '../src/core/terms.ts';
import { jpeg, kit } from './kit.ts';

type Kit = Awaited<ReturnType<typeof kit>>;
/** 規約が変わったことにする。全員が1つ前の規約に同意したままになる */
const change = (k: Kit) => k.q('UPDATE users SET agreed_terms=?', TERMS - 1);
const ok = (to: string) => ({ to, terms: String(TERMS), keep: '1', check: '1' });
const saved = (k: Kit, id: string) => Object.values(k.q('SELECT agreed_terms,agreed_at FROM users WHERE id=?', id)[0]);

test('G1 規約、30日残すこと、機械で確かめることの、どれか1つでも同意がなければ登録を終えられない', async () => {
  const k = await kit(), p = new k.Person('a@example.test'); await p.login(); const page = (await p.req('/start/basic')).text;
  const boxes = page.match(/<label class="agree">.*?<\/label>/gs)!; assert.equal(boxes.filter((x) => /30日残す/.test(x) && !/機械/.test(x)).length, 1); assert.equal(boxes.filter((x) => /送る前に、禁止の内容がないかを機械で確かめる/.test(x) && !/30日/.test(x)).length, 1);
  for (const o of [{ terms: '' }, { keep: '' }, { check: '' }]) { const r = await p.req('/start/basic', k.basic(o as any)); assert.equal(r.status, 400); assert.match(r.text, /すべての確認/); }
  const old = await p.req('/start/basic', k.basic({ terms: String(TERMS - 1) })); assert.equal(old.status, 400); assert.match(old.text, /規約が変わりました。もう一度確かめてください/);
  assert.equal((await p.req('/home')).to, '/start/basic'); assert.deepEqual(saved(k, p.id), [0, null]);
  assert.equal((await p.req('/start/basic', k.basic())).to, '/home'); assert.deepEqual(saved(k, p.id), [TERMS, k.clock.t]);
});
test('G2 規約が変わると同意の画面に移り、同意すると元の画面に戻る', async () => {
  const k = await kit(), { a, id } = await k.couple(); change(k); k.tick(k.HOUR);
  for (const path of ['/home', '/search', `/talk/${id}?before=5`, '/me/edit']) assert.equal((await a.req(path)).to, `/agree?to=${encodeURIComponent(path)}`);
  const page = await a.req(`/agree?to=${encodeURIComponent(`/talk/${id}?before=5`)}`); assert.equal(page.status, 200); for (const x of changesSince(TERMS - 1)) assert.ok(page.text.includes(x)); assert.match(page.text, /href="\/terms"/); assert.match(page.text, new RegExp(`name="to" value="/talk/${id}\\?before=5"`));
  assert.equal((await a.req('/agree', ok(`/talk/${id}?before=5`))).to, `/talk/${id}?before=5`); assert.deepEqual(saved(k, a.id), [TERMS, k.clock.t]); assert.equal((await a.req(`/talk/${id}`)).status, 200);
  const at = k.clock.t; k.tick(k.HOUR); assert.equal((await a.req('/agree?to=/me')).to, '/me'); await a.req('/agree', ok('/me')); assert.deepEqual(saved(k, a.id), [TERMS, at]);
});
test('G3 同意し直すまでは、会話も写真も見られない。退会、ログアウト、規約を読むことはできる', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('男性', 'たくや'); change(k);
  await a.req(`/talk/${id}`, { body: 'こんにちは' }); await a.req(`/talk/${id}/met`, {}); await a.req(`/u/${c.id}/like`, {}); assert.equal(k.q('SELECT * FROM messages').length, 0); assert.equal(k.row(id).a_met_at ?? k.row(id).b_met_at, null); assert.equal(k.q('SELECT * FROM likes WHERE to_id=?', c.id).length, 0);
  for (const o of [{ terms: '' }, { terms: String(TERMS - 1) }, { keep: '' }, { check: '' }]) assert.equal((await a.req('/agree', { ...ok('/me'), ...o } as any)).status, 400); assert.equal((await a.req('/me')).to, '/agree?to=%2Fme');
  for (const path of [`/photo/${b.id}`, `/talk/${id}/menu`]) assert.match((await a.req(path)).to!, /^\/agree\?/);
  for (const path of ['/terms', '/privacy', '/me/leave']) assert.equal((await a.req(path)).status, 200);
  await a.req('/logout', {}); assert.equal((await a.req('/me')).to, '/login'); assert.equal((await b.req('/me/leave', {})).to, '/'); assert.equal(k.row(id).end_reason, 'left');
});
test('G4 同意の画面で止まっている間も、マッチは7日で消える', async () => {
  const k = await kit(), { a, b, id, at } = await k.couple(); k.tick(6 * k.DAY); change(k); assert.equal(k.row(id).expires_at, at + 7 * k.DAY); assert.match((await a.req('/agree')).text, /マッチの7日は進みます/);
  k.mails.length = 0; await k.cron(); assert.ok(k.mails.some((m) => m.to === a.email && /24時間/.test(m.text)));
  await b.req('/agree', ok('/talk')); k.tick(k.DAY - 1); assert.equal((await b.req(`/talk/${id}`)).status, 200); k.tick(1); assert.equal((await b.req(`/talk/${id}`)).status, 404); await a.req('/agree', ok('/talk')); assert.equal((await a.req(`/talk/${id}`)).status, 404); assert.equal(k.row(id).expires_at, at + 7 * k.DAY);
});
test('G5 途中の操作は、済んでいないと伝えて元の画面に戻す。ほかのサイトには送らない', async () => {
  const k = await kit(), { a, id } = await k.couple(); change(k); const r = await a.req(`/talk/${id}`, { body: 'こんにちは' }, { Referer: `https://app.test/talk/${id}` }); assert.equal(r.to, `/agree?to=%2Ftalk%2F${id}&undone=1`); const page = await a.req(r.to!); assert.equal(page.status, 200); assert.match(page.text, /まだ終わっていません/);
  assert.equal((await a.req(`/u/${id}/pass`, {})).to, '/agree?to=%2Fhome&undone=1'); assert.equal((await a.req(`/talk/${id}/new?after=0`)).status, 205); assert.match(JSON.parse((await a.req('/me/photo', { image: jpeg() })).text).to, /^\/agree\?/); assert.equal(k.files.m.size, 0);
  for (const to of ['https://evil.example/', '//evil.example', '//2130706433', '/\\evil.example', 'javascript:alert(1)', '/\n/evil.example', '']) { change(k); assert.equal((await a.req('/agree', ok(to))).to, '/home', to); assert.equal((await a.req(`/agree?to=${encodeURIComponent(to)}`)).to, '/home', to); }
});
test('G6 登録の途中の人にも聞き直し、続きに戻す。年齢確認の画面に、18歳未満は使えないと出す', async () => {
  const k = await kit(), p = new k.Person('b@example.test'); await p.login(); assert.equal((await p.req('/agree')).to, '/home'); assert.equal((await p.req('/home')).to, '/start/basic');
  await p.req('/start/basic', k.basic()); await p.req('/start/profile', { nickname: 'まゆ', job: '看護師' }); assert.match((await p.req('/start/age')).text, /18歳未満の方は利用できません/);
  change(k); assert.match(JSON.parse((await p.req('/start/age', { doc_type: 'パスポート', image: jpeg() })).text).to, /^\/agree\?/); assert.equal(k.q('SELECT * FROM age_checks').length, 0);
  assert.equal((await p.req('/start/age')).to, '/agree?to=%2Fstart%2Fage'); assert.equal((await p.req('/agree', ok('/start/age'))).to, '/start/age'); assert.equal((await p.req('/start/age')).status, 200); assert.equal((await p.req('/search')).to, '/home');
});
test('G7 同意し直す前でも、通報、ブロック、マッチを終えることはできる', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('男性', 'たくや'), old = await k.match(a, c); await a.req(`/talk/${old}/end`, {}); await b.req(`/talk/${id}`, { body: '会話の中身' }); change(k);
  const page = (await a.req('/agree')).text; assert.match(page, /href="\/ended">困ったことがあるときは、同意しなくても通報できます/); assert.match(page, /先に110番/);
  const list = await a.req('/ended'); assert.equal(list.status, 200); for (const x of [`href="/report/${id}"`, `action="/talk/${id}/end"`, `href="/report/${old}"`]) assert.ok(list.text.includes(x), x); assert.doesNotMatch(list.text, /会話の中身/);
  for (const m of [id, old]) { const p = await a.req(`/report/${m}`); assert.equal(p.status, 200); assert.doesNotMatch(p.text, /会話の中身/); }
  assert.match((await a.req(`/report/${id}`, { category: 'そのほか', talk: '1', block: '1' })).text, /通報を受け付けました/); assert.equal(k.q('SELECT * FROM reports').length, 1); assert.equal(k.q('SELECT * FROM blocks').length, 1); assert.equal(k.row(id).end_reason, 'blocked');
  const d = await k.person('男性', 'しょう'); change(k); assert.equal((await a.req(`/u/${d.id}/report`)).status, 200); await a.req(`/u/${d.id}/report`, { category: 'そのほか', block: '1' }); assert.equal(k.q('SELECT * FROM blocks').length, 2);
  await a.req('/agree', ok('/me')); assert.doesNotMatch((await a.req('/ended')).text, /続いているマッチ/);
});
test('G8 同意し直す前でも、続いているマッチを終えられる。年齢確認が済んでいない人は、同意してから', async () => {
  const k = await kit(), { a, id } = await k.couple(), p = new k.Person('c@example.test'); await p.login(); await p.req('/start/basic', k.basic()); change(k);
  await a.req(`/talk/${id}/end`, {}); assert.equal(k.row(id).end_reason, 'ended'); assert.equal((await p.req('/ended')).to, '/agree?to=%2Fended'); assert.doesNotMatch((await p.req('/agree')).text, /同意しなくても通報/);
});
test('G9 同意した番号が読めないときは、同意していないものとして止める', async () => {
  const k = await kit(), a = await k.person('女性'); k.q('ALTER TABLE users DROP COLUMN agreed_terms'); assert.equal((await a.req('/search')).to, '/agree?to=%2Fsearch');
});
