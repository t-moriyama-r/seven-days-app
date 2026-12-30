import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { d1 } from '../dev/db-shim.ts';
import { nodeEngine } from '../dev/engine-node.ts';
import closed from '../scripts/closed.ts';
import { OPEN_AREAS } from '../src/core/config.ts';
import { KINDS } from '../src/core/moderation.ts';
import { STOP_REASONS, stopText } from '../src/core/stop.ts';
import { suspendPerson } from '../src/week/match.ts';
import { afterRead, jpeg, kit } from './kit.ts';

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
  const fix = (now: string, keys = images()) => tool('fix', now, save(), keys);
  /** 当て直しと片付けを、当て直すものがなくなるまで繰り返す。回数と、最初に当て直した件数を返す */
  const clean = async (now: string) => {
    const first: Record<string, number> = {}; k.deps.db = d1(e);
    for (let i = 0; i < 9; i++) { const r = fix(now); assert.equal(r.code, 0, r.err); if (!i) for (const l of r.err.trim().split('\n')) { const [name, c] = l.split(' '); first[name!] = Number(c); } if (!r.out) return { first, times: i }; e.db.exec(r.out); await k.cron(); }
    throw new Error('片付けが終わりません');
  };
  return { q, fix, save, clean };
}
/** 止まって、消し直す文を何も出さない */
const stops = (r: ReturnType<typeof tool>, why: RegExp) => { assert.equal(r.code, 1, r.err); assert.equal(r.out, ''); assert.match(r.err, why); };
/** これから入る列。もう入っていれば何もしない */
const column = (k: Kit, table: string, name: string, type: string) => { if (!k.q(`PRAGMA table_info(${table})`).some((c) => c.name === name)) k.q(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`); };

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

  await b.login(); const now = backup(k), p = place(k, saved); assert.equal(p.q('SELECT nickname FROM profiles WHERE user_id=?', c.id)[0].nickname, "'; --");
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
test('R2 控えの時に年齢の確認を待っていた人が、そのあと退会したり、18歳未満で消されたり、止められたりしていたら、送り直しのお知らせを送らない。止めた人の書類の種類も残さない', async () => {
  const k = await kit(), wait = async (n: number) => { const p = new k.Person(`wait${n}@example.test`); await p.login(); await p.req('/start/basic', k.basic()); await p.req('/start/profile', { nickname: `まち${n}`, job: '会社員', about: '' }); await p.req('/start/age', { doc_type: '運転免許証', image: jpeg() }); return p; };
  const left = await wait(1), minor = await wait(2), stopped = await wait(3), still = await wait(4), ids = [left.id, minor.id], saved = backup(k);
  k.tick(k.HOUR); await left.req('/me/leave', {}); k.q('UPDATE users SET birth_year=2010 WHERE id=?', minor.id); await k.approve(minor, '2010-04-01');
  await suspendPerson(k.deps, k.q('SELECT person_key FROM users WHERE id=?', stopped.id)[0].person_key); const key = k.q('SELECT file_key FROM age_checks WHERE user_id=?', stopped.id)[0].file_key; await k.deps.files.delete([key]); // 72時間がたって、画像だけが先に消えた
  k.tick(80 * k.HOUR); const now = backup(k), p = place(k, saved); k.mails.length = 0; const { first } = await p.clean(now);
  assert.deepEqual([first['退会した人'], first['運営が止めた人'], first['退会か停止になった人の年齢確認'], first['画像がない年齢確認']], [2, 1, 3, 0]);
  const to = k.mails.map((m) => m.to); for (const x of [left, minor, stopped]) assert.ok(!to.includes(x.email), x.email); assert.ok(to.includes(still.email));
  for (const id of ids) assert.equal(p.q('SELECT status FROM users WHERE id=?', id)[0].status, 'left'); assert.equal(p.q('SELECT age_status FROM users WHERE id=?', stopped.id)[0].age_status, 'none'); assert.deepEqual(p.q('SELECT status,file_key,doc_type FROM age_checks WHERE user_id=?', stopped.id).map((x) => ({ ...x })), [{ status: 'expired', file_key: null, doc_type: '' }]); assert.equal(k.files.m.size, 0);
});
test('R2 会員の行が失われていて、退会したか確かめられない人がいれば止まる。首都圏の外で待つ人と、30日たって消えた退会者は数えない', async () => {
  const k = await kit(), old = await k.person('女性', 'むかし'), a = await k.person('女性', 'あや'), b = await k.person('男性', 'けんた'), out = new k.Person('out@example.test'); await old.req('/me/leave', {}); k.tick(29 * k.DAY); await out.login();
  const saved = backup(k); k.tick(k.HOUR); await out.req('/start/outside', { area: '関西' }); k.tick(2 * k.DAY); await a.login(); await a.req('/me/leave', {}); await k.cron(); assert.equal(k.q('SELECT * FROM users WHERE id IN (?,?)', old.id, out.id).length, 0);
  const p = place(k, saved), good = backup(k); assert.equal(p.fix(good).code, 0); k.q('DELETE FROM users WHERE id IN (?,?)', a.id, b.id); stops(p.fix(backup(k)), /退会したか確かめられない人 2人/);
  const { first } = await p.clean(good); assert.equal(first['退会した人'], 2); assert.equal(p.q('SELECT status FROM users WHERE id=?', b.id)[0].status, 'active');
});
test('R2 now.sql を戻したあとに取り直したとき、2つのファイルを逆に渡したときは止まる。当て直している途中でも同じ', async () => {
  const k = await kit(), { a } = await k.couple(), out = new k.Person('out@example.test'); await out.login();
  k.q("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)"); k.q("INSERT INTO d1_migrations (name) VALUES ('0001_init.sql')"); // 本番のデータベースにある表
  const saved = backup(k); k.tick(k.HOUR); await a.req('/me/leave', {}); await out.req('/start/outside', { area: '関西' });
  const now = backup(k), p = place(k, saved), back = p.save(), keys = file('[]', 'json'), late = /now\.sql に、back\.sql より新しい記録がありません/;
  stops(tool('fix', back, back, keys), late); stops(tool('fix', back, now, keys), late); await p.clean(now);
  const again = p.save(); assert.equal(tool('fix', now, again, keys).code, 0); stops(tool('fix', again, again, keys), late); k.tick(k.HOUR); await k.cron(); stops(tool('fix', again, p.save(), keys), late); stops(tool('fix', again, now, keys), /逆/);
});
test('R2 戻したあと、だれも使わないまま定期処理だけが動いても、取り直した now.sql を新しいと見ない', async () => {
  const k = await kit(); await k.couple(); await k.cron(); const back = backup(k), keys = file('[]', 'json'); k.tick(k.HOUR); await k.cron(); const now = backup(k); assert.notEqual(readFileSync(now, 'utf8'), readFileSync(back, 'utf8'));
  stops(tool('fix', now, back, keys), /now\.sql に、back\.sql より新しい記録がありません/);
});
test('R3 控えのあとに書いた通報のメモは、書き直しも消したことも、いまのデータに合わせる', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性'); for (let i = 0; i < 3; i++) { await a.req(`/u/${b.id}/report`, { category: 'そのほか' }); k.tick(1000); }
  const [x, y, z] = k.q('SELECT id FROM reports ORDER BY created_at').map((r) => r.id), at = (id: string) => k.q('SELECT note_at FROM reports WHERE id=?', id)[0].note_at, memo = async (id: string, note: string) => { k.tick(1000); assert.match((await k.adm(`/admin/reports/${id}/note`, { note, seen: String(at(id) ?? '') })).to!, /ok=1/); };
  await memo(x, '前のメモ'); await memo(y, '消すメモ'); const saved = backup(k); await memo(x, 'あとのメモ'); await memo(y, ''); const want = k.q('SELECT * FROM reports ORDER BY id');
  const p = place(k, saved), { first } = await p.clean(backup(k)); assert.equal(first['通報'], 2); assert.deepEqual(p.q('SELECT * FROM reports ORDER BY id'), want); const text = async (id: string) => (await k.adm(`/admin/reports/${id}`)).text;
  assert.match(await text(x), /あとのメモ/); for (const id of [x, y, z]) assert.doesNotMatch(await text(id), /前のメモ|消すメモ/);
});
test('R3 控えのあとに結果が書きかわった通報は、新しい結果と時刻に合わせる', async () => {
  const k = await kit(), { a, id } = await k.couple(); for (let i = 0; i < 3; i++) await a.req(`/report/${id}`, { category: 'そのほか' }); const [x, y] = k.q('SELECT id FROM reports ORDER BY rowid').map((r) => r.id); let saved = '';
  await k.adm(`/admin/reports/${y}`, { do: 'none' }); afterRead(k, "r.status='open'", async () => { await k.adm(`/admin/reports/${x}`, { do: 'none' }); saved = backup(k); }); await k.adm(`/admin/reports/${x}`, { do: 'minor' }); k.q('UPDATE reports SET closed_at=closed_at+1 WHERE id=?', y);
  const p = place(k, saved); assert.equal(p.q('SELECT action FROM reports WHERE id=?', x)[0].action, '問題なし'); const want = k.q('SELECT * FROM reports ORDER BY id'), { first } = await p.clean(backup(k)); assert.equal(first['通報'], 2); assert.deepEqual(p.q('SELECT * FROM reports ORDER BY id'), want); assert.equal(p.q('SELECT action FROM reports WHERE id=?', x)[0].action, '18歳未満のため止めた');
});
test('R3 まだ送れていない停止のお知らせは写して、1回だけ送る。もう送れた人と、停止を解いた人には送らない', async () => {
  const k = await kit(), wait = await k.person('男性'), sent = await k.person('男性'), free = await k.person('男性'), ok = k.deps.mailer.send, saved = backup(k), stop = async (p: { id: string }, down: boolean) => { k.deps.mailer.send = down ? async () => { throw new Error('止まっています'); } : ok; await suspendPerson(k.deps, k.q('SELECT person_key FROM users WHERE id=?', p.id)[0].person_key, { by: 'owner', why: STOP_REASONS[0] }); };
  k.tick(k.HOUR); await stop(sent, false); await stop(wait, true); await stop(free, true); await k.adm(`/admin/members/${free.id}`, { why: 'まちがい' }); k.deps.mailer.send = ok; assert.equal(k.q("SELECT * FROM mail_queue WHERE kind='stop'").length, 2); const now = backup(k), no = k.q("SELECT id FROM mail_queue WHERE user_id=?", wait.id)[0].id; k.mails.length = 0; k.tick(k.HOUR);
  const p = place(k, saved), { first } = await p.clean(now); assert.equal(first['まだ送れていない停止のお知らせ'], 1); assert.deepEqual(k.mails.map((m) => [m.id, m.to, m.text]), [[no, wait.email, stopText(STOP_REASONS[0])]]); assert.equal(p.q('SELECT * FROM mail_queue').length, 0); assert.equal(p.fix(now).out, '');
});
test('R3 控えのあとに、通報がなくても探して止めた人は、止まったままで、理由も残る。終わった通報から止めた分も、18歳未満で消した分も同じ', async () => {
  const k = await kit(), found = await k.person('男性', 'さがした'), minor = await k.person('男性', 'わかい'), left = await k.person('男性', 'やめた'), { a, b, id } = await k.couple(); await a.req(`/report/${id}`, { category: 'そのほか' }); const path = `/admin/reports/${k.q('SELECT id FROM reports')[0].id}`; await k.adm(path, { do: 'none' }); const seen = k.q('SELECT closed_at FROM reports')[0].closed_at, saved = backup(k); k.tick(k.HOUR);
  await k.adm(`/admin/find/${found.id}`, { do: 'stop', why: STOP_REASONS[1], quiet: '1' }); await k.adm(`/admin/find/${minor.id}`, { do: 'minor' }); await left.req('/me/leave', {}); await k.adm(`/admin/find/${left.id}`, { do: 'ban', why: STOP_REASONS[2] }); await k.adm(path, { do: 'stop', why: STOP_REASONS[0], seen: String(seen) });
  const see = async () => (await k.adm('/admin/members')).text, want = await see(), at = k.q('SELECT suspended_at FROM users WHERE id=?', found.id)[0].suspended_at, log = k.q("SELECT * FROM audit_log WHERE action LIKE 'member_%' OR action LIKE 'report_%'"); assert.ok(want.includes(`「${STOP_REASONS[1]}」(会員を探して停止)`)); assert.match(want, /「そのほか」の通報/); k.tick(k.HOUR);
  const p = place(k, saved); assert.equal(p.q("SELECT * FROM users WHERE status<>'active'").length, 0); await p.clean(backup(k)); assert.deepEqual([found, minor, left, b].map((x) => p.q('SELECT status FROM users WHERE id=?', x.id)[0].status), ['suspended', 'left', 'left', 'suspended']); assert.equal(p.q('SELECT suspended_at FROM users WHERE id=?', found.id)[0].suspended_at, at);
  assert.equal(await see(), want); assert.deepEqual(p.q("SELECT * FROM audit_log WHERE action LIKE 'member_%' OR action LIKE 'report_%'"), log); assert.equal(p.q('SELECT action FROM reports')[0].action, '利用を止めた'); for (const x of [found, minor, left, b]) assert.match((await x.login()).text, /利用できません/);
});
test('R3 控えのあとに足した止める言葉も、消した言葉も、いまのデータに合わせる', async () => {
  const k = await kit(), word = (w: string, act = 'add') => k.adm('/admin/words', { word: w, kind: KINDS[2], do: act }), list = (q: Kit['q']) => JSON.parse(q('SELECT list FROM word_list')[0].list).map((x: string[]) => x[0]); await word('青い風船'); await word("';むらさきの傘"); const saved = backup(k);
  k.tick(1000); await word("';むらさきの傘", 'remove'); await word('"みどりの帽子"'); const want = list(k.q); assert.equal(want.length, 2); const p = place(k, saved); assert.notDeepEqual(list(p.q), want);
  const { first } = await p.clean(backup(k)); assert.equal(first['止める言葉'], 1); assert.deepEqual(list(p.q), want); assert.match((await k.adm('/admin/words')).text, /青い風船/);
});
test('R3 いまの止める言葉の一覧がこわれているときは、控えのままにする。控えの方がこわれていれば、いまの一覧で直す', async () => {
  const k = await kit(), list = (q: Kit['q']) => q('SELECT list FROM word_list')[0]?.list ?? null, put = (x: string | null) => (x === null ? k.q('DELETE FROM word_list') : k.q('INSERT OR REPLACE INTO word_list (id,list) VALUES (1,?)', x)), good = JSON.stringify([['青い風船', KINDS[2], 1]]), bad = [null, '', '[["青い', 'null', '{}', '5', '[null]', '[[""]]', JSON.stringify([['青い風船', KINDS[2], 1], ['', KINDS[2], 1]])];
  const later = (x: Kit) => { x.tick(x.HOUR); x.q("INSERT INTO audit_log (actor,action,at) VALUES ('owner','report_open',?)", x.clock.t); };
  put(good); const saved = backup(k); later(k); for (const x of bad) { put(x); const p = place(k, saved), { first } = await p.clean(backup(k)); assert.equal(first['止める言葉'], 0, String(x)); assert.equal(list(p.q), good, String(x)); }
  for (const x of [null, '', '[["青い']) { const k2 = await kit(); k2.q('DELETE FROM word_list'); if (x !== null) k2.q('INSERT INTO word_list (id,list) VALUES (1,?)', x); const old = backup(k2); later(k2); k2.q('INSERT OR REPLACE INTO word_list (id,list) VALUES (1,?)', good); const p = place(k2, old), { first } = await p.clean(backup(k2)); assert.equal(first['止める言葉'], 1, String(x)); assert.equal(list(p.q), good, String(x)); }
});
test('R3 運営の記録を当て直す。登録できて待つ必要がなくなった人は、待つ人から消す', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性'), out = new k.Person('out@example.test'); await out.login(); await out.req('/start/outside', { area: '関西' }); const saved = backup(k), had = k.q('SELECT * FROM audit_log').length; assert.equal(k.q('SELECT * FROM waitlist').length, 1);
  await out.login(); await out.req('/start/basic', k.basic()); await a.req(`/u/${b.id}/report`, { category: 'そのほか' }); await k.adm(`/admin/reports/${k.q('SELECT id FROM reports')[0].id}`, { do: 'none' }); const log = k.q('SELECT * FROM audit_log'); assert.ok(log.length > had);
  const p = place(k, saved), { first } = await p.clean(backup(k)); assert.deepEqual([first['運営の記録'], first['首都圏の外で待つ人']], [log.length - had, 1]); assert.deepEqual(p.q('SELECT * FROM audit_log'), log); assert.equal(p.q('SELECT * FROM waitlist').length, 0);
});
test('R3 控えのあとに停止を解いた人は、解いた状態に戻す。止めた記録、18歳未満の印、規約への同意も、いまのデータに合わせる', async () => {
  const k = await kit(); column(k, 'users', 'minor_at', 'INTEGER'); column(k, 'audit_log', 'note', 'TEXT'); column(k, 'users', 'agreed_terms', 'INTEGER NOT NULL DEFAULT 0');
  const [free, gone, again, odd, minor, agreed] = [await k.person('女性'), await k.person('女性'), await k.person('女性'), await k.person('女性'), await k.person('男性'), await k.person('男性')], key = (x: { id: string }) => k.q('SELECT person_key FROM users WHERE id=?', x.id)[0].person_key, keys = [free, gone, again, odd].map(key);
  k.q('UPDATE users SET agreed_terms=1'); for (const x of keys) await suspendPerson(k.deps, x); const saved = backup(k); k.tick(k.HOUR);
  // 運営の画面で停止を解いたときと同じ変更
  const lift = (x: { id: string }) => { k.q("INSERT INTO audit_log (actor,action,target,at,note) VALUES ('owner','member_restore',?,?,'まちがい')", x.id, k.clock.t); k.q('DELETE FROM banned WHERE person_key=?', key(x)); k.q("UPDATE users SET status='active', suspended_at=NULL, seen_at=? WHERE id=?", k.clock.t, x.id); };
  for (const x of [free, gone, again]) lift(x); const at = k.clock.t; k.tick(k.HOUR); await gone.login(); await gone.req('/me/leave', {}); await suspendPerson(k.deps, keys[2]); const stop = k.clock.t; k.q("UPDATE users SET status='active' WHERE id=?", odd.id); // 解いた記録がないのに使えるようになっている行は、壊れたものとして扱う
  await suspendPerson(k.deps, key(minor)); k.q('UPDATE users SET minor_at=? WHERE id=?', stop, minor.id); k.q('UPDATE users SET agreed_terms=2, agreed_at=? WHERE id=?', stop, agreed.id);
  const p = place(k, saved), { first } = await p.clean(backup(k)), row = (x: { id: string }) => p.q('SELECT * FROM users WHERE id=?', x.id)[0];
  assert.deepEqual([first['停止を解いた人'], first['運営が止めた人'], first['停止を解いた人の、登録を断る印'], first['18歳未満と分かった印'], first['規約への同意']], [1, 2, 2, 1, 1]);
  assert.deepEqual([row(free).status, row(free).suspended_at, row(free).seen_at], ['active', null, at]); assert.equal((await free.login()).to, '/home'); assert.equal(row(gone).status, 'left');
  assert.deepEqual([row(again).status, row(again).suspended_at], ['suspended', stop]); assert.equal(row(odd).status, 'suspended'); assert.deepEqual([row(minor).status, row(minor).minor_at], ['suspended', stop]); assert.deepEqual([row(agreed).agreed_terms, row(agreed).agreed_at], [2, stop]);
  assert.deepEqual(p.q('SELECT * FROM banned ORDER BY person_key'), k.q('SELECT * FROM banned ORDER BY person_key'));
});
test('R3 戻したデータに残っている、送る前のお知らせは消す。片付けの中で新しく控えたものは消さない', async () => {
  const k = await kit(), a = await k.person('女性'); k.q('CREATE TABLE IF NOT EXISTS mail_queue (id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, match_id TEXT REFERENCES matches(id) ON DELETE CASCADE, body_enc TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, created_at INTEGER NOT NULL)');
  const put = (q: Kit['q'], id: string) => q('INSERT INTO mail_queue (id,user_id,body_enc,next_at,created_at) VALUES (?,?,?,?,?)', id, a.id, 'x', k.clock.t + k.DAY, k.clock.t); put(k.q, 'old'); const saved = backup(k); await a.login();
  const now = backup(k), p = place(k, saved), { first } = await p.clean(now); assert.equal(first['送る前のお知らせ'], 1); assert.equal(p.q('SELECT * FROM mail_queue').length, 0); put(p.q, 'new'); const r = p.fix(now); assert.equal(r.code, 0, r.err); assert.equal(r.out, '');
});
test('R3 マッチと新しいメッセージのお知らせは、戻しても、止めた人に送らず、もう送ったものを送り直さない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); await b.req(`/talk/${id}`, { body: '土曜は' }); assert.equal(k.q('SELECT * FROM news_queue').length, 2); const saved = backup(k);
  k.tick(k.HOUR); await k.cron(); await b.req('/me/mail', { on: '0' }); const sent = k.clock.t, now = backup(k), p = place(k, saved); k.mails.length = 0; const { first } = await p.clean(now); assert.equal(first['メールのお知らせの設定'], 2); k.tick(k.HOUR); await k.cron(); assert.equal(k.mails.length, 0);
  assert.deepEqual(p.q('SELECT id, news, news_at FROM users ORDER BY id').map((x) => ({ ...x })), [{ id: a.id, news: 1, news_at: sent }, { id: b.id, news: 0, news_at: 0 }].sort((x, y) => (x.id < y.id ? -1 : 1)));
});
test('R3 控えのあとのブロック、運営による停止、終わったマッチ、2人の「会った」、通報を失わない', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('女性', 'ゆい'), d = await k.person('男性', 'たろう'), e = await k.person('女性', 'さき'), f = await k.person('男性', 'じろう'), ended = await k.match(c, d), kept = await k.match(e, f), saved = backup(k);
  await a.req(`/u/${d.id}/report`, { category: 'そのほか', block: '1' }); for (let i = 0; i < 40; i++) { if (i % 20 === 0) k.tick(61_000); await a.req(`/talk/${id}`, { body: 'こわい'.repeat(300) }); }
  await a.req(`/report/${id}`, { category: 'そのほか', talk: '1', detail: "'; DROP TABLE users; --" }); await c.req(`/talk/${ended}/end`, {}); for (const x of [e, f]) await x.req(`/talk/${kept}/met`, {});
  const rep = k.q('SELECT * FROM reports WHERE target_id=?', b.id)[0]; assert.ok(rep.evidence_enc.length > 100_000); await k.adm(`/admin/reports/${rep.id}`, { do: 'stop', why: STOP_REASONS[0] });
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
  await late.login(); await late.req('/start/basic', k.basic({ gender: '男性' })); p.q("UPDATE users SET age_status='approved' WHERE email_hash=?", await k.deps.keys.hash('email', late.email)); await late.req('/start/profile', { nickname: 'あとから', job: '会社員', about: '' }); assert.match((await a.req('/search')).text, /あとから/);
});
test('R4 画像のない行と、どの行からも使われない画像を片付ける', async () => {
  const k = await kit(), a = await k.person('女性'), b = await k.person('男性'), c = new k.Person('wait@example.test'); await c.login(); await c.req('/start/basic', k.basic()); await c.req('/start/profile', { nickname: 'まち', job: '会社員', about: '' });
  await a.req('/me/photo', { image: jpeg() }); await b.req('/me/photo', { image: jpeg() }); await c.req('/start/age', { doc_type: '運転免許証', image: jpeg() }); const saved = backup(k), old = k.q('SELECT file_key FROM photos WHERE user_id=?', b.id)[0].file_key;
  k.tick(k.HOUR); await a.req('/me/photo', { image: jpeg() }); await k.approve(c); assert.equal(k.files.m.size, 2); const now = backup(k), p = place(k, saved), { first } = await p.clean(now);
  assert.deepEqual([first['画像がない写真'], first['画像がない年齢確認'], first['どこからも使われない画像']], [1, 1, 1]); assert.deepEqual([...k.files.m.keys()], [old]); assert.deepEqual(p.q('SELECT file_key FROM photos').map((x) => x.file_key), [old]);
  await c.login(); assert.equal((await c.req('/home')).to, '/start/age'); assert.equal(p.q('SELECT * FROM file_drafts').length, 0);
});
test('R4 写真の行があるのに、画像の一覧が空なら止まる。写真の持ち主が退会していれば、空でよい', async () => {
  const k = await kit(), a = await k.person('女性'); await a.req('/me/photo', { image: jpeg() }); const saved = backup(k), p = place(k, saved), none = file('[]', 'json'); await a.login(); stops(p.fix(backup(k), none), /画像の一覧が空です/);
  await a.req('/me/leave', {}); const r = p.fix(backup(k), none); assert.equal(r.code, 0, r.err); assert.match(r.err, /退会した人 1\n/);
});
test('R5 戻す間は、だれにも開かない。片付けは、頼んだときだけ動く', async () => {
  const k = await kit(), { id } = await k.couple(), env = { DB: k.deps.db, APP_SECRET: 'x'.repeat(40) } as any, cron = (e: any) => (closed.scheduled as any)({}, e), at = Date.now() - 1000; k.q('UPDATE matches SET expires_at=?', at);
  assert.equal(closed.fetch().status, 503); await cron(env); assert.equal(k.row(id).ended_at, null); await cron({ ...env, CLEAN: '1' }); assert.equal(k.row(id).ended_at, at);
});
test('R3 地域が開いた知らせを送った人は、戻しても、待つ人に戻さない。途中だった人は止めておき、片付けの間に送らない', async () => {
  const k = await kit(), areas = OPEN_AREAS as string[], n = areas.length, wait = async (email: string, area: string) => { const p = new k.Person(email); await p.login(); await p.req('/start/outside', { area }); return p; };
  try {
    for (let i = 0; i < 6; i++) await wait(`w${i}@example.test`, '北海道'); await wait('move@example.test', '東北'); areas.push('北海道'); await k.adm('/admin/waitlist', { area: '北海道' }); const saved = backup(k); // 始めた直後で、まだだれにも送っていない
    k.tick(k.HOUR); await k.cron(); assert.equal(k.q('SELECT * FROM waitlist').length, 2); await wait('move@example.test', '関西'); k.mails.length = 0;
    const p = place(k, saved); assert.equal(p.q('SELECT * FROM waitlist').length, 7); const { first } = await p.clean(backup(k)); assert.equal(first['首都圏の外で待つ人'], 7); const sent = () => k.mails.map((m) => m.to).filter((x) => x !== 'owner@example.test'); assert.deepEqual(sent(), []);
    assert.deepEqual(p.q('SELECT area, next_at FROM waitlist ORDER BY area').map((w) => [w.area, w.next_at]), [['北海道', null], ['関西', null]]); await k.adm('/admin/waitlist', { area: '北海道' }); await k.cron(); assert.deepEqual(sent(), ['w5@example.test']);
  } finally { areas.length = n; }
});
test('R6 控えのあとに、頼まれて消した会員と待つ人は、戻しても復活しない。登録し直しも断り続ける', async () => {
  const k = await kit(), a = await k.person('女性', 'あや'), w = new k.Person('wait@example.test'); await a.req('/me/photo', { image: jpeg() }); await w.login(); await w.req('/start/outside', { area: '関西' }); await suspendPerson(k.deps, k.q('SELECT person_key FROM users WHERE id=?', a.id)[0].person_key); const saved = backup(k); k.tick(k.HOUR);
  for (const p of [a, w]) { const ticket = (await k.adm('/admin/requests', { email: p.email })).text.match(/name="ticket" value="([^"]+)"/)![1]!; assert.match((await k.adm('/admin/requests/delete', { ticket, do: 'delete', sure: '1', email: p.email })).to!, /ok=1/); }
  const now = backup(k), bans = k.q('SELECT * FROM banned'), p = place(k, saved); assert.ok(p.q('SELECT email_enc FROM users WHERE id=?', a.id)[0].email_enc); assert.equal(p.q('SELECT * FROM waitlist').length, 1); k.mails.length = 0;
  const { first } = await p.clean(now); assert.deepEqual([first['退会した人'], first['首都圏の外で待つ人']], [1, 1]); const u = p.q('SELECT * FROM users WHERE id=?', a.id)[0]; assert.deepEqual([u.status, u.email_hash, u.email_enc, u.gender], ['left', null, null, null]); assert.equal(p.q('SELECT * FROM profiles').length + p.q('SELECT * FROM photos').length + p.q('SELECT * FROM waitlist').length, 0);
  assert.equal(k.files.m.size, 0); assert.deepEqual(p.q('SELECT * FROM banned'), bans); assert.deepEqual(k.mails, []); assert.equal(p.q("SELECT * FROM audit_log WHERE action IN ('request_delete','request_wait_delete')").length, 2); assert.equal((await a.login()).status, 400);
});
test('R7 控えのあとに新しい登録を止めたことも、始め直したことも、いまのデータに合わせる。いまの設定がなければ、控えのままにする', async () => {
  for (const [old, now] of [['start', 'stop'], ['stop', 'start']] as const) {
    const k = await kit(), turn = (to: string) => k.adm('/admin/signup', { do: to }), set = (q: Kit['q']) => q('SELECT stopped,at FROM signup').map((r) => ({ ...r })); await turn(old); const saved = backup(k), was = set(k.q); k.tick(k.HOUR); await turn(now); const want = set(k.q), p = place(k, saved); assert.deepEqual(set(p.q), was);
    const { first } = await p.clean(backup(k)); assert.equal(first['新しい登録の停止'], 1); assert.deepEqual(set(p.q), want); k.q('DELETE FROM signup'); const back = place(k, saved); assert.equal((await back.clean(backup(k))).first['新しい登録の停止'], 0); assert.deepEqual(set(back.q), was);
  }
});
