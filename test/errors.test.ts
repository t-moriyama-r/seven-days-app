import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.tsx';
import { waitMs } from '../src/client/index.ts';
import { kit } from './kit.ts';

const JS = { Accept: 'application/json' }, noOf = (html: string) => html.match(/name="no" value="([\w-]+)"/)![1]!;
/** 断る画面の中で押せるところ。1つだけのはず */
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)/g)].map((m) => [m[1], m[2]]);
async function talk() { const k = await kit(), c = await k.couple(); return { k, ...c, url: `/talk/${c.id}`, sent: () => k.q('SELECT * FROM messages').length }; }

test('E1 同じ番号で同じ文が、続けて届いても同時に届いても、1通だけ残る。画面を開き直せば、同じ文をまた送れる', async () => {
  const { k, a, b, id, url, sent } = await talk(), f = { body: 'こんにちは', no: noOf((await a.req(url)).text) };
  for (const r of await Promise.all([a.req(url, f), a.req(url, f)])) assert.equal(r.to, url); assert.equal(sent(), 1);
  k.tick(60_000); await b.req(url, { body: 'はい', no: noOf((await b.req(url)).text) }); const before = k.row(id); k.tick(60_000); assert.deepEqual(JSON.parse((await a.req(url, f, JS)).text), { to: url }); assert.equal(sent(), 2); assert.deepEqual(k.row(id), before); // 送り直しで、最後に送った人と時刻は変わらない
  await a.req(url, { ...f, no: noOf((await a.req(url)).text) }); assert.equal(sent(), 3); assert.equal(k.stat('talked'), 1);
});
test('E2 文を直して送ったもの、相手が同じ番号で送ったもの、番号のないものは、それぞれ届く', async () => {
  const { a, b, url, sent } = await talk(), no = noOf((await a.req(url)).text);
  await a.req(url, { body: '土曜はどうですか', no }); await a.req(url, { body: '日曜はどうですか', no }); await b.req(url, { body: '土曜はどうですか', no }); assert.equal(sent(), 3);
  for (const x of ['', '短い', undefined]) await a.req(url, { body: '番号なし', ...(x === undefined ? {} : { no: x }) }); assert.equal(sent(), 6);
});
test('E3 送れなかったときは、書いた文と番号を残して理由を出す。JavaScriptがなくても、次に送ると1通だけ届く', async () => {
  const { k, a, url, sent } = await talk(), no = noOf((await a.req(url)).text), bad = await a.req(url, { body: '投資を紹介します', no }); assert.equal(bad.status, 400); assert.match(bad.text, />投資を紹介します<\/textarea>/); assert.equal(noOf(bad.text), no);
  for (let i = 0; i < 30; i++) await a.req(url, { body: `${i}` }); const n = sent(), r = await a.req(url, { body: 'まだ話したい', no }); assert.equal(r.status, 429); assert.match(r.text, /1分ほど待って、もう一度送ってください/); assert.match(r.text, />まだ話したい<\/textarea>/); assert.equal(noOf(r.text), no); assert.equal(sent(), n);
  k.tick(61_000); await a.req(url, { body: 'まだ話したい', no }); await a.req(url, { body: 'まだ話したい', no }); assert.equal(sent(), n + 1);
});
test('E4 画面の中の仕組みには、理由だけを返す。終わったマッチとログイン切れも、送れていないと伝える', async () => {
  const { k, a, id, url, sent } = await talk(), no = noOf((await a.req(url)).text), post = async (body: string) => { const r = await a.req(url, { body, no }, JS); return [r.status, JSON.parse(r.text)] as const; };
  assert.deepEqual(await post('土曜はどうですか'), [200, { to: url }]); const [s, j] = await post('投資を紹介します'); assert.equal(s, 400); assert.match(j.error, /送れません/);
  k.tick(7 * k.DAY); const [s2, j2] = await post('間に合った?'); assert.equal(s2, 404); assert.match(j2.error, /終わりました。メッセージは送られていません/); assert.equal(sent(), 1);
  assert.deepEqual(await post('土曜はどうですか'), [200, { to: url }]); assert.equal(sent(), 1); // 終わる前に届いていたものを「送られていない」と言わない
  await a.req('/logout', {}); const [s3, j3] = await post('ログイン切れ'); assert.equal(s3, 401); assert.match(j3.error, /ログイン/); assert.equal((await a.req(url, { body: 'x' })).to, '/login'); assert.ok(id);
});
test('E5 会話が消えるときに、送り直しの印も一緒に消える。印から文や番号は分からない', async () => {
  const { k, a, url, sent } = await talk(), no = noOf((await a.req(url)).text); await a.req(url, { body: 'ひみつ', no }); const once = k.q('SELECT once FROM messages')[0].once; assert.match(once, /^[\w-]{43}$/); assert.ok(!once.includes(no));
  k.tick(7 * k.DAY); await k.cron(); k.tick(30 * k.DAY); await k.cron(); assert.equal(sent(), 0);
});
test('E6 途中で失敗したときの画面は、次にすることを1つだけ示す。中身は出さない', async () => {
  const { k, a, url } = await talk(), real = k.deps.db.prepare; (k.deps.db as any).prepare = () => { throw new Error('秘密の中身'); };
  const see = async (path: string, form?: Record<string, string>, h?: Record<string, string>) => { const r = await a.req(path, form, h); assert.equal(r.status, 500); assert.match(r.text, /処理できませんでした/); assert.doesNotMatch(r.text, /秘密/); assert.equal(r.headers.get('cache-control'), 'no-store'); return links(r.text); };
  const from = (p: string) => ({ Referer: 'https://app.test' + p });
  assert.deepEqual(await see('/search?e=1'), [['/search?e=1', 'もう一度開く']]); assert.deepEqual(await see('//evil.example/x'), [['/', 'もう一度開く']]);
  assert.deepEqual(await see(url, { body: 'x' }, from(url)), [[url, '前の画面へ']]); assert.deepEqual(await see(url, { body: 'x' }), [['/', '前の画面へ']]); k.deps.db.prepare = real; assert.equal((await a.req(url)).status, 200);
  const r = await createApp(() => { throw new Error('設定がありません'); }).request('https://app.test/'); assert.equal(r.status, 500); assert.match(await r.text(), /処理できませんでした/); assert.match(r.headers.get('content-security-policy')!, /default-src 'none'/);
});
test('E7 通報の上限をこえても、選んだ理由と書いた内容が残る', async () => {
  const { k, a, id } = await talk(), f = { category: 'そのほか', detail: 'こまったこと', block: '1' }; for (let i = 0; i < 10; i++) await a.req(`/report/${id}`, { category: 'そのほか' });
  const r = await a.req(`/report/${id}`, f); assert.equal(r.status, 429); assert.match(r.text, /明日、もう一度/); assert.match(r.text, /<option value="そのほか" selected/); assert.match(r.text, />こまったこと<\/textarea>/); assert.match(r.text, /name="block" value="1" checked/); assert.doesNotMatch(r.text, /name="talk" value="1" checked/); assert.equal(k.q('SELECT * FROM reports').length, 10);
});
test('E8 送りすぎで断る前に、同じ番号の同じ文が届いていないかを見て、届いていれば届いたと伝える', async () => {
  const { k, a, url, sent } = await talk(), no = noOf((await a.req(url)).text), f = { body: '土曜はどうですか', no }; await a.req(url, f); for (let i = 0; i < 30; i++) await a.req(url, { body: `${i}` }); const n = sent();
  assert.equal((await a.req(url, { body: '別の文', no }, JS)).status, 429); assert.equal((await a.req(url, { body: '番号なし' }, JS)).status, 429);
  const r = await a.req(url, f, JS); assert.deepEqual([r.status, JSON.parse(r.text)], [200, { to: url }]); assert.equal((await a.req(url, f)).to, url); assert.equal(sent(), n); assert.ok(k.q('SELECT n FROM rate_limits WHERE k LIKE ?', 'msg:%')[0].n > 30);
});
test('E9 返事を待つ長さは、文なら30秒。画像は、上り128kbpsの半分の速さでも送り終わる長さにする', () => {
  const form = (o: Record<string, string | Blob>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; }, secs = (bytes: number) => waitMs(form({ doc_type: '運転免許証', image: new Blob([new Uint8Array(bytes)]) })) / 1000;
  assert.equal(waitMs(form({ body: 'あ'.repeat(1000), no: 'x'.repeat(22) })), 30_000); for (const n of [300_000, 510_000, 600_000]) assert.ok(secs(n) > n / 8000 + 20 && secs(n) < 120, `${n}: ${secs(n)}`);
});
test('E10 使わなかった本文は、どの断り方でも最後まで読み捨てる。大きすぎるものは、決めたところで読むのをやめる', async () => {
  const { k } = await talk(); await new k.Person('').req('/'); const MB = 1_000_000, app = (no: 413 | null) => createApp(() => k.deps, () => no); let read = 0, stopped = false;
  const post = async (no: 413 | null, size: number, headers: Record<string, string> = {}) => { read = 0; stopped = false; const body = new ReadableStream({ pull(c) { if (read >= size) return c.close(); read += MB; c.enqueue(new Uint8Array(MB)); }, cancel() { stopped = true; } }, { highWaterMark: 0 }); return (await app(no).request('https://app.test/me/photo', { method: 'POST', body, headers, duplex: 'half' } as RequestInit)).status; };
  assert.deepEqual([await post(413, 3 * MB), read, stopped], [413, 3 * MB, false]); assert.deepEqual([await post(null, MB), read], [303, MB]); // ログインが切れた人
  assert.deepEqual([await post(413, Infinity), read, stopped], [413, 11 * MB, true]); assert.deepEqual([await post(413, 11 * MB, { 'Content-Length': String(11 * MB) }), read], [413, 0]);
});
