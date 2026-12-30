import assert from 'node:assert/strict';
import { Agent, request } from 'node:http';
import { after, before, test } from 'node:test';
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare';
import { statements } from '../scripts/migrations.mjs';
const HOST = 'https://app.test', enc = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const mails = [], RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
let mf, db, pair, other, turnstile = true;
const jwt = async (o = {}, key = pair, head = {}) => { const h = enc({ alg: 'RS256', kid: 'k1', ...head }), p = enc({ aud: ['aud1'], iss: 'https://team1.cloudflareaccess.com', exp: Date.now() / 1000 + 600, email: 'owner@example.test', ...o }); return `${h}.${p}.${Buffer.from(await crypto.subtle.sign(RSA.name, key.privateKey, Buffer.from(`${h}.${p}`))).toString('base64url')}`; };
before(async () => {
  const gen = () => crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']); [pair, other] = await Promise.all([gen(), gen()]);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: process.env.WORKER, modulesRoot: '/', compatibilityDate: '2026-12-01', d1Databases: ['DB'], kvNamespaces: ['FILES'],
    bindings: { APP_SECRET: 'x'.repeat(40), MAIL_KEY: 'k', MAIL_FROM: 'no-reply@example.test', OPERATOR_EMAIL: 'owner@example.test', ACCESS_TEAM: 'team1', ACCESS_AUD: 'aud1', TURNSTILE_SITE: 'site1', TURNSTILE_SECRET: 's' },
    outboundService: async (req) => {
      const u = new URL(req.url);
      if (u.host === 'api.resend.com') { mails.push(await req.json()); return Response.json({ id: '1' }); }
      if (u.host === 'team1.cloudflareaccess.com') return Response.json({ keys: [jwk] });
      if (u.host === 'challenges.cloudflare.com') return Response.json({ success: turnstile });
      return new Response('no', { status: 500 });
    },
  }));
  db = await mf.getD1Database('DB');
  await db.batch(statements().map((s) => db.prepare(s)));
});
after(() => mf.dispose());
class Browser {
  cookie = ''; constructor(email, ip = '192.0.2.1') { this.email = email; this.ip = ip; }
  async req(path, form, headers = {}) {
    const h = { 'CF-Connecting-IP': this.ip, ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers }; let init = { headers: h, redirect: 'manual' };
    if (form) { const f = new FormData(); for (const [k, v] of Object.entries(form)) f.append(k, v); const r = new Request(HOST, { method: 'POST', body: f }), body = Buffer.from(await r.arrayBuffer()); init = { ...init, method: 'POST', body, headers: { Origin: HOST, 'Content-Type': r.headers.get('content-type'), 'Content-Length': String(body.length), ...h } }; }
    const r = await mf.dispatchFetch(HOST + path, init), set = r.headers.get('set-cookie'); if (set) { this.set = set; const v = set.split(';')[0]; this.cookie = v.endsWith('=') ? '' : v; }
    const image = r.headers.get('content-type')?.startsWith('image/'); return { status: r.status, to: r.headers.get('location'), headers: r.headers, text: image ? `(画像${(await r.arrayBuffer()).byteLength})` : await r.text() };
  }
  async login() { const r = await this.req('/login', { email: this.email, 'cf-turnstile-response': 't' }), ticket = r.text.match(/name="ticket" value="([^"]+)"/)?.[1], code = mails.findLast((m) => m.to[0] === this.email)?.text.match(/\d{6}/)?.[0]; return this.req('/login/verify', { email: this.email, ticket, code }); }
}
const jpeg = () => { const b = new Uint8Array(400); b.set([0xff, 0xd8, 0xff, 0xdb, 0, 4, 0, 0, 0xff, 0xda, 0, 2]); b.set([0xff, 0xd9], 398); return new File([b], 'a.jpg', { type: 'image/jpeg' }); };
const admin = async (path, form) => new Browser('').req(path, form, { 'Cf-Access-Jwt-Assertion': await jwt() });
async function person(name, gender, email) {
  const p = new Browser(email); assert.equal((await p.login()).to, '/home'); const terms = (await p.req('/start/basic')).text.match(/name="terms" value="(\d+)"/)[1]; await p.req('/start/basic', { gender, birth_year: '1996', area: '東京都', single: '1', adult: '1', terms, keep: '1', check: '1' }); await p.req('/start/profile', { nickname: name, job: '会社員', about: '' });
  await p.req('/start/age', { doc_type: '運転免許証', image: jpeg() }); const a = await db.prepare("SELECT id,user_id FROM age_checks WHERE status='pending'").first(); p.id = a.user_id;
  assert.equal((await admin(`/admin/age/${a.id}/image`)).status, 200); assert.equal((await admin(`/admin/age/${a.id}`, { do: 'ok', birth: '1996-04-01' })).to, '/admin/age'); assert.equal((await p.req('/home')).to, '/search'); return p;
}
test('C1 登録から、マッチ、会話、7日で消えるまでが、Cloudflareと同じ環境で動く', async () => {
  const a = await person('あや', '女性', 'a@example.test'), b = await person('けんた', '男性', 'b@example.test');
  assert.match((await a.req('/search')).text, /けんた/); await a.req(`/u/${b.id}/like`, { from: '/search' }); const to = (await b.req(`/u/${a.id}/like`, { from: '/likes' })).to; assert.match(to, /new-match$/); const id = to.split('/')[2];
  await a.req(`/talk/${id}`, { body: '土曜はどうですか' }); assert.match((await b.req(`/talk/${id}`)).text, /土曜はどうですか/); assert.equal((await b.req(`/talk/${id}/new?after=99&state=00`)).status, 204); await b.req(`/talk/${id}`, { body: 'はい' });
  await b.req('/me/photo', { image: jpeg() }); const ph = await db.prepare('SELECT file_key FROM photos').first(); await admin(`/admin/photos/${b.id}`, { do: 'ok', seen: ph.file_key }); assert.equal((await a.req(`/photo/${b.id}`)).text, '(画像400)');
  assert.match((await admin('/admin')).text, /はじめ/); await a.req(`/talk/${id}/met`, {}); assert.equal((await b.req(`/talk/${id}/new?after=99&state=00`)).status, 205);
  await db.prepare('UPDATE matches SET created_at=created_at-604800000, expires_at=expires_at-604800000').run(); assert.equal((await a.req(`/talk/${id}`)).status, 404); assert.doesNotMatch((await a.req('/search')).text, /けんた/);
  const w = await mf.getWorker(); assert.equal((await w.scheduled({ cron: '*/5 * * * *' })).outcome, 'ok'); assert.equal((await db.prepare('SELECT end_reason FROM matches').first()).end_reason, 'expired');
  await a.req(`/report/${id}`, { category: 'そのほか', talk: '1' }); assert.ok(mails.some((m) => m.to[0] === 'owner@example.test' && /通報/.test(m.text)));
  await db.prepare('UPDATE matches SET ended_at=ended_at-2592000000').run(); await w.scheduled({ cron: '*/5 * * * *' }); assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM messages').first()).n, 0); assert.equal((await db.prepare('SELECT SUM(n) AS n FROM stats').first()).n, 3);
  await b.req('/me/leave', {}); assert.equal((await (await mf.getKVNamespace('FILES')).list()).keys.length, 0); assert.equal((await b.req('/home')).to, '/login');
});
test('C2 ログインの印は、画面の中の仕組みから読めず、ほかのサイトに送られない', async () => { const p = new Browser('c@example.test', '192.0.2.9'); await p.login(); assert.match(p.set, /^__Host-s=[\w-]{40,}; Max-Age=1209600; Path=\/; HttpOnly; Secure; SameSite=Lax$/); });
test('C3 ほかのサイトからの操作と、大きすぎる送信を断る', async () => {
  const p = new Browser('d@example.test', '192.0.2.8'); await p.login();
  for (const Origin of ['https://evil.example', 'null']) assert.equal((await p.req('/me/leave', {}, { Origin })).status, 403); assert.equal((await p.req('/home')).to, '/start/basic');
  const raw = async (site) => (await mf.dispatchFetch(HOST + '/login', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': '7', ...(site ? { 'Sec-Fetch-Site': site } : {}) }, body: 'email=x' })).status; // Origin を付けないブラウザー
  assert.deepEqual([await raw('same-origin'), await raw('same-site'), await raw('cross-site'), await raw()], [400, 403, 403, 403]);
  assert.equal((await p.req('/start/age', { image: new File([new Uint8Array(1_100_000)], 'a.jpg') })).status, 413);
});
test('C7 断る画面も、アプリの見た目と守りの設定がそろい、次にすることを1つ示す', async () => {
  const p = new Browser('g@example.test', '192.0.2.6'), big = { image: new File([new Uint8Array(1_100_000)], 'a.jpg') }, put = async () => { const r = await mf.dispatchFetch(HOST + '/me', { method: 'PUT', body: 'x' }); return { status: r.status, headers: r.headers, text: await r.text() }; };
  for (const [r, status, title, to] of [[await p.req('/login', {}, { Origin: 'https://evil.example' }), 403, 'ほかのサイトからは操作できません', '/'], [await put(), 405, 'この操作はできません', '/'], [await p.req('/me/photo', big, { Referer: HOST + '/me/photo' }), 413, '送る内容が大きすぎます', '/me/photo'], [await p.req('/me/photo', big, { Referer: 'https://evil.example//x' }), 413, '送る内容が大きすぎます', '/']]) {
    assert.equal(r.status, status); assert.ok(r.text.includes(`<h1>${title}</h1>`) && r.text.includes('/app.css')); assert.deepEqual([...r.text.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]), [to]); assert.match(r.headers.get('content-security-policy'), /default-src 'none'/); assert.equal(r.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await put()).headers.get('allow'), 'GET, HEAD, POST');
});
test('C8 同じ送信が同時に何回届いても、メッセージは1通だけ残る', async () => {
  const a = await person('みお', '女性', 'h@example.test'), b = await person('そうた', '男性', 'i@example.test'); await a.req(`/u/${b.id}/like`, { from: '/search' }); const url = (await b.req(`/u/${a.id}/like`, { from: '/likes' })).to.replace('/new-match', '');
  const no = (await a.req(url)).text.match(/name="no" value="([^"]+)"/)[1], rs = await Promise.all(Array.from({ length: 5 }, () => a.req(url, { body: '土曜はどうですか', no }, { Accept: 'application/json' }))); for (const r of rs) assert.deepEqual(JSON.parse(r.text), { to: url });
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM messages WHERE match_id=?').bind(url.split('/')[2]).first()).n, 1);
});
test('C9 本文を使わずに断っても、同じ接続で次の送信ができる', async () => {
  const at = new URL(await mf.ready), origin = `http://localhost:${at.port}`, agent = new Agent({ keepAlive: true, maxSockets: 1 }), sockets = new Set(), big = Buffer.alloc(1_100_000);
  const post = (path, body, Origin = origin) => new Promise((ok, ng) => { const q = request({ host: at.hostname, port: at.port, path, method: 'POST', agent, headers: { Host: `localhost:${at.port}`, Origin, 'Content-Type': 'application/octet-stream', 'Content-Length': body.length } }, (r) => { sockets.add(q.socket); r.resume().on('end', () => ok(r.statusCode)).on('error', ng); }); q.on('error', ng).end(body); });
  try { for (let i = 0; i < 5; i++) assert.deepEqual([await post('/me/photo', big), await post('/me', big, 'https://evil.example'), await post('/me/photo', big.subarray(0, 510_000))], [413, 403, 303]); assert.equal(sockets.size, 1); } finally { agent.destroy(); } // 最後の1つは、ログインが切れた人の写真
});
test('C11 運営が足した言葉は、次の送信から止まり、消すとまた送れる', async () => {
  const a = await person('ゆい', '女性', 'j@example.test'), b = await person('たくみ', '男性', 'k@example.test'); await a.req(`/u/${b.id}/like`, { from: '/search' }); const url = (await b.req(`/u/${a.id}/like`, { from: '/likes' })).to.replace('/new-match', ''), say = async () => (await a.req(url, { body: '青い 風船を見ました' })).status, word = (act) => admin('/admin/words', { word: '青い風船', kind: '投資や副業の紹介、営業', do: act });
  assert.equal(await say(), 303); assert.equal((await word('add')).to, '/admin/words?ok=add'); assert.equal(await say(), 400); assert.equal((await word('add')).status, 400); assert.match((await admin('/admin/words')).text, /足した言葉 1個/); assert.equal((await word('remove')).to, '/admin/words?ok=remove'); assert.equal(await say(), 303);
});
test('C4 運営の画面は、正しい署名がなければ開かない', async () => {
  const t = async (o, k, h) => (await new Browser('').req('/admin', undefined, { 'Cf-Access-Jwt-Assertion': await jwt(o, k, h) })).status; assert.equal(await t(), 200); assert.equal((await new Browser('').req('/admin')).status, 404);
  assert.equal(await t({ aud: ['other'] }), 404); assert.equal(await t({ exp: Date.now() / 1000 - 1 }), 404); assert.equal(await t({ iss: 'https://evil.cloudflareaccess.com' }), 404); assert.equal(await t({}, other), 404); assert.equal(await t({}, pair, { alg: 'none' }), 404); assert.equal(await t({}, pair, { kid: 'zz' }), 404);
});
test('C5 人の操作と確かめられなければ、確認コードを送らない', async () => { const n = mails.length, p = new Browser('e@example.test', '192.0.2.7'); assert.match((await p.req('/login')).headers.get('content-security-policy'), /frame-src https:\/\/challenges/); turnstile = false; assert.equal((await p.req('/login', { email: p.email, 'cf-turnstile-response': 't' })).status, 400); turnstile = true; assert.equal((await p.req('/login', { email: p.email })).status, 400); assert.equal(mails.length, n); });
test('C6 暗号化されていない接続は、https に送る', async () => { const r = await mf.dispatchFetch('http://app.test/login?x=1', { redirect: 'manual' }); assert.equal(r.status, 308); assert.equal(r.headers.get('location'), 'https://app.test/login?x=1'); });
test('C10 確認用のアドレスは、定期処理が終わると200になる。だれでも開けて、中身はない', async () => {
  const up = async (method) => { const r = await mf.dispatchFetch(HOST + '/up', { method }); return [r.status, await r.text(), r.headers.get('set-cookie')]; }, w = await mf.getWorker(); await db.prepare('DELETE FROM cron_beat').run(); assert.deepEqual(await up('GET'), [503, '', null]);
  assert.equal((await w.scheduled({ cron: '*/5 * * * *' })).outcome, 'ok'); assert.deepEqual(await up('GET'), [200, '', null]); assert.deepEqual(await up('HEAD'), [200, '', null]);
});
test('C12 首都圏の外で待っている人を止めると、待つ記録も消え、登録し直せない', async () => {
  const a = await person('ゆい', '女性', 'w@example.test'), b = await person('だいち', '男性', 'x@example.test'), waits = async () => (await db.prepare('SELECT COUNT(*) AS n FROM waitlist').first()).n; await a.req(`/u/${b.id}/report`, { category: '18歳未満と思われる' }); await b.req('/me/leave', {});
  b.ip = '192.0.2.21'; assert.equal((await b.login()).to, '/home'); assert.match((await b.req('/start/outside', { area: '関西' })).text, /受け付けました/); assert.equal(await waits(), 1); assert.equal((await b.req('/home')).to, '/login');
  await admin(`/admin/reports/${(await db.prepare('SELECT id FROM reports WHERE target_name=?').bind('だいち').first()).id}`, { do: 'minor' }); assert.equal(await waits(), 0); b.ip = '192.0.2.22'; assert.equal((await b.login()).status, 400);
});
test('C13 会員をメールアドレスで探し、通報がなくても止められる。画面とアドレスの欄に、入れたアドレスは出ない', async () => {
  const p = await person('さとる', '男性', 'y@example.test'), r = await admin('/admin/find', { email: ' Y@example.test' }); assert.equal(r.status, 200); assert.equal(r.to, null); assert.match(r.text, /さとるさん/); assert.ok(r.text.includes(`/admin/find/${p.id}`)); assert.match((await admin('/admin/find', { name: 'さと' })).text, /さとるさん/);
  for (const x of [r, await admin(`/admin/find/${p.id}`)]) assert.doesNotMatch(x.text, /example\.test/i); const n = mails.length; assert.equal((await admin(`/admin/find/${p.id}`, { do: 'stop', why: '勧誘や営業をしたため' })).to, '/admin/find?ok=1'); assert.equal(mails.length, n + 1); assert.match(mails.at(-1).text, /勧誘や営業をしたため/);
  assert.match((await admin('/admin/members')).text, /「勧誘や営業をしたため」\(会員を探して停止\)/); p.ip = '192.0.2.31'; assert.equal((await p.login()).status, 400);
});
test('C14 新しい登録を止めると、登録のない人には確認コードを送らず、返事は会員と同じになる。頼まれた情報は、運営の入口からだけ取り出して消せる', async () => {
  const a = new Browser('m@example.test', '192.0.2.31'), half = new Browser('n@example.test', '192.0.2.32'), no = new Browser('o@example.test', '192.0.2.33'); await a.login(); await a.req('/start/outside', { area: '関西' }); await half.login(); const turn = (x) => admin('/admin/signup', { do: x });
  assert.equal((await new Browser('').req('/admin/signup', { do: 'stop' })).status, 404); await turn('stop'); const n = mails.length, ask = async (p) => { const r = await p.req('/login', { email: p.email, 'cf-turnstile-response': 't' }); return [r.status, r.text.replaceAll(p.email, 'E').replace(/name="ticket" value="[^"]+"/, '')]; }; await db.prepare('DELETE FROM rate_limits').run();
  assert.deepEqual(await ask(no), await ask(half)); for (let i = 0; i < 100 && mails.length === n; i++) await new Promise((r) => setTimeout(r, 20)); assert.deepEqual(mails.slice(n).map((m) => m.to[0]), [half.email]); // 会員あてのメールは、返事のあとに送られる
  const ticket = (await admin('/admin/requests', { email: a.email })).text.match(/name="ticket" value="([^"]+)"/)[1]; assert.equal((await new Browser('').req('/admin/requests/file', { ticket })).status, 404);
  const file = await admin('/admin/requests/file', { ticket }); assert.match(file.headers.get('content-disposition'), /^attachment/); assert.equal(file.headers.get('cache-control'), 'no-store'); assert.ok(file.text.includes(a.email) && file.text.includes('関西')); const kept = (await admin('/admin/requests', { email: half.email })).text; assert.match(kept, /使っている登録があります/);
  assert.equal((await admin('/admin/requests/delete', { ticket, do: 'delete', sure: '1', email: a.email })).to, '/admin/requests?ok=1'); assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE area='関西'").first()).n, 0); await turn('start'); await db.prepare('DELETE FROM rate_limits').run(); assert.equal((await no.login()).to, '/home');
});
