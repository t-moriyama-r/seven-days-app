import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { d1 } from '../dev/db-shim.ts';
import { nodeEngine } from '../dev/engine-node.ts';
import closed from '../scripts/closed.ts';
import { jpeg, kit } from './kit.ts';

// docs/backup.md の手順を、手元で最初から最後まで動かす
const tmp = mkdtempSync(join(tmpdir(), 'sd-restore-')); after(() => rmSync(tmp, { recursive: true, force: true }));
const node = (...args: string[]) => { const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const tool = (...args: string[]) => node('scripts/restore.mjs', ...args);
type Kit = Awaited<ReturnType<typeof kit>>;
let n = 0; const path = (ext: string) => join(tmp, `${++n}.${ext}`), file = (text: string, ext = 'sql') => { const f = path(ext); writeFileSync(f, text); return f; };
/** いまのデータを、控えのファイルにする */
const backup = (k: Kit) => { const f = path('db'); k.q('VACUUM INTO ?', f); const r = tool('pack', f); assert.equal(r.code, 0, r.err); return file(r.out); };
/** 控えだけから、別の場所にデータベースを作る */
function place(k: Kit, sql: string) {
  const e = nodeEngine(readFileSync(sql, 'utf8')), q = (s: string, ...p: any[]) => e.db.prepare(s).all(...p) as any[], images = () => file(JSON.stringify([...k.files.m.keys()].map((name) => ({ name }))), 'json');
  const save = () => { const f = path('db'); q('VACUUM INTO ?', f); return f; };
  /** 当て直しと片付けを、当て直すものがなくなるまで繰り返す。回数と、最初に当て直した件数を返す */
  const clean = async (now: string) => {
    const first: Record<string, number> = {}; k.deps.db = d1(e);
    for (let i = 0; i < 9; i++) { const r = tool('fix', now, save(), images()); assert.equal(r.code, 0, r.err); if (!i) for (const l of r.err.trim().split('\n')) { const [name, c] = l.split(' '); first[name!] = Number(c); } if (!r.out) return { first, times: i }; e.db.exec(r.out); await k.cron(); }
    throw new Error('片付けが終わりません');
  };
  return { q, clean };
}

test('R1 控えを取り、別の場所に戻すと、件数が合う。時計を進めて片付けると、期限の過ぎた会話も、退会した人の情報も残らない', async () => {
  // 本番と同じコマンドを使う。場所ごとに、手元のデータベースが1つできる
  const site = (name: string) => { const cwd = join(tmp, name); mkdirSync(cwd); writeFileSync(join(cwd, 'wrangler.jsonc'), JSON.stringify({ name, compatibility_date: '2026-12-01', d1_databases: [{ binding: 'DB', database_name: 'seven-days-app', database_id: name }] })); return (...a: string[]) => { const r = node(resolve('node_modules/wrangler/bin/wrangler.js'), 'd1', a[0]!, 'seven-days-app', '--local', '--cwd', cwd, '-y', ...a.slice(1)); assert.equal(r.code, 0, r.out + r.err); }; };
  const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('女性', "'; --"), d = await k.person('男性', 'たろう'), kept = await k.match(c, d);
  for (const p of [c, d]) await p.req(`/talk/${kept}/met`, {}); await a.req(`/talk/${id}`, { body: '土曜は;\n「どう」ですか' }); await b.req('/me/photo', { image: jpeg() });
  const left = await k.person('女性', 'はなこ'); await left.req('/me/leave', {});

  const one = site('one'), two = site('two'), saved = path('sql'), restored = path('sql');
  one('execute', '--file', backup(k)); one('export', '--output', saved); two('execute', '--file', saved); two('export', '--output', restored);
  const same = tool('count', saved, restored); assert.equal(same.code, 0, same.out); assert.match(same.out, /同じ users 5 5\n/); assert.match(same.out, /同じ messages 1 1\n/); assert.doesNotMatch(same.out, /違う/);
  writeFileSync(restored, readFileSync(restored, 'utf8') + "DELETE FROM messages;"); assert.equal(tool('count', saved, restored).code, 1); // 足りなければ気づける

  const now = backup(k), p = place(k, saved); assert.equal(p.q('SELECT nickname FROM profiles WHERE user_id=?', c.id)[0].nickname, "'; --");
  k.tick(7 * k.DAY); await p.clean(now); const m = p.q('SELECT * FROM matches WHERE id=?', id)[0]; assert.equal(m.end_reason, 'expired'); assert.equal(m.ended_at - m.created_at, 168 * k.HOUR);
  assert.equal(p.q('SELECT ended_at FROM matches WHERE id=?', kept)[0].ended_at, null); assert.equal((await b.req(`/talk/${id}`)).to, '/login'); // ログインはやり直す
  await a.login(); assert.equal((await a.req(`/talk/${id}`)).status, 404); assert.doesNotMatch((await a.req('/search')).text, /けんた/); assert.equal(p.q("SELECT * FROM users WHERE status='left'").length, 1);
  k.tick(30 * k.DAY); await k.cron(); assert.equal(p.q('SELECT * FROM messages').length, 0); assert.equal(p.q('SELECT * FROM users WHERE id=?', left.id).length, 0); assert.equal(p.q('SELECT * FROM matches').length, 1);
});
test('R2 控えのあとに退会した人は、戻しても復活しない。残す30日は、退会した時から数える', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), gone = a.id, out = new k.Person('out@example.test'); await a.req('/me/photo', { image: jpeg() }); await out.login(); const saved = backup(k);
  k.tick(k.DAY); await a.req('/me/leave', {}); await out.req('/start/outside', { area: '関西' }); const at = k.clock.t; k.tick(2 * k.DAY); k.mails.length = 0;
  const now = backup(k), p = place(k, saved); assert.equal(p.q('SELECT status FROM users WHERE id=?', gone)[0].status, 'active'); const { first } = await p.clean(now); assert.equal(first['退会した人'], 2);
  const u = p.q('SELECT * FROM users WHERE id=?', gone)[0]; assert.deepEqual([u.status, u.left_at, u.email_hash, u.email_enc, u.gender, u.birth_year, u.area], ['left', at, null, null, null, null, null]);
  for (const t of ['profiles', 'photos', 'age_checks', 'sessions']) assert.equal(p.q(`SELECT * FROM ${t} WHERE user_id=?`, gone).length, 0); assert.equal(k.files.m.size, 0);
  assert.equal(p.q('SELECT * FROM users WHERE id=?', out.id)[0].email_enc, null); assert.equal(p.q('SELECT * FROM waitlist').length, 1); // 待つことにした人は、待つ記録だけに戻る
  const m = p.q('SELECT * FROM matches WHERE id=?', id)[0]; assert.deepEqual([m.ended_at, m.end_reason], [at, 'left']); assert.equal(k.mails.length, 0); // 退会した人に、お知らせを送らない
  await a.login(); await b.login(); assert.equal((await b.req(`/talk/${id}`)).status, 404); k.tick(28 * k.DAY); await k.cron(); assert.equal(p.q('SELECT * FROM users WHERE id=?', gone).length, 0); assert.equal(p.q('SELECT * FROM matches').length, 0);
});
test('R3 控えのあとのブロック、運営による停止、終わったマッチ、2人の「会った」、通報を失わない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('女性', 'ゆい'), d = await k.person('男性', 'たろう'), e = await k.person('女性', 'さき'), f = await k.person('男性', 'じろう'), ended = await k.match(c, d), kept = await k.match(e, f), saved = backup(k);
  await a.req(`/u/${d.id}/report`, { category: 'そのほか', block: '1' }); for (let i = 0; i < 40; i++) { if (i % 20 === 0) k.tick(61_000); await a.req(`/talk/${id}`, { body: 'こわい'.repeat(300) }); }
  await a.req(`/report/${id}`, { category: 'そのほか', talk: '1', detail: "'; DROP TABLE users; --" }); await c.req(`/talk/${ended}/end`, {}); for (const x of [e, f]) await x.req(`/talk/${kept}/met`, {});
  const rep = k.q('SELECT * FROM reports WHERE target_id=?', b.id)[0]; assert.ok(rep.evidence_enc.length > 100_000); await k.adm(`/admin/reports/${rep.id}`, { do: 'stop' });
  const late = await k.person('男性', 'あとから'); await a.req(`/u/${late.id}/report`, { category: 'そのほか' }); const now = backup(k); assert.ok(readFileSync(now, 'utf8').split('\n').every((l) => Buffer.byteLength(l) < 100_000)); // D1 の1文の上限
  const p = place(k, saved), { first } = await p.clean(now); assert.equal(p.q('SELECT status FROM users WHERE id=?', b.id)[0].status, 'suspended'); assert.match((await b.login()).text, /利用できません/);
  assert.deepEqual([first['登録を断る人'], first['ブロック'], first['通報'], first['途中で終わったマッチ'], first['2人とも「会った」を押したマッチ']], [1, 1, 3, 2, 1]);
  const { target_id: _, ...body } = p.q('SELECT * FROM reports WHERE id=?', rep.id)[0], { target_id: __, ...was } = k.q('SELECT * FROM reports WHERE id=?', rep.id)[0]; assert.deepEqual(body, was); assert.match((await k.adm(`/admin/reports/${rep.id}`)).text, /こわい/);
  assert.equal(p.q('SELECT target_id FROM reports WHERE target_name=?', 'あとから')[0].target_id, null); assert.equal(p.q('SELECT end_reason FROM matches WHERE id=?', ended)[0].end_reason, 'ended');
  await a.login(); assert.doesNotMatch((await a.req('/search')).text, /たろう|けんた/); k.tick(8 * k.DAY); await k.cron(); await e.login(); assert.equal((await e.req(`/talk/${kept}`)).status, 200);
});
test('R3 控えのあとのマッチは、残り時間が続く。あとから登録した相手とは、登録し直せばまた会える', async () => {
  const k = await kit(), a = await k.person('女性', 'あや'), b = await k.person('男性', 'けんた'), c = await k.person('男性', 'たろう'), saved = backup(k), id = await k.match(a, b), at = k.clock.t, gone = await k.match(a, c); await c.req(`/talk/${gone}/end`, {});
  const late = await k.person('男性', 'あとから'); await k.match(a, late); k.tick(k.DAY); const p = place(k, saved), { first } = await p.clean(backup(k)); assert.deepEqual([first['控えのあとのマッチ'], first['一度マッチした2人']], [2, 2]);
  assert.equal(p.q('SELECT expires_at FROM matches WHERE id=?', id)[0].expires_at, at + 7 * k.DAY); await a.login(); assert.equal((await a.req(`/talk/${id}`)).status, 200); assert.equal((await a.req(`/talk/${gone}`)).status, 404); assert.match((await a.req('/ended')).text, /たろう/); assert.doesNotMatch((await a.req('/search')).text, /けんた|たろう/);
  await late.login(); p.q("UPDATE users SET gender='m', birth_year=1996, area='東京都', age_status='approved' WHERE email_hash=?", await k.deps.keys.hash('email', late.email)); await late.req('/start/profile', { nickname: 'あとから', job: '会社員', about: '' }); assert.match((await a.req('/search')).text, /あとから/);
});
test('R4 画像のない行と、どの行からも使われない画像を片付ける', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性'), c = new k.Person('wait@example.test'); await c.login(); await c.req('/start/basic', k.basic()); await c.req('/start/profile', { nickname: 'まち', job: '会社員', about: '' });
  await a.req('/me/photo', { image: jpeg() }); await b.req('/me/photo', { image: jpeg() }); await c.req('/start/age', { doc_type: '運転免許証', image: jpeg() }); const saved = backup(k), old = k.q('SELECT file_key FROM photos WHERE user_id=?', b.id)[0].file_key;
  await a.req('/me/photo', { image: jpeg() }); await k.approve(c); assert.equal(k.files.m.size, 2); const now = backup(k), p = place(k, saved), { first } = await p.clean(now);
  assert.deepEqual([first['画像がない写真'], first['画像がない年齢確認'], first['どこからも使われない画像']], [1, 1, 1]); assert.deepEqual([...k.files.m.keys()], [old]); assert.deepEqual(p.q('SELECT file_key FROM photos').map((x) => x.file_key), [old]);
  await c.login(); assert.equal((await c.req('/home')).to, '/start/age'); assert.equal(p.q('SELECT * FROM file_drafts').length, 0);
});
test('R5 戻す間は、だれにも開かない。片付けは、頼んだときだけ動く', async () => {
  const k = await kit(), { id } = await k.couple(), env = { DB: k.deps.db, APP_SECRET: 'x'.repeat(40) } as any, cron = (e: any) => (closed.scheduled as any)({}, e), at = Date.now() - 1000; k.q('UPDATE matches SET expires_at=?', at);
  assert.equal(closed.fetch().status, 503); await cron(env); assert.equal(k.row(id).ended_at, null); await cron({ ...env, CLEAN: '1' }); assert.equal(k.row(id).ended_at, at);
});
