import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STOP_REASONS } from '../src/core/stop.ts';
import { leftLabel, MATCH_MS } from '../src/week/rules.ts';
import { send } from '../src/week/match.ts';
import { jpeg, kit } from './kit.ts';

// docs/design.md の「マッチしてからの決まり」の行ごとに、W1〜W8 の番号を付けている
test('W1 2人ともいいねを押すと、168時間の時計が動く。片方だけでは動かない', async () => {
  const k = await kit(), a = await k.person('女性', 'あや'), b = await k.person('男性', 'けんた');
  assert.equal((await a.req(`/u/${b.id}/like`, { from: '/search' })).to, '/search'); assert.equal(k.q('SELECT * FROM matches').length, 0);
  assert.match((await b.req('/likes')).text, /あや/);
  const r = await b.req(`/u/${a.id}/like`, { from: '/likes' }); assert.match(r.to!, /new-match$/);
  const m = k.q('SELECT * FROM matches')[0]; assert.equal(m.expires_at - m.created_at, 168 * k.HOUR);
  for (const p of [a, b]) { assert.match((await p.req(`/talk/${m.id}`)).text, /あと<span data-label="[^"]*">7日|あと<span data-label[^>]*>7日/); assert.match((await p.req('/talk')).text, /消えるまで/); }
  assert.equal(k.q('SELECT * FROM likes').length, 0);
});
test('W1 同時に押しても、マッチは1つしかできない', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性');
  await Promise.all([a.req(`/u/${b.id}/like`, { from: '/search' })]); await Promise.all([b.req(`/u/${a.id}/like`, {}), b.req(`/u/${a.id}/like`, {})]);
  assert.equal(k.q('SELECT * FROM matches').length, 1); assert.equal(k.stat('matched'), 1);
});
test('W2 残り24時間で色が変わり、メールは2人に1回だけ。名前と会話は書かない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); k.mails.length = 0;
  k.tick(6 * k.DAY - 1); await k.cron(); assert.equal(k.mails.length, 0); assert.doesNotMatch((await a.req(`/talk/${id}`)).text, /class="count hot"/);
  k.tick(1); await k.cron(); await k.cron(); assert.deepEqual(k.mails.map((m) => m.to).sort(), [a.email, b.email].sort());
  for (const m of k.mails) assert.doesNotMatch(m.subject + m.text, /あや|けんた/);
  assert.match((await a.req(`/talk/${id}`)).text, /class="count hot"/);
});
test('W3 1人だけ「会った」を押しても時計は止まらない。相手には見える', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), end = k.row(id).expires_at;
  await a.req(`/talk/${id}/met`, {}); await a.req(`/talk/${id}/met`, {});
  assert.equal(k.row(id).expires_at, end); assert.equal(k.row(id).kept_at, null);
  assert.match((await b.req(`/talk/${id}`)).text, /あやさんが「会った」を押しました/); assert.match((await a.req(`/talk/${id}`)).text, /相手を待っています/);
  k.tick(7 * k.DAY); assert.equal((await b.req(`/talk/${id}`)).status, 404);
});
test('W4 2人とも「会った」を押すと残る。7日たっても、30日たっても消えない', async () => {
  const k = await kit(), { a, b, id } = await k.couple();
  await a.req(`/talk/${id}`, { body: '明日会いましょう' }); await a.req(`/talk/${id}/met`, {}); k.tick(7 * k.DAY - 1); await b.req(`/talk/${id}/met`, {});
  assert.equal(k.row(id).expires_at, null); assert.equal(k.stat('kept'), 1);
  for (const d of [1, 8 * k.DAY, 40 * k.DAY]) { k.tick(d); await k.cron(); a.s = {}; b.s = {}; await a.login(); await b.login(); assert.match((await a.req(`/talk/${id}`)).text, /このチャットは残ります/); assert.match((await b.req(`/talk/${id}`)).text, /明日会いましょう/); }
  assert.equal((await b.req(`/talk/${id}`, { body: 'またね' })).status, 303); assert.equal(k.stat('expired'), 0);
});
test('W4 期限ちょうどに押した「会った」は間に合わない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/talk/${id}/met`, {}); k.tick(MATCH_MS); await b.req(`/talk/${id}/met`, {});
  assert.equal(k.row(id).kept_at, null); assert.equal(k.stat('kept'), 0); assert.equal((await a.req(`/talk/${id}`)).status, 404);
});
test('W5 7日の1ミリ秒前は使え、ちょうどで消える。定期処理が動いていなくても同じ', async () => {
  const k = await kit(), { a, b, id, at } = await k.couple(); await a.req(`/talk/${id}`, { body: '最初の言葉' });
  k.clock.t = at + MATCH_MS - 1; assert.match((await b.req(`/talk/${id}`)).text, /最初の言葉/); assert.equal((await b.req(`/talk/${id}`, { body: '間に合った' })).status, 303);
  k.clock.t = at + MATCH_MS;
  for (const p of [a, b]) {
    const r = await p.req(`/talk/${id}`); assert.equal(r.status, 404); assert.doesNotMatch(r.text, /最初の言葉/);
    assert.equal((await p.req(`/talk/${id}/new`)).status, 410); assert.equal((await p.req(`/talk/${id}/new-match`)).to, '/talk'); assert.equal((await p.req(`/talk/${id}/menu`)).status, 404);
    assert.doesNotMatch((await p.req('/talk')).text, /消えるまで|最初の言葉|間に合った/);
  }
  assert.match((await a.req(`/talk/${id}`, { body: '遅かった' })).text, /送られていません/); assert.equal(k.q('SELECT * FROM messages').length, 2);
});
test('W5 画面を開いたまま期限が来ても、書き込む文の中で断る', async () => {
  const k = await kit(), { a, id } = await k.couple(); k.tick(MATCH_MS); assert.equal(await send(k.deps, a.id, id, 'すべりこみ'), false); assert.equal(k.q('SELECT * FROM messages').length, 0);
});
test('W5 消えた相手は、さがす、いいね、プロフィール、写真のどこにも二度と出ない', async () => {
  const k = await kit(), { a, b } = await k.couple(); await b.req('/me/photo', { image: jpeg() }); await k.adm(`/admin/photos/${b.id}`, { do: 'ok', seen: k.q('SELECT file_key FROM photos')[0].file_key });
  assert.equal((await a.req(`/photo/${b.id}`)).status, 200);
  for (const d of [7 * k.DAY, 6 * k.DAY, 40 * k.DAY]) {
    k.tick(d); await k.cron(); a.s = {}; b.s = {}; await a.login(); await b.login();
    assert.doesNotMatch((await a.req('/search')).text, /けんた/); await a.req(`/u/${b.id}/like`, {}); await b.req(`/u/${a.id}/like`, {});
    assert.equal((await a.req(`/photo/${b.id}`)).status, 404); assert.equal((await a.req(`/u/${b.id}/report`)).status, 404);
  }
  assert.equal(k.q('SELECT * FROM likes').length, 0); assert.equal(k.stat('matched'), 1);
});
test('W5 定期処理が遅れても、終わった時刻は期限の時刻になる', async () => {
  const k = await kit(), { id, at } = await k.couple(); k.tick(9 * k.DAY); await k.cron(); assert.equal(k.row(id).ended_at, at + MATCH_MS); assert.equal(k.row(id).end_reason, 'expired'); await k.cron(); assert.equal(k.stat('expired'), 1);
});
test('W6 ブロックすると、その場で2人の画面から消える', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/report/${id}`, { category: 'しつこい、こわい、失礼', block: '1' });
  for (const p of [a, b]) { assert.equal((await p.req(`/talk/${id}`)).status, 404); assert.equal((await p.req('/search')).text.includes(p === a ? 'けんた' : 'あや'), false); }
  assert.equal(k.row(id).end_reason, 'blocked');
});
test('W6 自分で終えたときと、残ったチャットを終えたときも、2人から消える', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/talk/${id}/met`, {}); await b.req(`/talk/${id}/met`, {}); await b.req(`/talk/${id}/end`, {});
  assert.equal((await a.req(`/talk/${id}`)).status, 404); assert.equal(k.stat('ended'), 0); // 会えた組は、途中で終えた数に入れない
  assert.match((await a.req('/ended')).text, /けんた/);
});
test('W6 退会すると、本人の情報はすぐ消え、相手の画面からも消える', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await b.req('/me/photo', { image: jpeg() }); await b.req('/me/leave', {});
  assert.equal((await a.req(`/talk/${id}`)).status, 404); assert.equal((await b.req('/home')).to, '/login');
  const u = k.q('SELECT * FROM users WHERE id=?', b.id)[0]; assert.deepEqual([u.email_enc, u.email_hash, u.gender, u.birth_year, u.area], [null, null, null, null, null]);
  assert.equal(k.q('SELECT * FROM profiles WHERE user_id=?', b.id).length, 0); assert.equal(k.files.m.size, 0);
});
test('W6 退会して同じアドレスで登録し直しても、終わった相手とブロックした相手には出ない', async () => {
  const k = await kit(), { a, b } = await k.couple(), x = await k.person('女性', 'なつ'); await x.req(`/u/${b.id}/report`, { category: 'そのほか', block: '1' });
  await b.req('/me/leave', {}); k.tick(40 * k.DAY); await k.cron(); const b2 = await k.person('男性', '別の名前', b.email); assert.notEqual(b2.id, b.id);
  a.s = {}; x.s = {}; await a.login(); await x.login();
  assert.doesNotMatch((await a.req('/search')).text, /別の名前/); assert.doesNotMatch((await x.req('/search')).text, /別の名前/); assert.doesNotMatch((await b2.req('/search')).text, /あや|なつ/);
});
test('W6 運営が止めると、マッチが消え、同じアドレスでは入れない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/report/${id}`, { category: 'そのほか' }); await k.adm(`/admin/reports/${k.q('SELECT id FROM reports')[0].id}`, { do: 'stop', why: STOP_REASONS[0] });
  assert.equal((await a.req(`/talk/${id}`)).status, 404); assert.equal((await b.req('/home')).to, '/login'); assert.match((await b.login()).text, /利用できません/);
});
test('W7 消えてから30日までは、会話を添えて通報できる。本人たちは会話を読めない', async () => {
  const k = await kit(), { a, b, id, at } = await k.couple(); await b.req(`/talk/${id}`, { body: 'お金を貸してほしい' }); k.clock.t = at + MATCH_MS + 30 * k.DAY - 1; await k.cron(); a.s = {}; await a.login(); k.clock.t = at + MATCH_MS + 30 * k.DAY - 1;
  const list = await a.req('/ended'); assert.match(list.text, /けんた/); assert.doesNotMatch(list.text, /お金を貸して/); const form = await a.req(`/report/${id}`); assert.match(form.text, /会話を添える/); assert.doesNotMatch(form.text, /お金を貸して/);
  await a.req(`/report/${id}`, { category: 'お金のやり取りを求められた', talk: '1', detail: '断りました' });
  const r = k.q('SELECT * FROM reports')[0]; assert.doesNotMatch(r.evidence_enc, /お金/); const page = await k.adm(`/admin/reports/${r.id}`); assert.match(page.text, /お金を貸してほしい/); assert.match(page.text, /断りました/);
});
test('W7 会話を添えない通報では、運営も会話を読めない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await b.req(`/talk/${id}`, { body: '読まれたくない話' }); await a.req(`/report/${id}`, { category: 'そのほか' });
  const r = k.q('SELECT * FROM reports')[0]; assert.equal(r.evidence_enc, null); for (const p of ['/admin', '/admin/reports', `/admin/reports/${r.id}`]) assert.doesNotMatch((await k.adm(p)).text, /読まれたくない話/);
});
test('W8 消えてから30日で、会話のデータも消える。通報に添えた分は残る', async () => {
  const k = await kit(), { a, id, at } = await k.couple(); await a.req(`/talk/${id}`, { body: '消える話' }); await a.req(`/report/${id}`, { category: 'そのほか', talk: '1' });
  k.clock.t = at + MATCH_MS + 30 * k.DAY - 1; await k.cron(); assert.equal(k.q('SELECT * FROM messages').length, 1);
  k.tick(1); assert.equal((await k.deps.db.prepare('SELECT 1').first()) !== null, true); await k.cron(); assert.equal(k.q('SELECT * FROM messages').length, 0); assert.equal(k.q('SELECT * FROM matches').length, 0);
  assert.equal(k.q('SELECT * FROM pairs').length, 1); assert.ok(k.q('SELECT evidence_enc FROM reports')[0].evidence_enc);
});
test('W5 登録し直して1年以上使っても、終わった相手には出ない', async () => {
  const k = await kit(), { a, b } = await k.couple(); await b.req('/me/leave', {}); k.tick(k.DAY); const b2 = await k.person('男性', '別の名前', b.email); k.tick(400 * k.DAY); await k.cron();
  a.s = {}; b2.s = {}; await a.login(); await b2.login(); assert.doesNotMatch((await a.req('/search')).text, /別の名前/); assert.doesNotMatch((await b2.req('/search')).text, /あや/);
});
test('W3 開いたままの画面も、相手の「会った」とチャットが残ったことに気づく', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), at = async (s: string) => (await a.req(`/talk/${id}/new?after=0&state=${s}`)).status;
  assert.match((await a.req(`/talk/${id}`)).text, /data-state="00"/); assert.equal(await at('00'), 204); await b.req(`/talk/${id}/met`, {}); assert.equal(await at('00'), 205); assert.equal(await at('01'), 204); await a.req(`/talk/${id}/met`, {}); assert.equal(await at('01'), 205); assert.equal(await at('kept'), 204);
});
test('W7 新着が50通をこえても、古い方から順に漏れなく届く', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); for (let i = 0; i < 60; i++) { k.tick(3000); await b.req(`/talk/${id}`, { body: `通番${i}番` }); }
  const one = (await a.req(`/talk/${id}/new?after=0`)).text, last = [...one.matchAll(/data-seq="(\d+)"/g)].at(-1)![1]; assert.match(one, /通番0番/); assert.doesNotMatch(one, /通番59番/); const two = (await a.req(`/talk/${id}/new?after=${last}`)).text; assert.match(two, /通番50番/); assert.match(two, /通番59番/);
});
test('W8 退会した人の行も30日で消え、照合用の値は1年で消える', async () => {
  const k = await kit(), { a, b } = await k.couple(); await b.req('/me/leave', {}); k.tick(30 * k.DAY); await k.cron(); assert.equal(k.q('SELECT * FROM users WHERE id=?', b.id).length, 0); assert.equal(k.q('SELECT * FROM pairs').length, 1);
  k.tick(200 * k.DAY); a.s = {}; await a.login(); await a.req('/me/leave', {}); k.tick(135 * k.DAY); await k.cron(); assert.equal(k.q('SELECT * FROM pairs').length, 0); // 先に退会した人の1年で消える
});
test('W9 件数だけを月ごとに数える。だれのことかは残らない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('男性', 'たくや'); await k.match(a, c);
  await a.req(`/talk/${id}`, { body: 'こんにちは' }); assert.equal(k.stat('talked'), 0); await b.req(`/talk/${id}`, { body: 'こんにちは' }); await b.req(`/talk/${id}`, { body: 'もう1通' }); assert.equal(k.stat('talked'), 1);
  await a.req(`/talk/${id}/met`, {}); await b.req(`/talk/${id}/met`, {}); k.tick(8 * k.DAY); await k.cron();
  assert.deepEqual(k.q('SELECT month,k,n FROM stats ORDER BY k').map((r) => [r.month, r.k, r.n]), [['2027-02', 'expired', 1], ['2027-02', 'kept', 1], ['2027-02', 'matched', 2], ['2027-02', 'talked', 1]]);
  assert.match((await k.adm('/admin')).text, /50%/);
});
test('残り時間の表し方', () => { const H = 3600_000; assert.deepEqual([MATCH_MS, 57 * H, 24 * H, 15 * H, 60_001, 1, 0].map(leftLabel), ['7日', '2日と9時間', '1日', '15時間', '2分', '1分', '終わり']); });
