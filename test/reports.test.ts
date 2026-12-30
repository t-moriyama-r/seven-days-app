import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS, REPORT, URGENT } from '../src/core/config.ts';
import { STOP_REASONS } from '../src/core/stop.ts';
import { kit } from './kit.ts';

type Kit = Awaited<ReturnType<typeof kit>>;
const OTHER = 'そのほか', ids = (html: string) => [...html.matchAll(/href="\/admin\/reports\/([\w-]{22})"/g)].map((m) => m[1]!);
/** 女性が男性を通報する。返す値は、その通報の番号 */
async function reported(k: Kit, a: InstanceType<Kit['Person']>, b: { id: string }, category = OTHER, more = {}) { assert.equal((await a.req(`/u/${b.id}/report`, { category, ...more })).status, 200); return k.q('SELECT id FROM reports ORDER BY rowid DESC LIMIT 1')[0].id as string; }
/** 通報をまとめて入れる */
const pile = (k: Kit, name: string, n: number, category: string, at: number) => { for (let i = 0; i < n; i++) k.q('INSERT INTO reports (id,target_key,target_name,category,created_at) VALUES (?,?,?,?,?)', `${name}${String(i).padStart(3, '0')}`.padEnd(22, '-'), name, name, category, at + i); };

test('P1 18歳未満と、危険な目にあったという通報が上に出る。同じ重さの中では、待っている時間の長い順。処理済みは別の画面に、処理したのが新しい順で出る', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性', 'けんた'), got: Record<string, string> = {}; assert.ok(URGENT.every((x) => REPORT.includes(x)));
  for (const c of [OTHER, REPORT[1], REPORT[5], REPORT[0], REPORT[2], REPORT[1]]) { const id = await reported(k, a, b, c); got[got[c] ? c + '2' : c] = id; k.tick(k.HOUR); }
  const order = [REPORT[1], REPORT[0], REPORT[1] + '2', OTHER, REPORT[5], REPORT[2]].map((c) => got[c]!), page = await k.adm('/admin/reports'); assert.deepEqual(ids(page.text), order); assert.equal(page.text.match(/急ぎ /g)!.length, 3);
  for (const id of [order[0]!, order[4]!, order[3]!]) { await k.adm(`/admin/reports/${id}`, { do: 'none' }); k.tick(1000); } // 届いたのが2番目、3番目、1番目のものの順に処理する。届いた順とも、その逆とも違う
  assert.deepEqual(ids((await k.adm('/admin/reports')).text), [order[1], order[2], order[5]]); const done = await k.adm('/admin/reports/done'); assert.deepEqual(ids(done.text), [order[3], order[4], order[0]]); assert.match(done.text, /問題なし/);
});
test('P2 未対応が50件をこえても、急ぐ通報は1画面目の先頭に出る。残りは次の画面で見られる', async () => {
  const k = await kit(), t = k.clock.t; assert.match((await k.adm('/admin/reports')).text, /未対応の通報はありません/); pile(k, 'old', 60, OTHER, t - 9 * k.DAY); pile(k, 'hot', 1, REPORT[0], t - 1);
  const see = async (p = '') => (await k.adm('/admin/reports' + p)).text, one = ids(await see()), two = ids(await see('?p=2')); assert.deepEqual([one.length, one[0]!.slice(0, 6), one[1]!.slice(0, 6), two.length, two.at(-1)!.slice(0, 6)], [50, 'hot000', 'old000', 11, 'old059']);
  assert.match(await see(), /次の50件/); assert.match(await see('?p=2'), /前の50件/); assert.doesNotMatch(await see('?p=2'), /次の50件/); assert.equal((await k.adm('/admin/reports?p=3')).to, '/admin/reports');
  pile(k, 'more', 60, REPORT[1], t); const all = [...ids(await see()), ...ids(await see('?p=2'))]; assert.ok(all.slice(0, 61).every((x) => /^(hot|more)/.test(x))); assert.match(all[61]!, /^old000/); // 急ぐものだけで1画面をこえても、ほかは間に入らない
});
test('P3 同じ人への通報の件数と、受付からの時間が出る。退会して登録し直しても続けて数え、ほかの人への通報は数えない', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性', 'けんた'), c = await k.person('男性', 'しょう'), first = await reported(k, a, b), list = async () => (await k.adm('/admin/reports')).text, open = async (id: string) => (await k.adm(`/admin/reports/${id}`)).text;
  assert.match(await list(), /受付から1分未満/); k.tick(59_999); assert.match(await list(), /受付から1分未満/); k.tick(1); assert.match(await list(), /受付から1分/); assert.doesNotMatch(await list(), /この人への通報/); assert.match(await open(first), /これだけです/);
  k.tick(27 * k.HOUR); assert.match(await list(), /受付から1日と3時間/); await k.adm(`/admin/reports/${first}`, { do: 'none' }); await reported(k, a, c); await b.req('/me/leave', {}); const again = await k.person('男性', 'べつの名前', b.email); assert.notEqual(again.id, b.id);
  const second = await reported(k, a, again); assert.match(await list(), /べつの名前さんについて.*?この人への通報は2件\(未対応1件\)/); assert.equal((await list()).match(/この人への通報/g)!.length, 1); assert.match(await open(second), /これを入れて2件です。うち1件は、まだ対応していません/);
  await k.adm(`/admin/reports/${second}`, { do: 'done' }); assert.match(await open(first), /これを入れて2件です。すべて対応しています/); assert.doesNotMatch(await open(first), /受付から/);
});
test('P4 運営だけのメモは、暗号化して持ち、会員の画面、メール、操作の記録に出ない。通報が消えるときに一緒に消える', async () => {
  const k = await kit(), { a, b, id: match } = await k.couple(), MEMO = '電話で確かめた\n次は金曜'; await a.req(`/report/${match}`, { category: OTHER, detail: 'こわい' }); const id = k.q('SELECT id FROM reports')[0].id, path = `/admin/reports/${id}`;
  assert.equal((await k.adm(path + '/note', { note: ` ${MEMO.replace('\n', '\r\n')} `, seen: '' })).to, path + '?ok=1'); const r = k.q('SELECT * FROM reports')[0]; assert.equal(await k.deps.keys.open('report_note:' + id, r.note_enc), MEMO); assert.match((await k.adm(path)).text, /電話で確かめた/); assert.match((await k.adm('/admin/reports')).text, /メモあり/);
  await k.adm(path, { do: 'stop', why: STOP_REASONS[0] }); assert.match((await k.adm(path)).text, /電話で確かめた/); await k.cron(); await a.login();
  for (const p of ['/talk', '/ended', '/me', `/report/${match}`]) assert.doesNotMatch((await a.req(p)).text, /電話で確かめた/, p); for (const p of ['/admin/log', '/admin/members', `/admin/members/${b.id}`]) assert.doesNotMatch((await k.adm(p)).text, /電話で確かめた/, p); assert.match((await k.adm('/admin/log')).text, /通報のメモを書いた/);
  const raw = k.q("SELECT name FROM sqlite_schema WHERE type='table'").map((t) => JSON.stringify(k.q(`SELECT * FROM ${t.name}`))).join(); assert.doesNotMatch(raw, /電話で確かめた/); assert.doesNotMatch(JSON.stringify(k.mails), /電話で確かめた/);
  k.clock.t = k.q('SELECT closed_at FROM reports')[0].closed_at + LIMITS.reportDays * k.DAY - 1; await k.cron(); assert.ok(k.q('SELECT note_enc FROM reports')[0].note_enc); k.tick(1); await k.cron(); assert.equal(k.q('SELECT * FROM reports').length, 0); assert.equal((await k.adm(path + '/note', { note: 'おそい' })).status, 404); assert.equal(k.q("SELECT * FROM audit_log WHERE action='report_note'").length, 1);
});
test('P5 メモは、ほかの人が先に書きかえていたら上書きせず、両方を見せる。空にすると消える。運営でなければ書けない', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性'), path = `/admin/reports/${await reported(k, a, b)}`, seen = async () => (await k.adm(path)).text.match(/name="seen" value="(\d*)"/)![1]!, note = () => k.q('SELECT note_enc FROM reports')[0].note_enc as string | null, old = await seen();
  assert.equal((await a.req(path + '/note', { note: '会員が書いた', seen: old })).status, 404); assert.equal(note(), null); await k.adm(path + '/note', { note: '1人目', seen: old }); const kept = note(); k.tick(1000);
  const r = await k.adm(path + '/note', { note: '2人目', seen: old }); assert.equal(r.status, 200); assert.match(r.text, /先にメモを書きかえました/); assert.match(r.text, /<p class="box">1人目<\/p>/); assert.match(r.text, /<textarea[^>]*>2人目<\/textarea>/); assert.equal(note(), kept);
  assert.equal((await k.adm(path + '/note', { note: '1人目と2人目', seen: r.text.match(/name="seen" value="(\d+)"/)![1]! })).to, path + '?ok=1'); k.tick(1000); await k.adm(path + '/note', { note: ' ', seen: await seen() }); assert.equal(note(), null); assert.doesNotMatch((await k.adm('/admin/reports')).text, /メモあり/);
});
test('P6 同じ人への通報に、通報した人の数が出る。登録し直した人は1人と数え、だれか分からなくなったら「以上」と出す。消えた通報が件数に入らないことも書く', async () => {
  const k = await kit(), a = await k.person('女性', 'あや'), c = await k.person('女性', 'まゆ'), b = await k.person('男性', 'けんた'), list = async () => (await k.adm('/admin/reports')).text, first = await reported(k, a, b), open = async () => (await k.adm(`/admin/reports/${first}`)).text;
  assert.doesNotMatch(await list(), /通報した人は/); assert.match(await open(), /これだけです。処理してから90日たった通報は消えるので、件数に入りません。/); assert.match(await list(), /処理してから90日たった通報は消える/);
  await reported(k, a, b); const both = async (n: number, who: string) => { assert.ok((await list()).includes(`この人への通報は${n}件(未対応${n}件)、通報した人は${who}</small>`), `${n} ${who}`); assert.ok((await open()).includes(`これを入れて${n}件です。うち${n}件は、まだ対応していません。通報した人は${who}です。`), `${n} ${who}`); };
  await both(2, '1人'); await reported(k, c, b); await both(3, '2人'); await a.req('/me/leave', {}); const again = await k.person('女性', 'べつの名前', a.email); assert.notEqual(again.id, a.id); await reported(k, again, b); await both(4, '2人');
  await again.req('/me/leave', {}); k.tick(31 * k.DAY); await k.cron(); await both(4, '1人以上'); for (const t of [await list(), await open()]) assert.doesNotMatch(t, /あや|まゆ|べつの名前/); // だれが通報したかは出さない
  k.q('UPDATE reports SET reporter_id=NULL'); await both(4, '1人以上');
});
test('P7 急ぐ通報の知らせは、題だけで急ぎと分かる。続けて届いても、ほかの知らせの直後でも、1件ごとにすぐ届く。中身と名前は書かない', async () => {
  const k = await kit(), a = await k.person('女性', 'あや'), b = await k.person('男性', 'けんた'), own = () => k.mails.filter((m) => m.to === 'owner@example.test'), HOT = '【急ぎ】運営へのお知らせ'; k.mails.length = 0;
  for (const c of [OTHER, URGENT[0], URGENT[1], REPORT[5], URGENT[0]]) { const n = own().length; await reported(k, a, b, c, { detail: '秘密の話' }); assert.equal(own().length, n + 1, c); } assert.deepEqual(own().map((m) => m.subject), ['運営へのお知らせ', HOT, HOT, '運営へのお知らせ', HOT]);
  for (const m of own()) { const t = `${m.subject}\n${m.text}`; assert.doesNotMatch(t, /あや|けんた|秘密|18歳|危険|example/); for (const c of REPORT) assert.ok(!t.includes(c)); }
  // 送れなくても、控えの題は変わらない。控えにも、そのままの文は残らない
  const send = k.deps.mailer.send, n = own().length; k.deps.mailer.send = async () => { throw new Error('止まっています'); }; await reported(k, a, b, URGENT[1]); assert.doesNotMatch(JSON.stringify(k.q('SELECT * FROM mail_queue')), /急/); k.deps.mailer.send = send; k.tick(5 * 60_000); await k.cron(); assert.deepEqual(own().slice(n).map((m) => m.subject), [HOT]);
});
test('P8 確かめていないものの知らせは、急ぐ通報が残っていれば急ぎの題になり、ほかの知らせを出したばかりでも待たせない。どちらも半日に1回だけ', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性'), rest = () => k.mails.filter((m) => /残っています/.test(m.text)).map((m) => [m.subject, m.text.match(/通報.*件/)![0]]); await reported(k, a, b); k.tick(k.HOUR); const hot = await reported(k, a, b, URGENT[0]);
  k.tick(5 * k.HOUR); await k.cron(); assert.deepEqual(rest(), [['運営へのお知らせ', '通報1件']]); k.tick(k.HOUR); await k.cron(); await k.cron(); assert.deepEqual(rest().slice(1), [['【急ぎ】運営へのお知らせ', '通報2件(急ぎ1件']]);
  k.tick(11 * k.HOUR); await k.cron(); assert.equal(rest().length, 2); k.tick(2 * k.HOUR); await k.cron(); assert.equal(rest().length, 3); await k.adm(`/admin/reports/${hot}`, { do: 'none' }); k.tick(12 * k.HOUR); await k.cron(); await k.cron(); assert.deepEqual(rest().slice(3), [['運営へのお知らせ', '通報1件']]);
});
test('P9 急ぐ通報の残りを知らせたら、急ぐ通報を片付けた直後に、ふつうの残りの知らせを重ねて送らない', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性'), rest = () => k.mails.filter((m) => /残っています/.test(m.text)).map((m) => m.subject); await reported(k, a, b); const hot = await reported(k, a, b, URGENT[0]), wait = async (ms: number) => { k.tick(ms); await k.cron(); };
  await wait(6 * k.HOUR); assert.deepEqual(rest(), ['【急ぎ】運営へのお知らせ']); await k.adm(`/admin/reports/${hot}`, { do: 'none' }); await wait(5 * 60_000); await wait(11 * k.HOUR); assert.equal(rest().length, 1); await wait(k.HOUR); await k.cron(); assert.deepEqual(rest().slice(1), ['運営へのお知らせ']);
  // ふつうの知らせの半日が切れる直前に、急ぐ通報の分を送ったときも、そこから半日あける
  await reported(k, a, b, URGENT[1]); await wait(12 * k.HOUR - 60_000); assert.deepEqual(rest().slice(2), ['【急ぎ】運営へのお知らせ']); await k.adm(`/admin/reports/${k.q("SELECT id FROM reports WHERE status='open' ORDER BY created_at DESC")[0].id}`, { do: 'none' }); await wait(2 * 60_000); assert.equal(rest().length, 3); await wait(12 * k.HOUR); assert.equal(rest().length, 4);
});
