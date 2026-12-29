import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test, type TestContext } from 'node:test';
import { statements } from '../scripts/migrations.mjs';
import { startSession } from '../src/core/auth.ts';
import { DAY, HOUR } from '../src/core/config.ts';
import { randomId } from '../src/core/crypto.ts';
import { kit } from './kit.ts';
// 会員が増えても重くならないことを、読む行の数で確かめる。Cloudflareのデータベースは、この数で料金と上限が決まる。
// 本物と同じ種類のデータベースに架空の会員を入れ、画面ごとに数える。人数を変えて測るときは SCALE=4 npm test
const SCALE = Number(process.env.SCALE ?? 1), USERS = 5000 * SCALE, MATCHES = 20_000 * SCALE;
/** 読んでよい行の数。運営の「はじめ」は会員を数えるので人数に比例し、ほかは会員の数によらない */
const MAX = { search: 80, searchSeen: 1500, searchLiked: 800, likes: 50, likes100: 600, talks: 100, talksHeavy: 1200, chat: 150, poll: 15, cron: 50, admin: USERS * 1.2, adminList: 150, signup: 60, leave: 200 };
type Row = Record<string, string | number | null>;
const { convertV4MiniflareOptions, Miniflare } = createRequire(process.cwd() + '/package.json')('miniflare'), mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default {}', compatibilityDate: '2026-12-01', cf: false, d1Databases: ['DB'] }));
let k: Awaited<ReturnType<typeof kit>>, heavy: InstanceType<typeof k.Person>, popular: typeof heavy, usual: typeof heavy, chat = '', used = { read: 0, written: 0 };
/** 読んだ行と書いた行を足していく入れ物 */
function counted(db: D1Database): D1Database {
  const add = <T,>(r: D1Result<T>) => { used.read += r.meta.rows_read; used.written += r.meta.rows_written; return r; }, real = new Map<object, D1PreparedStatement>();
  const wrap = (s: D1PreparedStatement) => { const w = { bind: (...p: unknown[]) => wrap(s.bind(...p)), all: async () => add(await s.all()), run: async () => add(await s.run()), first: async () => add(await s.all()).results[0] ?? null }; real.set(w, s); return w; };
  return { prepare: (sql: string) => wrap(db.prepare(sql)), batch: async (l: object[]) => (await db.batch(l.map((w) => real.get(w)!))).map(add) } as unknown as D1Database;
}
async function within(t: TestContext, name: string, max: number, fn: () => Promise<{ status: number } | void>, status = 200) {
  used = { read: 0, written: 0 }; const r = await fn(); t.diagnostic(`${name}: 読んだ行 ${used.read}、書いた行 ${used.written}`);
  if (r) assert.equal(r.status, status, name); assert.ok(used.read <= max, `${name}: ${used.read}行を読んだ。上限は${max}行`);
}
before(async () => {
  k = await kit(); const db: D1Database = await mf.getD1Database('DB'), now = k.clock.t; await db.batch(statements().map((s) => db.prepare(s))); k.deps.db = counted(db);
  const put = async (table: string, rows: Row[]) => { const c = Object.keys(rows[0]!); for (let i = 0; i < rows.length; i += 5000) await db.prepare(`INSERT INTO ${table} (${c}) SELECT ${c.map((x) => `value->>'${x}'`)} FROM json_each(?)`).bind(JSON.stringify(rows.slice(i, i + 5000))).run(); };
  let seed = 1; const any = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  // 偶数番が女性、奇数番が男性。番号が小さいほど新しい。0番は、新しい人を460人見終わった、よく使う人。2番は、いいねが100人から届いた人気の人
  const ids = Array.from({ length: USERS }, (_, i) => 'u' + String((i * 7919) % 1_000_003).padStart(7, '0')), // 毎回同じで、並びはばらばら
    key = (i: number) => 'k' + ids[i], each = (n: number, f: (id: string, i: number) => Row) => ids.slice(0, n).map(f);
  // 規約に同意し直す決まりが入っていれば、全員を同意済みにする
  const agreed: Row = (await db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='agreed_terms'").first()) ? { agreed_terms: 1e6 } : {};
  await put('users', each(USERS, (id, i) => ({ id, person_key: key(i), email_hash: id, gender: i % 2 ? 'm' : 'f', birth_year: 1995, area: '東京都', age_status: 'approved', created_at: now - i * HOUR, seen_at: now - i * HOUR, ...agreed })));
  await put('profiles', each(USERS, (user_id) => ({ user_id, nickname: 'あ', job: 'い', about: 'う' }))); await put('photos', each(USERS, (id) => ({ user_id: id, file_key: 'photo/' + id, status: 'approved', created_at: now })));
  await put('age_checks', each(USERS, (id) => ({ id, user_id: id, doc_type: 'x', status: 'approved', submitted_at: now - 60 * DAY }))); await put('sessions', each(USERS, (id) => ({ token_hash: id, user_id: id, expires_at: now + DAY })));
  await put('rate_limits', each(USERS, (id) => ({ k: 'like:' + id, n: 1, expires_at: now + DAY }))); await put('audit_log', each(USERS, (id) => ({ actor: 'x', action: 'age_approved', target: id, at: now }))); await put('banned', each(USERS / 20, (id) => ({ person_key: 'b' + id, until: now + DAY })));
  await put('reports', each(USERS / 10, (id, i) => ({ id, target_id: id, target_key: key(i), target_name: 'あ', category: 'x', status: 'closed', created_at: now, closed_at: now }))); await put('waitlist', each(USERS / 10, (id) => ({ email_hash: id, email_enc: 'x', area: '関西', created_at: now })));
  const met = new Set<number>(), couple = (man?: number, woman = 0): [f: number, m: number] => { for (;;) { const f = man === undefined ? 4 + 2 * any(USERS / 2 - 2) : woman, m = 2 * (man ?? any(USERS / 2)) + 1; if (met.size < met.add(f * USERS + m).size) return [f, m]; } };
  const matches: Row[] = [], pairs: Row[] = [], messages: Row[] = [], likes: Row[] = [], passes: Row[] = [], blocks: Row[] = [];
  for (let n = 0; n < MATCHES; n++) { // 0番は60人とマッチ済み。20組に1組はチャットが残り、残りは7日で消える途中か、消えて30日以内
    const c = couple(n < 60 ? n : undefined), [i, j] = ids[c[0]]! < ids[c[1]]! ? c : [c[1], c[0]], id = randomId(), at = now - any(36 * DAY), end = at + 7 * DAY, kept = n % 20 === 0, over = !kept && end <= now;
    matches.push({ id, a_id: ids[i]!, b_id: ids[j]!, a_name: 'あ', b_name: 'い', created_at: at, expires_at: kept ? null : end, kept_at: kept ? at : null, warned_at: !kept && end - DAY <= now ? now : null, ended_at: over ? end : null, end_reason: over ? 'expired' : null, last_at: at, last_sender: ids[i]!, talked: 3 });
    pairs.push({ a_key: [key(i), key(j)].sort()[0]!, b_key: [key(i), key(j)].sort()[1]! });
    const body_enc = c[0] < 6 ? await k.deps.keys.seal('msg:' + id, 'こんにちは') : 'x'.repeat(60); for (let x = n ? 3 : 300; x; x--) messages.push({ match_id: id, sender_id: ids[i]!, body_enc, created_at: at });
  }
  for (let n = 0; n < USERS * 4; n++) { const [f, m] = couple(n < 300 ? 60 + n : undefined); passes.push({ from_id: ids[n % 2 && n >= 300 ? m : f]!, to_id: ids[n % 2 && n >= 300 ? f : m]! }); } // 0番は300人を見送り、
  for (let n = 0; n < USERS * 4; n++) { const [f, m] = n < 100 ? couple(360 + n) : n < 200 ? couple(n, 2) : couple(), up = n >= 100 && (n < 200 || n % 2 === 0); likes.push({ from_id: ids[up ? m : f]!, to_id: ids[up ? f : m]!, created_at: now - any(DAY) }); } // 100人にいいねを送った
  for (let n = 0; n < USERS / 5; n++) { const [f, m] = couple(); blocks.push({ from_key: key(f), to_key: key(m) }); }
  for (const [t, rows] of Object.entries({ matches, pairs, messages, likes, passes, blocks })) await put(t, rows);
  chat = String(matches[0]!.id); [heavy, popular, usual] = await Promise.all([0, 2, 4].map(async (i) => { const p = new k.Person(`p${i}@example.test`); p.s.token = await startSession(k.deps, ids[i]!); return p; })) as [typeof heavy, typeof heavy, typeof heavy];
});
after(() => mf.dispose());
test('S1 「さがす」は、会員の数によらず、少しの行だけを読む', async (t) => {
  await within(t, 'さがす', MAX.search, () => usual.req('/search')); await within(t, 'さがす(460人を見終わった人)', MAX.searchSeen, () => heavy.req('/search')); await within(t, 'さがす(いいねが100人から届いた人)', MAX.searchLiked, () => popular.req('/search'));
});
test('S2 「届いたいいね」は、自分に届いた分だけを読む', async (t) => { await within(t, 'いいね', MAX.likes, () => usual.req('/likes')); await within(t, 'いいね(100人)', MAX.likes100, () => popular.req('/likes')); });
test('S3 チャットは、自分のマッチと、開いた画面の分だけを読む', async (t) => {
  await within(t, 'チャットの一覧', MAX.talks, () => usual.req('/talk')); await within(t, 'チャットの一覧(300通の会話がある人)', MAX.talksHeavy, () => heavy.req('/talk'));
  await within(t, 'チャットの1画面', MAX.chat, () => heavy.req(`/talk/${chat}`)); await within(t, '新着の確かめ', MAX.poll, () => heavy.req(`/talk/${chat}/new?after=${Number.MAX_SAFE_INTEGER}`), 204);
});
test('S4 定期処理は、期限が来たものがなければ、ほとんど読まず、何も書かない', async (t) => { await within(t, '定期処理', MAX.cron, k.cron); assert.equal(used.written, 0); });
test('S5 運営の画面は、待っているものと、会員の人数の分だけを読む', async (t) => { await within(t, 'はじめ', MAX.admin, () => k.adm('/admin')); for (const p of ['age', 'photos', 'reports']) await within(t, p, MAX.adminList, () => k.adm('/admin/' + p)); });
test('S6 登録と退会は、本人の分だけを読む', async (t) => { await within(t, '登録', MAX.signup, () => new k.Person('new@example.test').login(), 303); await within(t, '退会', MAX.leave, () => usual.req('/me/leave', {}), 303); });
test('S7 「さがす」に出る順は、新しく届いたいいねの順、次に新しく登録した人の順', async () => {
  const q = await kit(), a = await q.person('女性'), men = []; for (const n of ['いちろう', 'じろう', 'さぶろう', 'しろう']) { q.tick(HOUR); men.push(await q.person('男性', n)); }
  await men[1]!.req(`/u/${a.id}/like`, {}); q.tick(HOUR); await men[0]!.req(`/u/${a.id}/like`, {}); const order = [];
  for (let i = 0; i < 4; i++) { const id = (await a.req('/search')).text.match(/\/u\/([^/]+)\/pass/)![1]!; order.push(men.find((m) => m.id === id)!.name); await a.req(`/u/${id}/pass`, {}); }
  assert.deepEqual(order, ['いちろう', 'じろう', 'しろう', 'さぶろう']); assert.match((await a.req('/search')).text, /これで全員/);
});
