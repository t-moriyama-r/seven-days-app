import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { nodeEngine } from '../dev/engine-node.ts';
import { REPORT } from '../src/core/config.ts';
import { STOP_MINOR, STOP_QUIET, STOP_REASONS, stopText } from '../src/core/stop.ts';
import { jpeg, kit } from './kit.ts';

const WHY = STOP_REASONS[2], OTHER = STOP_REASONS[6], MIN = 60_000;
/** メール会社の代わり。down の間は送れず、tried に頼んだ数を残す */
async function post() {
  const k = await kit(), box = { down: false, tried: 0 }, ok = k.deps.mailer.send; k.deps.mailer.send = async (m) => { box.tried++; await new Promise((r) => setImmediate(r)); if (box.down) throw new Error('止まっています'); await ok(m); };
  return { ...k, box, to: (p: { email: string }) => k.mails.filter((m) => m.to === p.email).map((m) => m.text), once: (p: { email: string }) => new Set(k.mails.filter((m) => m.to === p.email).map((m) => m.id)).size /* メール会社は、同じ番号を1回にする */, user: (id: string) => k.q('SELECT * FROM users WHERE id=?', id)[0], queue: () => k.q('SELECT * FROM mail_queue WHERE user_id IS NOT NULL'), told: () => k.q("SELECT actor,action,target,note FROM audit_log WHERE action LIKE 'stop_%'").map((r) => ({ ...r })) };
}
type Post = Awaited<ReturnType<typeof post>>;
/** 女性が、会話を添えて男性を通報したところ */
async function reported() {
  const k = await post(), x = await k.couple(); await x.a.req(`/talk/${x.id}`, { body: '土曜は渋谷でどうですか' }); await x.b.req(`/talk/${x.id}`, { body: '秘密の約束' }); await x.a.req(`/report/${x.id}`, { category: '勧誘、営業、投資の話', detail: '困った話', talk: '1' });
  k.mails.length = 0; k.box.tried = 0; return { ...k, ...x, path: `/admin/reports/${k.q('SELECT id FROM reports')[0].id}` };
}
/** 年齢確認の書類を送ったところまで進んだ人 */
async function waiting(k: Post, birth_year = '1996') { const p = new k.Person('wait@example.test'); await p.login(); await p.req('/start/basic', k.basic({ birth_year })); await p.req('/start/profile', { nickname: 'まゆ', job: '会社員' }); await p.req('/start/age', { doc_type: '在留カード', image: jpeg() }); k.mails.length = 0; return { p, path: `/admin/age/${k.q("SELECT id FROM age_checks WHERE status='pending'")[0].id}` }; }
/** part を含む文で読んだ直後に、1回だけ between を済ませる */
function afterRead(k: Post, part: string, between: () => Promise<unknown>) {
  const db = k.deps.db as any, real = db.prepare.bind(db); let hit = false;
  db.prepare = (q: string) => { const s = real(q); return q.includes(part) ? { bind: (...p: any[]) => ({ all: async () => { const r = await s.bind(...p).all(); if (!hit) { hit = true; db.prepare = real; await between(); } return r; } }) } : s; }; return () => hit;
}

test('T1 止めると、選んだ理由が本人にだけ1通届く。通報があったこと、相手の名前、会話、日時は書かない', async () => {
  const k = await reported(); assert.match((await k.adm(k.path)).text, /本人に知らせる理由/); assert.equal((await k.adm(k.path, { do: 'stop', why: WHY })).to, '/admin/reports');
  assert.equal(k.user(k.b.id).status, 'suspended'); assert.deepEqual(k.mails.map((m) => [m.to, m.subject, m.text]), [[k.b.email, 'お知らせがあります', stopText(WHY)]]); assert.ok(stopText(WHY).includes(`理由: ${WHY}\n`)); assert.equal(k.queue().length, 0);
  assert.deepEqual(k.told(), [{ actor: 'owner', action: 'stop_told', target: k.b.id, note: WHY }]); const log = (await k.adm('/admin/log')).text; assert.match(log, /止めた理由を、本人あてのメールに書いた/); assert.ok(log.includes(`理由: ${WHY}`)); assert.doesNotMatch(log, /そのほかの操作/);
  for (let i = 0; i < 30; i++) { k.tick(k.HOUR); await k.cron(); } assert.equal(k.to(k.b).length, 1); assert.equal(k.to(k.a).length, 0);
});
test('T2 どの理由の文にも、通報の種類や、通報した人につながる言葉が入らない', () => {
  for (const why of [...STOP_REASONS, STOP_MINOR]) { const t = stopText(why); assert.doesNotMatch(t, /通報|知らせがあ|マッチ|会話|さん|相手|\d+[月日時年]|あや|けんた|土曜|渋谷|秘密|困った/, why); for (const c of REPORT) assert.ok(!t.includes(c), `${why} ${c}`); }
});
test('T3 「本人に知らせない」を選ぶと何も送らず、知らせなかったことが記録に残る。18歳未満で止めるときも選べる', async () => {
  for (const form of [{ do: 'stop', why: STOP_QUIET }, { do: 'minor', quiet: '1' }] as Record<string, string>[]) {
    const k = await reported(); await k.adm(k.path, form); assert.notEqual(k.user(k.b.id).status, 'active'); assert.equal(k.queue().length, 0); for (let i = 0; i < 25; i++) { k.tick(k.HOUR); await k.cron(); } assert.deepEqual([k.to(k.a), k.to(k.b)], [[], []]);
    assert.deepEqual(k.told(), [{ actor: 'owner', action: 'stop_quiet', target: k.b.id, note: null }]); assert.match((await k.adm('/admin/log')).text, /止めたことを、本人に知らせなかった/);
  }
});
test('T4 理由を選ばないか、選択肢にない文を送ると、止めずに選び直してもらう', async () => {
  const k = await reported(); for (const why of ['', '通報があったため']) { const r = await k.adm(k.path, { do: 'stop', why }); assert.match((await k.adm(r.to!)).text, /本人に知らせる理由を選んでください/); }
  assert.equal(k.user(k.b.id).status, 'active'); assert.equal(k.q('SELECT status FROM reports')[0].status, 'open'); assert.equal(k.box.tried, 0); assert.deepEqual(k.told(), []); assert.equal((await k.adm(k.path, { do: 'none' })).to, '/admin/reports'); assert.equal(k.box.tried, 0);
});
test('T5 2人が同時に押しても、メールも記録も1件だけ', async () => {
  const active = "WHERE person_key=? AND status='active'", left = "WHERE person_key=? AND status<>'left'", queued = 'SELECT id FROM mail_queue WHERE user_id=? '; // queued は、控えてから送るまでの間
  for (const [first, second, part, logs] of [[{ do: 'stop', why: WHY }, { do: 'stop', why: OTHER }, active, [WHY]], [{ do: 'minor' }, { do: 'minor' }, left, [STOP_MINOR]], [{ do: 'stop', why: WHY }, { do: 'minor' }, left, [WHY]], [{ do: 'minor' }, { do: 'stop', why: WHY }, active, [STOP_MINOR]], [{ do: 'minor' }, { do: 'stop', why: WHY }, queued, [WHY, STOP_MINOR]]] as [{ do: string }, { do: string }, string, string[]][]) {
    const k = await reported(), hit = afterRead(k, part, () => k.adm(k.path, first)); await k.adm(k.path, second); assert.ok(hit()); await k.cron(); assert.equal(k.box.tried, 1); assert.deepEqual(k.told().map((x) => x.note), logs); assert.deepEqual(k.to(k.b), [stopText(logs.at(-1)!)]); // 届いた理由は、最後の記録と同じ
    const j = await reported(); await Promise.all([j.adm(j.path, first), j.adm(j.path, second)]); await j.cron(); assert.equal(j.once(j.b), 1);
  }
  // 先に押した人の分が送れずに残っているとき、あとから押した人の操作で消えない
  const k = await reported(); k.box.down = true; afterRead(k, active, () => k.adm(k.path, { do: 'stop', why: WHY })); await k.adm(k.path, { do: 'stop', why: OTHER }); k.box.down = false; k.tick(5 * MIN); await k.cron(); assert.deepEqual(k.to(k.b), [stopText(WHY)]);
});
test('T6 送れなければ、止めたあとも間をあけてやり直す。止まっている人に、ほかのお知らせは送らない', async () => {
  const k = await reported(); k.box.down = true; k.tick(6 * k.DAY); await k.cron(); assert.equal(k.queue().length, 2); await k.adm(k.path, { do: 'stop', why: WHY }); assert.deepEqual(k.queue().filter((x) => x.user_id === k.b.id).map((x) => x.kind), ['stop']); assert.doesNotMatch(JSON.stringify(k.queue()), /example\.test|勧誘|止め/);
  await k.adm(k.path, { do: 'stop', why: OTHER }); k.box.down = false; k.tick(5 * MIN); await k.cron(); assert.deepEqual(k.to(k.b), [stopText(WHY)]); assert.equal(k.queue().filter((x) => x.user_id === k.b.id).length, 0);
  // 控えた直後に落ちても、次の回に届く
  const j = await reported(), real = j.deps.db.prepare.bind(j.deps.db); (j.deps.db as any).prepare = (q: string) => { if (q.startsWith('SELECT id FROM mail_queue')) throw new Error('落ちた'); return real(q); }; assert.equal((await j.adm(j.path, { do: 'stop', why: WHY })).status, 500); j.deps.db.prepare = real; assert.equal(j.user(j.b.id).status, 'suspended'); await j.cron(); assert.deepEqual(j.to(j.b), [stopText(WHY)]);
});
test('T7 送れないうちに停止を解いたら、送らない。もう一度止めたら、新しい理由だけを知らせる', async () => {
  const k = await reported(); k.box.down = true; await k.adm(k.path, { do: 'stop', why: WHY }); assert.equal((await k.adm(`/admin/members/${k.b.id}`, { why: '間違いと分かったため' })).to, '/admin/members?ok=1'); k.box.down = false; k.tick(5 * MIN); await k.cron(); assert.deepEqual(k.to(k.b), []);
  await k.a.req(`/report/${k.id}`, { category: 'そのほか' }); await k.adm(`/admin/reports/${k.q("SELECT id FROM reports WHERE status='open'")[0].id}`, { do: 'stop', why: OTHER }); k.tick(k.HOUR); await k.cron(); assert.deepEqual(k.to(k.b), [stopText(OTHER)]); assert.deepEqual(k.told().map((x) => x.note), [WHY, OTHER]);
});
test('T8 18歳未満で止めるときは、どの入口からでも、情報を消したあとで1回だけ知らせる。送れなくても、やり直さない', async () => {
  for (const [birth, form] of [['1996', { do: 'minor' }], ['2009', { do: 'ok', birth: '2009-12-01' }]] as const) for (const down of [false, true]) {
    const k = await post(), { p, path } = await waiting(k, birth); k.box.down = down; await k.adm(path, form); assert.deepEqual([k.user(p.id).status, k.user(p.id).email_enc], ['left', null]); assert.equal(k.queue().length, 0);
    k.box.down = false; k.tick(k.HOUR); await k.cron(); assert.deepEqual(k.to(p), down ? [] : [stopText(STOP_MINOR)]); assert.deepEqual(k.told(), [{ actor: 'owner', action: 'stop_told', target: p.id, note: STOP_MINOR }]);
  }
  const k = await reported(); await k.adm(k.path, { do: 'minor' }); assert.equal(k.user(k.b.id).email_enc, null); assert.deepEqual(k.to(k.b), [stopText(STOP_MINOR)]); assert.equal(k.to(k.a).length, 0);
});
test('T9 退会した相手の登録し直しを断るときは、宛先がないので、理由を聞かず、何も送らない', async () => {
  const k = await reported(); await k.b.req('/me/leave', {}); const t = (await k.adm(k.path)).text; assert.match(t, /登録し直せないようにする/); assert.doesNotMatch(t, /本人に知らせ/); assert.equal((await k.adm(k.path, { do: 'stop' })).to, '/admin/reports'); await k.cron(); assert.equal(k.box.tried, 0); assert.deepEqual(k.told(), []); assert.equal(k.q('SELECT * FROM banned').length, 1);
});
test('T10 規約の「理由をメールで知らせる」「知らせないことがある」「窓口に申し出る」と、お知らせの文がそろっている', async () => {
  const k = await kit(), t = (await new k.Person('x@example.test').req('/terms')).text, part = (n: number) => t.slice(t.indexOf(`第${n}条 `), t.indexOf(`第${n + 1}条 `)); assert.match(part(7), /利用を止めるときは理由をメールで知らせます。ただし、ほかの人の被害を防ぐために必要なときは、理由を知らせないことがあります。/); assert.match(part(7), /第13条の窓口に申し出る/);
  assert.match(t.slice(t.indexOf('第13条 ')), /問い合わせは/); assert.match(stopText(WHY), /利用規約の第13条に書いた窓口/); assert.match(STOP_QUIET, /ほかの人の被害を防ぐため/);
});
test('T11 表を直しても、前からの控えと印は残る', () => {
  const file = (n: string) => readFileSync(`migrations/${n}.sql`, 'utf8'), e = nodeEngine(['0001_init', '0002_agreed_terms', '0003_mail_queue', '0004_members', '0005_indexes'].map(file).join('\n'));
  for (const [id, kind] of [['a', 'age'], ['b', null]]) e.db.prepare('INSERT INTO mail_queue (id,kind,body_enc,next_at,created_at) VALUES (?,?,?,1,1)').run(id!, kind!, 'x'); e.db.exec(file('0006_stop_mail'));
  assert.deepEqual(e.db.prepare('SELECT id,kind FROM mail_queue ORDER BY id').all().map((r) => ({ ...r })), [{ id: 'a', kind: 'age' }, { id: 'b', kind: null }]); assert.throws(() => e.db.exec("UPDATE mail_queue SET kind='x'"), /CHECK/); assert.ok(e.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='mail_queue_next'").get());
});
/** at 回目の読み書きか送信で落ちて、そのあとは何も動かない。late なら、書き終えてから落ちる。落ちなければ false を返す */
async function dies(k: Post, at: number, late: boolean, fn: () => Promise<unknown>) {
  let n = 0, dead = false; const gate = async <T,>(go: () => Promise<T>): Promise<T> => { if (dead) throw new Error('落ちた'); if (n++ === at) { dead = true; if (late) await go(); throw new Error('落ちた'); } return go(); };
  const { db, files, mailer } = k.deps, real = new Map<object, any>(), wrap = (s: any): any => { const w = { bind: (...p: any[]) => wrap(s.bind(...p)), all: () => gate(() => s.all()), run: () => gate(() => s.run()), first: () => gate(() => s.first()) }; real.set(w, s); return w; };
  Object.assign(k.deps, { db: { prepare: (q: string) => wrap(db.prepare(q)), batch: (l: object[]) => gate(() => db.batch(l.map((w) => real.get(w)))) }, files: { put: files.put.bind(files), get: files.get.bind(files), delete: (x: string[]) => gate(() => files.delete(x)) }, mailer: { send: (m: any) => gate(() => mailer.send(m)) } });
  await fn(); Object.assign(k.deps, { db, files, mailer }); return dead;
}
test('T12 18歳未満で止める途中の、どこで落ちても、情報だけが残ることはない。もう一度押せば終わり、記録は1件、メールは多くて1通', async () => {
  for (const from of ['書類', '通報', '止めたあとの通報'] as const) for (const late of [false, true]) for (let at = 0, dead = true; dead; at++) {
    assert.ok(at < 30); const k = await reported(); let p: { id: string; email: string } = k.b, path = k.path; if (from === '書類') ({ p, path } = await waiting(k));
    if (from === '止めたあとの通報') { k.box.down = true; await k.adm(path, { do: 'stop', why: WHY }); k.box.down = false; await k.a.req(`/report/${k.id}`, { category: 'そのほか' }); path = `/admin/reports/${k.q("SELECT id FROM reports WHERE status='open'")[0].id}`; } k.mails.length = 0;
    const before = k.user(p.id), name = `${from} ${late} ${at}`; dead = await dies(k, at, late, () => k.adm(path, { do: 'minor' })); const u = k.user(p.id), kept = k.q('SELECT * FROM profiles WHERE user_id=?', p.id).length;
    if (u.status === 'left') assert.deepEqual([u.email_enc, u.email_hash, u.birth_year, !!u.minor_at, kept], [null, null, null, true, 0], name); else { assert.deepEqual([u, kept], [before, 1], name); assert.deepEqual(k.to(p), [], name); }
    await k.adm(path, { do: 'minor' }); assert.equal(k.user(p.id).status, 'left', name); assert.equal(k.q("SELECT * FROM audit_log WHERE action IN ('age_minor','report_minor')").length, 1, name); assert.ok(k.to(p).length <= 1, name); if (!dead || u.status !== 'left') assert.deepEqual(k.to(p), [stopText(STOP_MINOR)], name);
    k.tick(2 * k.HOUR); await k.cron(); assert.equal(k.files.m.size, 0, name); assert.equal(k.queue().filter((x) => x.user_id === p.id).length, 0, name); assert.match((await new k.Person(p.email).login()).text, /利用できません/);
  }
});
test('T13 「止める」のメールが送れていないうちに18歳未満で止めたら、18歳未満のお知らせを1回試す。もう届いていれば、重ねて送らない', async () => {
  for (const down of [true, false]) for (const quiet of ['', '1']) {
    const k = await reported(); k.box.down = down; await k.adm(k.path, { do: 'stop', why: WHY }); const id = k.queue().find((x) => x.user_id === k.b.id)?.id; k.box.down = false; k.mails.length = 0; await k.a.req(`/report/${k.id}`, { category: 'そのほか' }); const path = `/admin/reports/${k.q("SELECT id FROM reports WHERE status='open'")[0].id}`;
    assert.equal(/name="quiet"/.test((await k.adm(path)).text), down); await k.adm(path, { do: 'minor', quiet }); await k.cron(); const send = down && !quiet; assert.deepEqual(k.mails.filter((m) => m.to === k.b.email).map((m) => [m.id, m.text]), send ? [[id, stopText(STOP_MINOR)]] : []); // 番号が同じなので、前の分が届いていても、メール会社の側で1回になる
    assert.deepEqual(k.told().map((x) => [x.action, x.note]), [['stop_told', WHY], ...(send ? [['stop_told', STOP_MINOR]] : down ? [['stop_quiet', null]] : [])]);
  }
  // 停止を解いたあとの新しい停止は、前のお知らせとは別の番号で送る
  const k = await reported(); k.box.down = true; await k.adm(k.path, { do: 'stop', why: WHY }); const old = k.queue().find((x) => x.user_id === k.b.id).id; await k.adm(`/admin/members/${k.b.id}`, { why: '間違いと分かったため' }); k.box.down = false; await k.a.req(`/report/${k.id}`, { category: 'そのほか' });
  await k.adm(`/admin/reports/${k.q("SELECT id FROM reports WHERE status='open'")[0].id}`, { do: 'minor' }); const sent = k.mails.filter((m) => m.to === k.b.email); assert.deepEqual(sent.map((m) => m.text), [stopText(STOP_MINOR)]); assert.notEqual(sent[0]!.id, old);
});
test('T14 理由つきのメールが送れていないうちに、別の通報から「本人に知らせない」を選んだら、もう送らず、知らせなかったことを記録に残す', async () => {
  for (const down of [true, false]) {
    const k = await reported(); await k.a.req(`/report/${k.id}`, { category: 'そのほか' }); const [one, two] = k.q('SELECT id FROM reports ORDER BY rowid').map((r) => `/admin/reports/${r.id}`); k.mails.length = 0; k.box.down = down; await k.adm(one!, { do: 'stop', why: WHY }); k.box.down = false; const at = k.user(k.b.id).suspended_at; k.tick(MIN);
    await k.adm(two!, { do: 'stop', why: STOP_QUIET }); for (let i = 0; i < 25; i++) { k.tick(k.HOUR); await k.cron(); } assert.equal(k.to(k.b).length, down ? 0 : 1); assert.deepEqual(k.told().map((x) => x.action), down ? ['stop_told', 'stop_quiet'] : ['stop_told']); assert.deepEqual([k.user(k.b.id).status, k.user(k.b.id).suspended_at], ['suspended', at]);
  }
});
test('T15 退会した相手を止める瞬間に、本人が登録し直していたら、止めずに理由を選んでもらう。選ぶと1通届く', async () => {
  const k = await reported(); await k.b.req('/me/leave', {}); const old = k.b.id, first = k.deps.db.prepare.bind(k.deps.db); let done = false;
  (k.deps.db as any).prepare = (q: string) => (!done && q.includes("r.status='open'") ? { bind: (...p: any[]) => ({ first: async () => { const r = await first(q).bind(...p).first(); done = true; k.deps.db.prepare = first; await k.b.login(); return r; } }) } : first(q));
  const r = await k.adm(k.path, { do: 'stop' }); assert.ok(done); assert.notEqual(k.b.id, old); assert.match((await k.adm(r.to!)).text, /本人に知らせる理由を選んでください[\s\S]*この会員を止める/); assert.deepEqual(k.told(), []); assert.equal(k.user(k.b.id).status, 'active'); assert.equal(k.q('SELECT * FROM banned').length, 0); assert.equal(k.q('SELECT status FROM reports')[0].status, 'open');
  k.mails.length = 0; await k.adm(k.path, { do: 'stop', why: WHY }); assert.deepEqual(k.to(k.b), [stopText(WHY)]); assert.deepEqual(k.told().map((x) => [x.action, x.target]), [['stop_told', k.b.id]]); assert.equal(k.user(k.b.id).status, 'suspended');
});
