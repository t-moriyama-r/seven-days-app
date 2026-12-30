import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '../src/core/config.ts';
import { jpeg, kit } from './kit.ts';

const MIN = 60_000, STOP = LIMITS.cronStopMinutes * MIN, ALERT = /定期の片付けが30分以上、最後まで動いていません/;
type Kit = Awaited<ReturnType<typeof kit>>;
const up = async (k: Kit) => { const r = await new k.Person('').req('/up'); assert.equal(r.text, ''); return r.status; }, top = async (k: Kit) => (await k.adm('/admin')).text;
/** その文を含むSQLを、こわれたことにする。戻り値を呼ぶと直る */
const broken = (k: Kit, part: string) => { const real = k.deps.db.prepare; (k.deps.db as any).prepare = (q: string) => { if (q.includes(part)) throw new Error('こわれた'); return real.call(k.deps.db, q); }; return () => { k.deps.db.prepare = real; }; };

test('U1 定期処理が30分動いていないと、運営の画面に出る。動けば消える', async () => {
  const k = await kit(); assert.match(await top(k), ALERT); assert.match(await top(k), /まだ一度も終わっていません/); await k.cron();
  k.tick(STOP - 1); let t = await top(k); assert.doesNotMatch(t, ALERT); assert.match(t, /定期の片付けは動いています。最後に終わったのは2月10日 12:00です/);
  k.tick(1); t = await top(k); assert.match(t, ALERT); assert.match(t, /最後に終わったのは2月10日 12:00です/); await k.cron(); assert.doesNotMatch(await top(k), ALERT); assert.equal(k.q('SELECT * FROM cron_beat').length, 1);
});
test('U2 片付けの1つでも失敗した回は、最後まで動いたことにしない', async () => {
  const k = await kit(); await k.cron(); const at = k.q('SELECT at FROM cron_beat')[0].at, fix = broken(k, "end_reason='expired'");
  for (let i = 0; i < 6; i++) { k.tick(5 * MIN); await assert.rejects(k.cron(), /settle/); } assert.equal(k.q('SELECT at FROM cron_beat')[0].at, at); assert.match(await top(k), ALERT); assert.equal(await up(k), 503); fix(); await k.cron(); assert.equal(await up(k), 200);
});
test('U3 確認用のアドレスは、動いていれば200、30分止まっているか、データベースが読めなければ503。中身はない', async () => {
  const k = await kit(); assert.equal(await up(k), 503); await k.cron(); assert.equal(await up(k), 200); k.tick(STOP - 1); assert.equal(await up(k), 200); k.tick(1); assert.equal(await up(k), 503); await k.cron(); assert.equal(await up(k), 200);
  const fix = broken(k, 'cron_beat'); assert.equal(await up(k), 503); fix(); assert.equal(await up(k), 200); k.q('DROP TABLE cron_beat'); assert.equal(await up(k), 503);
});
test('U4 確認用のアドレスは、続けて開かれても、1行を読むだけで何も書かない。会員の数や版の情報も出さない', async () => {
  const k = await kit(); await k.person('女性'); await k.cron(); const seen: string[] = [], real = k.deps.db.prepare; (k.deps.db as any).prepare = (q: string) => { seen.push(q); return real.call(k.deps.db, q); }; for (let i = 0; i < 20; i++) assert.equal(await up(k), 200);
  assert.deepEqual([...new Set(seen)], ['SELECT at FROM cron_beat']); assert.equal(seen.length, 20); const { headers } = await new k.Person('').req('/up'); assert.deepEqual([...headers.keys()].filter((h) => /server|version|powered|cookie|etag|date|modified/i.test(h)), []); assert.equal(headers.get('cache-control'), 'no-store');
});
test('U5 画像を消せない状態が続いたら、片付けの失敗として知らせ、/up も503になる。1回か2回の失敗では騒がない', async () => {
  const k = await kit(), p = await k.person('女性'), del = k.files.delete, alarm = () => k.mails.filter((m) => /一部が失敗しました\(files\)/.test(m.text)).length; let bad = 0; await p.req('/me/photo', { image: jpeg() });
  k.files.delete = async (keys) => { if (bad-- > 0) throw new Error('つながりません'); return del.call(k.files, keys); };
  bad = 3; await p.req('/me/leave', {}); k.tick(2 * k.HOUR); for (let i = 0; i < 3; i++) { await k.cron(); k.tick(5 * MIN); } assert.equal(k.files.m.size, 0); assert.equal(alarm(), 0); assert.equal(await up(k), 200); // 退会のときと、片付けの2回だけ失敗した
  // 控えから戻したときなど、とても古い控えがたくさんあっても、消せていれば騒がない
  for (let i = 0; i < 50; i++) k.q('INSERT INTO file_drafts (k,at) VALUES (?,0)', `photo/old${i}`); await k.cron(); assert.ok(k.q('SELECT * FROM file_drafts').length > 0); for (let i = 0; i < 3; i++) await k.cron(); assert.equal(k.q('SELECT * FROM file_drafts').length, 0); assert.equal(alarm(), 0);
  const q = await k.person('女性'); await q.req('/me/photo', { image: jpeg() }); bad = Infinity; await q.req('/me/leave', {}); await k.cron(); k.tick(k.HOUR + 1); await k.cron(); k.tick(5 * MIN); await k.cron(); assert.equal(await up(k), 200); // 1回目と2回目
  for (let i = 0; i < 7; i++) { k.tick(5 * MIN); await assert.rejects(k.cron(), /files/); } assert.equal(await up(k), 503); assert.equal(alarm(), 1); assert.match(await top(k), ALERT); assert.equal(k.files.m.size, 1);
  bad = 0; k.tick(5 * MIN); await k.cron(); assert.equal(await up(k), 200); assert.equal(k.files.m.size, 0); assert.equal(k.q('SELECT * FROM file_drafts').length, 0);
});
