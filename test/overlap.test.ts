import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { OPEN_AREAS, REGIONS } from '../src/core/config.ts';
import { STOP_REASONS } from '../src/core/stop.ts';
import { TERMS } from '../src/core/terms.ts';
import { member } from '../src/routes/member.tsx';
import { ban, stopMinor, suspendPerson } from '../src/week/match.ts';
import { afterRead, jpeg, kit, type Kit } from './kit.ts';

type Person = InstanceType<Kit['Person']>;
const WHY = STOP_REASONS[0], first = OPEN_AREAS.length, open = (area: string) => void (OPEN_AREAS as string[]).push(...REGIONS[area]!);
afterEach(() => { (OPEN_AREAS as string[]).length = first; });
const keyOf = (k: Kit, id: string) => k.q('SELECT person_key FROM users WHERE id=?', id)[0].person_key as string;
/** at 回目の読み書きの直前に、1回だけ between を済ませる。返す関数は、その回まで進んだか */
function beforeCall(k: Kit, at: number, between: () => Promise<unknown>) {
  const db = k.deps.db; let n = 0, hit = false; const wait = async () => { if (!hit && n++ === at) { hit = true; k.deps.db = db; await between(); } };
  k.deps.db = { prepare: (q: string) => ({ bind: (...p: any[]) => { const s = db.prepare(q).bind(...p) as any; return { s, all: async () => { await wait(); return s.all(); }, run: async () => { await wait(); return s.run(); }, first: async () => { await wait(); return s.first(); } }; } }), batch: async (l: any[]) => { await wait(); return db.batch(l.map((x) => x.s ?? x)); } } as any;
  return () => { k.deps.db = db; return hit; };
}
/** 男性が通報されたあとに退会したところ */
async function reported() { const k = await kit(), x = await k.couple(), key = keyOf(k, x.b.id); await x.a.req(`/report/${x.id}`, { category: 'そのほか' }); await x.b.req('/me/leave', {}); return { ...k, ...x, k, key, path: `/admin/reports/${k.q('SELECT id FROM reports')[0].id}` }; }
const HOW = [{ do: 'stop', why: WHY }, { do: 'stop' }, { do: 'minor' }] as Record<string, string>[];

test('J1 登録し直しと、運営が止める操作が、どこで重なっても、止めた人が使えることはない', async () => {
  for (const form of HOW) {
    const { k, b, key, path } = await reported(), pairs = k.q('SELECT * FROM pairs'), hit = afterRead(k, 'SELECT 1 FROM banned', () => k.adm(path, form)), r = await b.login(); assert.ok(hit());
    assert.equal(r.status, 400); assert.match(r.text, /このメールアドレスでは利用できません。/); assert.equal(k.q("SELECT * FROM users WHERE person_key=? AND status<>'left'", key).length, 0); assert.equal(k.q('SELECT * FROM sessions WHERE user_id<>?', k.q("SELECT id FROM users WHERE status='active'")[0].id).length, 0);
    assert.notEqual(pairs[0].a_until ?? pairs[0].b_until, null); assert.deepEqual(k.q('SELECT * FROM pairs'), pairs); // 「二度と出さない」の期限を外さない
    for (let at = 0, on = true; on; at++) {
      assert.ok(at < 60); const { k, b, key, path } = await reported(), done = beforeCall(k, at, () => k.adm(path, form)); await b.login(); on = done(); if (!on) break;
      const live = k.q("SELECT * FROM users WHERE person_key=? AND status='active'", key).length, banned = k.q('SELECT * FROM banned').length; assert.deepEqual([live, banned], !form.why && form.do === 'stop' && live ? [1, 0] : [0, 1], `${JSON.stringify(form)} ${at}`); // 登録が先に済んでいれば、理由を選び直してもらう
    }
  }
  const { k, b } = await reported(); await b.login(); assert.deepEqual(k.q('SELECT a_until,b_until FROM pairs').map((r) => ({ ...r })), [{ a_until: null, b_until: null }]);
});
test('J2 首都圏の外で待っている人を止めると、断る印と同時に、待っている情報も消える。知らせも届かない', async () => {
  for (const form of HOW) for (const fail of [false, true]) {
    const { k, b, path } = await reported(); await b.login(); await b.req('/start/outside', { area: '関西' }); const other = new k.Person('other@example.test'); await other.login(); await other.req('/start/outside', { area: '関西' }); assert.equal(k.q('SELECT * FROM waitlist').length, 2);
    if (fail) { const db = k.deps.db as any, real = db.batch; let n = 0; db.batch = (l: any) => { if (n++) throw new Error('落ちた'); return real(l); }; await k.adm(path, form); db.batch = real; } else await k.adm(path, form); // fail は、断る印を書いた直後に落ちた場合
    assert.equal(k.q('SELECT * FROM banned').length, 1); assert.equal(k.q('SELECT * FROM waitlist').length, 1); open('関西'); k.mails.length = 0; await k.adm('/admin/waitlist', { area: '関西' }); await k.cron(); (OPEN_AREAS as string[]).length = first;
    assert.deepEqual(k.mails.map((m) => m.to).filter((x) => x !== 'owner@example.test'), [other.email]); assert.equal(k.q('SELECT * FROM waitlist').length, 0);
  }
});
test('J3 断る印がある人が待つ人に残っていても、開いた知らせを送らずに消す。印の期限が切れていれば送る', async () => {
  const k = await kit(), [no, old] = [new k.Person('no@example.test'), new k.Person('old@example.test')]; for (const p of [no, old]) { await p.login(); await p.req('/start/outside', { area: '関西' }); }
  for (const [p, until] of [[no, k.clock.t + k.DAY], [old, k.clock.t]] as const) k.q('INSERT INTO banned (person_key,until) VALUES (?,?)', await k.deps.keys.hash('person', p.email), until);
  open('関西'); k.mails.length = 0; await k.adm('/admin/waitlist', { area: '関西' }); await k.cron(); assert.deepEqual(k.mails.map((m) => m.to), [old.email]); assert.equal(k.q('SELECT * FROM waitlist').length, 0);
});

// ---- 会員の操作と、止める操作の重なり ----
interface Scene { me: Person; other: Person; match: string }
/** 登録の、stage の手前まで進んだ人 */
const until = (steps: number) => async (k: Kit): Promise<Scene> => { const me = new k.Person('new@example.test'); await me.login(); if (steps > 0) await me.req('/start/basic', k.basic()); if (steps > 1) await me.req('/start/profile', { nickname: 'まゆ', job: '会社員' }); return { me, other: me, match: '' }; };
const ready = async (k: Kit): Promise<Scene> => { const { a, b, id } = await k.couple(); await b.req('/me/photo', { image: jpeg() }); return { me: b, other: a, match: id }; };
/** まだマッチしていない2人。相手からは、いいねが届いている */
const met = async (k: Kit): Promise<Scene> => { const { a, b, id } = await k.couple(), c = await k.person('女性', 'ゆい'); await c.req(`/u/${b.id}/like`, {}); await a.req('/me', undefined); return { me: b, other: c, match: id }; };
/** 会員が書き込むところすべて。足したら、ここにも足す */
const WRITES: [route: string, scene: (k: Kit) => Promise<Scene>, go: (k: Kit, s: Scene) => Promise<{ status: number }>][] = [
  ['/start/basic', until(0), (k, s) => s.me.req('/start/basic', k.basic())], ['/start/outside', until(0), (_, s) => s.me.req('/start/outside', { area: '関西' })],
  ['/start/profile', until(1), (_, s) => s.me.req('/start/profile', { nickname: 'まゆ', job: '看護師' })], ['/start/age', until(2), (_, s) => s.me.req('/start/age', { doc_type: 'パスポート', image: jpeg() })],
  ['/agree', async (k) => { const s = await ready(k); k.q('UPDATE users SET agreed_terms=0'); return s; }, (_, s) => s.me.req('/agree', { terms: String(TERMS), keep: '1', check: '1' })],
  ['/me/edit', ready, (_, s) => s.me.req('/me/edit', { nickname: 'あたらしい', job: '看護師', about: '書きかえた', area: '千葉県' })], ['/me/mail', ready, (_, s) => s.me.req('/me/mail', { on: '0' })], ['/me/photo', ready, (_, s) => s.me.req('/me/photo', { image: jpeg() })],
  ['/me/leave', ready, (_, s) => s.me.req('/me/leave', {})], ['/logout', ready, (_, s) => s.me.req('/logout', {})], ['/search/again', ready, (_, s) => s.me.req('/search/again', {})],
  ['/u/:id/like', met, (_, s) => s.me.req(`/u/${s.other.id}/like`, {})], ['/u/:id/pass', met, (_, s) => s.me.req(`/u/${s.other.id}/pass`, {})], ['/u/:id/report', met, (_, s) => s.me.req(`/u/${s.other.id}/report`, { category: 'そのほか', block: '1' })],
  ['/report/:id', ready, (_, s) => s.me.req(`/report/${s.match}`, { category: 'そのほか', block: '1', talk: '1' })],
  ['/talk/:id', ready, (_, s) => s.me.req(`/talk/${s.match}`, { body: 'こんにちは' })], ['/talk/:id/met', ready, (_, s) => s.me.req(`/talk/${s.match}/met`, {})], ['/talk/:id/end', ready, (_, s) => s.me.req(`/talk/${s.match}/end`, {})],
  ['開いただけ /likes', met, (_, s) => s.me.req('/likes')],
  ['ログイン', ready, (_, s) => s.me.login()],
];
/** その人の情報の行すべて */
const rowsOf = (k: Kit, id: string, key: string) => [['users', 'id=?1'], ...['profiles', 'photos', 'age_checks', 'sessions', 'news_queue'].map((t) => [t, 'user_id=?1']), ...['likes', 'passes'].map((t) => [t, 'from_id=?1 OR to_id=?1']), ['waitlist', 'person_key=?1']].flatMap(([t, w]) => k.q(`SELECT * FROM ${t} WHERE ${w}`, t === 'waitlist' ? key : id).map((r) => `${t} ${JSON.stringify(r)}`));

test('J4 会員の操作のどの書き込みも、止めたあとに情報を書き戻さない。止める相手が、操作の相手のときも同じ', async () => {
  assert.deepEqual(new Set(WRITES.map(([r]) => r).filter((r) => r.startsWith('/'))), new Set(member.routes.filter((r) => r.method === 'POST').map((r) => r.path)));
  const log = console.error; console.error = () => {};
  try {
    for (const [route, scene, go] of WRITES) for (const who of ['me', 'other'] as const) for (const stop of [stopMinor, suspendPerson]) for (let at = 0, on = true; on; at++) {
      assert.ok(at < 60); const k = await kit(), s = await scene(k), p = s[who], id = p.id, key = keyOf(k, id), name = `${route} ${who} ${stop.name} ${at}`; let after: Set<string> | null = null;
      if (who === 'other' && s.me === s.other) break;
      const done = beforeCall(k, at, async () => { await stop(k.deps, key); after = new Set(rowsOf(k, id, key)); }), r = await go(k, s); on = done(); if (!on) break;
      assert.ok(r.status < 500 || /photo|age/.test(route), `${name} ${r.status}`); if (route === '/me/leave' && stop === suspendPerson && k.q("SELECT 1 FROM users WHERE id=? AND status='left' AND email_enc IS NULL", id).length) continue; // 止めた直後に退会が届いたら、情報がすぐに消えるだけ
      assert.deepEqual(rowsOf(k, id, key).filter((x) => !after!.has(x)), [], name);
      if (stop === stopMinor) { for (const [t, a, b] of [['pairs', 'a', 'b'], ['blocks', 'from', 'to']]) assert.equal(k.q(`SELECT * FROM ${t} WHERE (${a}_key=?1 AND ${a}_until IS NULL) OR (${b}_key=?1 AND ${b}_until IS NULL)`, key).length, 0, name + t); k.tick(2 * k.HOUR); await k.cron(); assert.equal([...k.files.m.keys()].filter((x) => who === 'me' || x.startsWith('age')).length, 0, name); }
    }
  } finally { console.error = log; }
});
test('J5 「首都圏の外で待つ」が、止める途中や、もう1つの画面での登録と重なっても、待つ記録と登録の両方は残らない', async () => {
  const start = async () => { const k = await kit(), p = new k.Person('new@example.test'); await p.login(); return { k, p, key: keyOf(k, p.id), left: () => [k.q('SELECT * FROM waitlist').length, k.q('SELECT * FROM users').length] }; }, SESSION = 'FROM sessions s', wait = { area: '関西' };
  for (const stop of [stopMinor, suspendPerson]) { const { k, p, key, left } = await start(), hit = afterRead(k, SESSION, () => ban(k.deps, key)); assert.equal((await p.req('/start/outside', wait)).to, '/home'); assert.ok(hit()); assert.deepEqual(left(), [0, 1]); await stop(k.deps, key); assert.notEqual(k.q('SELECT status FROM users')[0].status, 'active'); } // 断る印を書いてから、止めるまでの間
  const a = await start(); afterRead(a.k, SESSION, () => a.p.req('/start/basic', a.k.basic())); assert.equal((await a.p.req('/start/outside', wait)).to, '/home'); assert.deepEqual(a.left(), [0, 1]); assert.equal(a.k.q('SELECT gender FROM users')[0].gender, 'f');
  const b = await start(); afterRead(b.k, SESSION, () => b.p.req('/start/outside', wait)); await b.p.req('/start/basic', b.k.basic()); assert.deepEqual(b.left(), [1, 0]);
});
