import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkMessage } from '../src/core/moderation.ts';
import { cleanJpeg } from '../src/core/util.ts';
import { STOP_REASONS } from '../src/core/stop.ts';
import { leave } from '../src/week/match.ts';
import { jpeg, kit } from './kit.ts';

test('A1 登録は首都圏の1都3県だけ。外の人は地域とアドレスだけを残せる', async () => {
  const k = await kit(), p = new k.Person('out@example.test'); await p.login();
  assert.equal((await p.req('/start/basic', k.basic({ area: '関西' }))).status, 400); assert.equal((await p.req('/start/basic', k.basic({ area: 'ほかの地域' }))).to, '/start/outside');
  assert.match((await p.req('/start/outside')).text, /東京都、神奈川県、埼玉県、千葉県/); assert.match((await p.req('/start/outside', { area: '関西' })).text, /関西で始めるときに/);
  assert.equal(k.q('SELECT * FROM users').length, 0); assert.equal(k.q('SELECT area FROM waitlist')[0].area, '関西'); assert.equal(k.q('SELECT email_enc FROM waitlist')[0].email_enc.includes('out@'), false);
  const q = new k.Person('in@example.test'); await q.login(); assert.equal((await q.req('/start/basic', k.basic({ area: '千葉県' }))).to, '/home');
});
test('A2 18歳未満、独身でない、同意がない登録は通らない', async () => {
  const k = await kit(), p = new k.Person('a@example.test'); await p.login();
  for (const o of [{ birth_year: '2010' }, { birth_year: '1800' }, { single: '' }, { adult: '' }, { terms: '' }, { keep: '' }, { gender: 'x' }]) assert.equal((await p.req('/start/basic', k.basic(o as any))).status, 400);
});
test('A3 年齢を確かめるまで、ほかの人は見えず、見られない。確かめたら画像を消す', async () => {
  const k = await kit(), a = await k.person('男性', 'けんた'), p = new k.Person('b@example.test'); await p.login(); await p.req('/start/basic', k.basic()); await p.req('/start/profile', { nickname: 'まゆ', job: '看護師', about: '' });
  await p.req('/start/age', { doc_type: 'パスポート', image: jpeg() }); assert.equal((await p.req('/search')).to, '/home'); assert.equal((await p.req(`/u/${a.id}/like`, {})).to, '/home'); assert.doesNotMatch((await a.req('/search')).text, /まゆ/);
  assert.equal(k.files.m.size, 1); await k.approve(p); assert.equal(k.files.m.size, 0); assert.match((await a.req('/search')).text, /まゆ/);
});
test('A4 書類の年が違えば承認できず、18歳未満なら止めて情報を消す。72時間で画像を消す', async () => {
  const k = await kit(), mk = async (e: string, y: string) => { const p = new k.Person(e); await p.login(); await p.req('/start/basic', k.basic({ birth_year: y })); await p.req('/start/profile', { nickname: 'あ', job: 'い' }); await p.req('/start/age', { doc_type: '在留カード', image: jpeg() }); return p; };
  const p = await mk('c@example.test', '1996'); assert.match(decodeURIComponent((await k.approve(p, '1990-01-01')).to!), /違います/);
  const y = await mk('d@example.test', '2009'); await k.approve(y, '2009-02-11'); assert.deepEqual(Object.values(k.q('SELECT status,email_enc,birth_year FROM users WHERE id=?', y.id)[0]), ['left', null, null]); assert.match((await y.login()).text, /利用できません/);
  const z = await mk('e@example.test', '2009'); await k.approve(z, '2009-02-10'); assert.equal(k.q('SELECT age_status FROM users WHERE id=?', z.id)[0].age_status, 'approved');
  k.tick(72 * k.HOUR); await k.cron(); assert.equal(k.files.m.size, 0); assert.equal(k.q('SELECT age_status FROM users WHERE id=?', p.id)[0].age_status, 'none');
});
test('A5 画像に残った撮影場所の記録は、置く前に取り除く。こわれた画像は断る', async () => { const k = await kit(), p = await k.person('女性'); const src = new Uint8Array(await jpeg(0xe1).arrayBuffer()), has = (b: Uint8Array) => new TextDecoder('latin1').decode(b).includes('GPS:'), clean = cleanJpeg(src, 9999);
  assert.ok(has(src)); assert.ok(typeof clean !== 'string' && !has(clean) && clean.at(-1) === 0xd9); assert.ok(!has(cleanJpeg(new Uint8Array(await jpeg(0xe2).arrayBuffer()), 9999) as Uint8Array));
  assert.equal((await p.req('/me/photo', { image: jpeg(0xe1) })).status, 200); assert.equal(typeof cleanJpeg(src.slice(0, 300), 9999), 'string'); assert.equal((await p.req('/me/photo', { image: new File([new Uint8Array(500)], 'x.jpg') })).status, 400); });
test('A6 他人の会話は、読むことも送ることも終えることもできない', async () => {
  const k = await kit(), { a, id } = await k.couple(), x = await k.person('男性', 'よその人'); await a.req(`/talk/${id}`, { body: '2人だけの話' });
  for (const p of [`/talk/${id}`, `/talk/${id}/menu`, `/report/${id}`]) { const r = await x.req(p); assert.equal(r.status, 404); assert.doesNotMatch(r.text, /2人だけの話/); }
  assert.equal((await x.req(`/talk/${id}/new`)).status, 410); await x.req(`/talk/${id}`, { body: '割り込み' }); await x.req(`/talk/${id}/met`, {}); await x.req(`/talk/${id}/end`, {}); await x.req(`/report/${id}`, { category: 'そのほか', talk: '1' });
  assert.equal(k.q('SELECT * FROM messages').length, 1); assert.equal(k.row(id).ended_at, null); assert.equal(k.row(id).a_met_at ?? k.row(id).b_met_at, null); assert.equal(k.q('SELECT * FROM reports').length, 0);
});
test('A7 運営の画面は、運営者でなければ存在も分からない', async () => { const k = await kit(), a = await k.person('女性'); for (const p of ['/admin', '/admin/age', '/admin/photos', '/admin/reports']) assert.equal((await a.req(p)).status, 404); });
test('A8 いいねは1日10人まで。届いたいいねに返す分は数えない', async () => {
  const k = await kit(), a = await k.person('女性', 'あや'), men = []; for (let i = 0; i < 12; i++) men.push(await k.person('男性', `男${i}`)); await men[11]!.req(`/u/${a.id}/like`, {});
  for (let i = 0; i < 10; i++) assert.equal((await a.req(`/u/${men[i]!.id}/like`, {})).to, '/search'); assert.equal((await a.req(`/u/${men[10]!.id}/like`, {})).to, '/search?e=1');
  assert.match((await a.req(`/u/${men[11]!.id}/like`, {})).to!, /new-match/); k.tick(k.DAY); assert.equal((await a.req(`/u/${men[10]!.id}/like`, {})).to, '/search');
});
test('A9 連絡先は交換できる。18歳未満、お金、勧誘は送る前に止める。プロフィールに連絡先は書けない', async () => {
  for (const t of ['LINEのIDはabc_123です', '090-1234-5678に電話して', 'https://example.com で予約しました', 'JSの勉強会に行きます', '私は高校生の先生をしています', '15歳の犬がいます', '投資の番組を見ました', '私は高校生だったころ吹奏楽部でした', '15歳の頃から好きな曲です', 'JSが好きなエンジニアです', '投資に興味ありますか', '副業を始めたばかりで忙しいです', '息子は高校生です', '子供が中学生なんです', '長女は中学生です', 'うちの子は小学生です', '上の子が小学生だよ', '甥っ子は高校生です', '生徒さんは高校生です', 'お子さんは小学生ですか', '絶対に儲からないと思う', '割り切りが早い性格です', '円光寺に行きました', '高1の娘がいます']) assert.equal(checkMessage(t), null, t);
  for (const t of ['17歳だけど会える?', 'お手当ありで会いたい', '副業に興味ありませんか、紹介します', 'ネットワークビジネスを紹介します', 'バイナリーのセミナーがあります', 'JKです', '私は高校生です', 'JKと会いたい', '高校生と会いたい', '中学生と会いたい', '高校生だけど会える?', 'まだ17歳なんだけど', '17才です', '高2です', '高校2年生です', '私は高校生', '割り切りで会える人']) assert.ok(checkMessage(t), t);
  const k = await kit(), { a, id } = await k.couple(); const r = await a.req(`/talk/${id}`, { body: 'ホ別でどう' }); assert.equal(r.status, 400); assert.match(r.text, /ホ別でどう/); assert.equal(k.q('SELECT * FROM messages').length, 0);
  assert.match((await a.req('/me/edit', { nickname: 'あや', job: '会社員', about: 'line: aya', area: '東京都' })).text, /プロフィールに書けません/); assert.match((await a.req('/me/edit', { nickname: 'あや', job: '高校生', about: '', area: '東京都' })).text, /18歳未満/);
});
test('A10 確認コードは5回まで。頼んだ画面からしか使えない', async () => {
  const k = await kit(), p = new k.Person('z@example.test'), r = await p.req('/login', { email: p.email }), ticket = r.text.match(/name="ticket" value="([^"]+)"/)![1]!, code = k.mails[0]!.text.match(/\d{6}/)![0], bad = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 6; i++) await p.req('/login/verify', { email: p.email, code, ticket: 'x' }); for (let i = 0; i < 4; i++) await p.req('/login/verify', { email: p.email, code: bad, ticket });
  assert.equal((await p.req('/login/verify', { email: p.email, code, ticket })).to, '/home');
});
test('A11 ログアウトすると入れない。画面は端末に保存させない', async () => { const k = await kit(), a = await k.person('女性'), t = a.s.token; assert.equal((await a.req('/me')).headers.get('cache-control'), 'no-store'); await a.req('/logout', {}); a.s = { token: t }; assert.equal((await a.req('/me')).to, '/login'); });
test('A12 会話とメールアドレスは暗号化して持つ。HTMLは文字として出す', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/talk/${id}`, { body: '<img src=x onerror=alert(1)>' }); const kept = k.q('SELECT body_enc FROM messages')[0].body_enc; assert.equal(Buffer.from(kept, 'base64url').includes('onerror=alert(1)'), false); assert.equal(await k.deps.keys.open('msg:' + id, kept), '<img src=x onerror=alert(1)>'); assert.doesNotMatch((await b.req(`/talk/${id}`)).text, /<img src=x/);
  assert.equal(JSON.stringify(k.q('SELECT * FROM users')).includes('example.test'), false);
});
test('A13 見送った人は出ず、もう一度見ることもできる', async () => { const k = await kit(), a = await k.person('女性'), b = await k.person('男性', 'けんた'); await a.req(`/u/${b.id}/pass`, { from: '/search' }); assert.match((await a.req('/search')).text, /これで全員/); await a.req('/search/again', {}); assert.match((await a.req('/search')).text, /けんた/); });
test('A14 運営は、見ていた写真だけを公開できる', async () => { const k = await kit(), a = await k.person('女性'); await a.req('/me/photo', { image: jpeg() }); const old = k.q('SELECT file_key FROM photos')[0].file_key; await a.req('/me/photo', { image: jpeg() }); await k.adm(`/admin/photos/${a.id}`, { do: 'ok', seen: old }); assert.equal(k.q('SELECT status FROM photos')[0].status, 'pending'); assert.equal(k.files.m.size, 1); });
test('A15 同じ日にマッチした分も、送ったいいねとして数える', async () => {
  const k = await kit(), a = await k.person('女性', 'あや'), men = []; for (let i = 0; i < 12; i++) men.push(await k.person('男性', `男${i}`));
  for (let i = 0; i < 3; i++) { await a.req(`/u/${men[i]!.id}/like`, {}); await men[i]!.req(`/u/${a.id}/like`, {}); } assert.equal(k.stat('matched'), 3);
  for (let i = 3; i < 10; i++) assert.equal((await a.req(`/u/${men[i]!.id}/like`, {})).to, '/search'); assert.equal((await a.req(`/u/${men[10]!.id}/like`, {})).to, '/search?e=1');
});
test('A16 通報された人が退会して登録し直しても、止められる', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/report/${id}`, { category: 'そのほか' }); await b.req('/me/leave', {}); const b2 = await k.person('男性', '別の名前', b.email), rid = k.q('SELECT id FROM reports')[0].id;
  assert.match((await k.adm(`/admin/reports/${rid}`)).text, /この会員を止める/); await k.adm(`/admin/reports/${rid}`, { do: 'stop', why: STOP_REASONS[0] });
  assert.equal((await b2.req('/home')).to, '/login'); assert.match((await b2.login()).text, /利用できません/);
});
test('A17 首都圏の外で待っていた記録は、登録したときと退会したときに消える', async () => {
  const k = await kit(), p = new k.Person('move@example.test'); await p.login(); await p.req('/start/outside', { area: '関西' }); assert.equal(k.q('SELECT * FROM waitlist').length, 1);
  await p.login(); await p.req('/me/leave', {}); assert.equal(k.q('SELECT * FROM waitlist').length, 0);
  await p.login(); await p.req('/start/outside', { area: '関西' }); await p.login(); await p.req('/start/basic', k.basic()); assert.equal(k.q('SELECT * FROM waitlist').length, 0);
});
test('A18 画像を消すのに失敗しても退会でき、あとで必ず消える', async () => {
  const k = await kit(), a = await k.person('女性'); await a.req('/me/photo', { image: jpeg() }); const del = k.files.delete; k.files.delete = async () => { throw new Error('つながりません'); };
  assert.equal((await a.req('/me/leave', {})).to, '/'); await k.cron(); assert.equal(k.files.m.size, 1); k.files.delete = del; k.tick(2 * k.HOUR); await k.cron(); assert.equal(k.files.m.size, 0); assert.equal(k.q('SELECT * FROM file_drafts').length, 0);
});
test('A19 止めた人の情報は90日、登録の途中の情報は30日で消える', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), p = new k.Person('half@example.test'); await p.login(); await a.req(`/report/${id}`, { category: 'そのほか' }); await k.adm(`/admin/reports/${k.q('SELECT id FROM reports')[0].id}`, { do: 'stop', why: STOP_REASONS[0] });
  const mailOf = (x: string) => k.q('SELECT email_enc FROM users WHERE id=?', x)[0]?.email_enc ?? null;
  k.tick(29 * k.DAY); await k.cron(); assert.ok(mailOf(p.id)); k.tick(2 * k.DAY); await k.cron(); assert.equal(mailOf(p.id), null); assert.ok(mailOf(a.id)); assert.ok(mailOf(b.id)); k.tick(60 * k.DAY); await k.cron(); assert.equal(mailOf(b.id), null); assert.match((await b.login()).text, /利用できません/);
});
test('A20 対応が終わっていない通報は消えない。終わったら90日で消える', async () => {
  const k = await kit(), { a, id } = await k.couple(); await a.req(`/report/${id}`, { category: 'そのほか' }); k.tick(300 * k.DAY); await k.cron(); assert.equal(k.q('SELECT * FROM reports').length, 1);
  await k.adm(`/admin/reports/${k.q('SELECT id FROM reports')[0].id}`, { do: 'none' }); k.tick(89 * k.DAY); await k.cron(); assert.equal(k.q('SELECT * FROM reports').length, 1); k.tick(k.DAY); await k.cron(); assert.equal(k.q('SELECT * FROM reports').length, 0);
});
test('A21 ほかの人が何度もコードを頼んでも、本人は入れる', async () => {
  const k = await kit(), p = new k.Person('v@example.test'); k.client.ip = '198.51.100.9'; const x = new k.Person(p.email); for (let i = 0; i < 12; i++) { k.tick(31_000); await x.req('/login', { email: p.email }); } assert.equal((await x.req('/login', { email: p.email })).status, 429);
  k.client.ip = '192.0.2.1'; const r = await p.req('/login', { email: p.email }), ticket = r.text.match(/name="ticket" value="([^"]+)"/)![1]!, code = k.mails.at(-1)!.text.match(/\d{6}/)![0];
  k.client.ip = '198.51.100.8'; await x.req('/login', { email: p.email }); assert.equal((await p.req('/login/verify', { email: p.email, code, ticket })).to, '/home');
});
test('A22 通報と年齢確認が届いたら、運営にメールで知らせる。中身は書かない', async () => {
  const k = await kit(), { a, id } = await k.couple(), own = () => k.mails.filter((m) => m.to === 'owner@example.test'); assert.match(own()[0]!.text, /年齢確認/); const n = own().length;
  await a.req(`/report/${id}`, { category: 'そのほか', detail: '秘密の話' }); assert.equal(own().length, n + 1); assert.doesNotMatch(own().at(-1)!.text, /あや|けんた|秘密/);
});
test('A23 送り直しを頼まれた人の登録は、その時から30日残る', async () => {
  const k = await kit(), p = new k.Person('slow@example.test'); await p.login(); await p.req('/start/basic', k.basic()); await p.req('/start/profile', { nickname: 'あ', job: 'い' }); k.tick(13 * k.DAY); await p.login(); k.tick(13 * k.DAY); await p.req('/start/age', { doc_type: '在留カード', image: jpeg() });
  k.tick(5 * k.DAY); await k.cron(); await p.login(); assert.equal((await p.req('/home')).to, '/start/age'); k.tick(29 * k.DAY); await k.cron(); assert.ok(k.q('SELECT email_enc FROM users WHERE id=?', p.id)[0].email_enc); k.tick(k.DAY); await k.cron(); assert.equal(k.q('SELECT email_enc FROM users WHERE id=?', p.id)[0].email_enc, null);
});
test('A24 通報で18歳未満と分かった人は、情報もすぐに消す', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/report/${id}`, { category: '18歳未満と思われる' }); const rid = k.q('SELECT id FROM reports')[0].id; await k.adm(`/admin/reports/${rid}`, { do: 'x' }); assert.equal(k.q('SELECT status FROM reports')[0].status, 'open');
  await k.adm(`/admin/reports/${rid}`, { do: 'minor' }); const u = k.q('SELECT * FROM users WHERE id=?', b.id)[0]; assert.deepEqual([u.email_enc, u.birth_year], [null, null]); assert.match((await b.login()).text, /利用できません/);
});
test('A25 待っている人が、ログインしただけで放っておいても、待つ記録は残る', async () => {
  const k = await kit(), p = new k.Person('wait@example.test'); await p.login(); await p.req('/start/outside', { area: '関西' }); await p.login(); k.tick(31 * k.DAY); await k.cron(); assert.equal(k.q("SELECT * FROM users WHERE status='active'").length, 0); assert.equal(k.q('SELECT * FROM waitlist').length, 1);
});
test('A26 写真を同時に2枚送っても、退会と同時に送っても、余った画像は残らない', async () => {
  const k = await kit(), a = await k.person('女性'), up = () => a.req('/me/photo', { image: jpeg() }); await Promise.all([up(), up()]); await up(); assert.equal(k.files.m.size, 1);
  const put = k.files.put.bind(k.files); k.files.put = async (...x: Parameters<typeof put>) => { await put(...x); await leave(k.deps, a.id); }; await up(); assert.equal(k.files.m.size, 0); assert.equal(k.q('SELECT * FROM photos').length, 0);
});
test('A27 確かめていない書類が残っていれば、運営に半日ごとに知らせる', async () => {
  const k = await kit(), p = new k.Person('q@example.test'); await p.login(); await p.req('/start/basic', k.basic()); await p.req('/start/profile', { nickname: 'あ', job: 'い' }); await p.req('/start/age', { doc_type: '在留カード', image: jpeg() });
  k.mails.length = 0; for (let i = 0; i < 24; i++) { k.tick(k.HOUR); await k.cron(); } assert.equal(k.mails.filter((m) => /年齢確認1件/.test(m.text)).length, 2);
});
test('A28 片付けの1つが失敗しても、ほかは進み、運営に知らせる', async () => {
  const k = await kit(), { a } = await k.couple(); await a.req('/logout', {}); await a.login(); k.tick(20 * k.DAY); const real = k.deps.db.prepare.bind(k.deps.db); (k.deps.db as any).prepare = (q: string) => { if (q.includes("end_reason='expired'")) throw new Error('こわれた'); return real(q); };
  k.mails.length = 0; await assert.rejects(k.cron(), /settle/); await assert.rejects(k.cron(), /settle/); assert.equal(k.q('SELECT * FROM sessions').length, 0); assert.equal(k.mails.filter((m) => /失敗/.test(m.text)).length, 1);
});
test('A29 いいねを送った人は、さがすに出てこない', async () => { const k = await kit(), a = await k.person('女性'), b = await k.person('男性', 'けんた'); assert.match((await a.req('/search')).text, /けんた/); await a.req(`/u/${b.id}/like`, { from: '/search' }); assert.doesNotMatch((await a.req('/search')).text, /けんた/); });
