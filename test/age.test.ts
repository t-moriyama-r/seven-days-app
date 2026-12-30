import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STOP_REASONS } from '../src/core/stop.ts';
import { jpeg, kit } from './kit.ts';

type Kit = Awaited<ReturnType<typeof kit>>;
const REASON = '画像が読み取れません', mailed = (k: Kit, to: string) => k.mails.filter((m) => m.to === to && /年齢/.test(m.text)).length;
const logs = (k: Kit) => k.q("SELECT action FROM audit_log WHERE action IN ('age_approved','age_rejected','age_minor') ORDER BY seq").map((r) => r.action), who = (k: Kit, id: string) => k.q('SELECT * FROM users WHERE id=?', id)[0];
/** 年齢確認の書類を送ったところまで進んだ人 */
async function waiting(k: Kit, form = {}) { const p = new k.Person('wait@example.test'); await p.login(); await p.req('/start/basic', k.basic(form)); await p.req('/start/profile', { nickname: 'まゆ', job: '会社員', about: '' }); await p.req('/start/age', { doc_type: '在留カード', image: jpeg() }); return { p, id: k.q("SELECT id FROM age_checks WHERE status='pending'")[0].id as string }; }
/** 承認を、画像を読むところで1回だけ止める。止まっている間に between を済ませる */
async function slowApprove(k: Kit, id: string, between: () => Promise<unknown>) {
  const get = k.files.get.bind(k.files); let go!: () => void, reached!: () => void; const wait = new Promise<void>((r) => { go = r; }), at = new Promise<void>((r) => { reached = r; });
  k.files.get = async (key) => { k.files.get = get; const b = await get(key); reached(); await wait; return b; };
  const late = k.adm(`/admin/age/${id}`, { do: 'ok', birth: '1996-04-01' }); await at; await between(); go(); return decodeURIComponent((await late).to!);
}
/** part を含む文で読んだ直後に、1回だけ between を済ませる。読んでから書くまでの間に、ほかの操作が入った場合を作る */
function afterRead(k: Kit, part: string, between: () => Promise<unknown>) {
  const db = k.deps.db as any, real = db.prepare.bind(db); let done = false; const wait = async (r: unknown) => { if (!done) { done = true; db.prepare = real; await between(); } return r; };
  db.prepare = (q: string) => (q.includes(part) ? { bind: (...p: any[]) => { const s = real(q).bind(...p); return { all: async () => wait(await s.all()), first: async () => wait(await s.first()) }; } } : real(q)); return () => done;
}

test('Y1 2人が同時に承認しても、お知らせと記録は1件ずつ', async () => {
  const k = await kit(), { p, id } = await waiting(k); const late = await slowApprove(k, id, () => k.adm(`/admin/age/${id}`, { do: 'ok', birth: '1996-04-01' }));
  assert.match(late, /先に処理/); assert.equal(who(k, p.id).age_status, 'approved'); await k.cron(); assert.equal(mailed(k, p.email), 1); assert.deepEqual(logs(k), ['age_approved']);
});
test('Y2 差し戻しのあとに遅れて届いた承認では変わらず、送り直した書類もそのまま待つ', async () => {
  const k = await kit(), { p, id } = await waiting(k);
  const late = await slowApprove(k, id, async () => { await k.adm(`/admin/age/${id}`, { do: 'no', reason: REASON }); assert.equal((await p.req('/start/age', { doc_type: 'パスポート', image: jpeg() })).status, 200); });
  assert.match(late, /先に処理/); assert.equal(who(k, p.id).age_status, 'pending'); assert.deepEqual(logs(k), ['age_rejected']); assert.equal(k.q("SELECT COUNT(*) AS n FROM age_checks WHERE status='pending'")[0].n, 1); assert.equal(k.files.m.size, 1);
});
test('Y3 処理の間に退会した人には、何も書かず、何も送らない', async () => {
  const k = await kit(), { p, id } = await waiting(k), late = await slowApprove(k, id, () => p.req('/me/leave', {}));
  assert.match(late, /先に処理/); const u = who(k, p.id); assert.equal(u.status, 'left'); assert.equal(u.age_status, 'none'); await k.cron(); assert.equal(mailed(k, p.email), 0); assert.deepEqual(logs(k), []); assert.equal(k.q('SELECT COUNT(*) AS n FROM mail_queue')[0].n, 0);
});
test('Y4 申告した年と違う書類でも、18歳未満と分かれば、その場で止めて情報を消せる', async () => {
  const k = await kit(), { p, id } = await waiting(k); assert.match((await k.adm('/admin/age')).text, /data-confirm="書類で18歳未満/);
  assert.match(decodeURIComponent((await k.adm(`/admin/age/${id}`, { do: 'ok', birth: '2011-04-01' })).to!), /18歳未満なので、止めて情報を消す/); assert.equal(who(k, p.id).status, 'active');
  await k.adm(`/admin/age/${id}`, { do: 'minor' }); const u = who(k, p.id); assert.equal(u.status, 'left'); assert.equal(u.email_enc, null); assert.ok(u.minor_at); assert.equal(k.files.m.size, 0); assert.deepEqual(logs(k), ['age_minor']);
  assert.match((await p.login()).text, /利用できません/);
});
test('Y5 時間切れの処理が書き込む直前に、差し戻しと送り直しが入っても、送り直した書類はそのまま待つ', async () => {
  const k = await kit(), { p, id } = await waiting(k); k.tick(72 * k.HOUR); k.mails.length = 0;
  const hit = afterRead(k, 'submitted_at<=? LIMIT', async () => { await k.adm(`/admin/age/${id}`, { do: 'no', reason: REASON }); assert.equal((await p.req('/start/age', { doc_type: 'パスポート', image: jpeg() })).status, 200); });
  await k.cron(); assert.ok(hit()); assert.equal(who(k, p.id).age_status, 'pending'); const checks = k.q('SELECT * FROM age_checks ORDER BY submitted_at, status DESC'), now = checks.find((x) => x.id !== id);
  assert.equal(checks.find((x) => x.id === id).status, 'rejected'); assert.equal(now.status, 'pending'); assert.equal(now.doc_type, 'パスポート'); assert.deepEqual([...k.files.m.keys()], [now.file_key]); assert.equal(k.mails.filter((m) => /間に合いませんでした/.test(m.text)).length, 0); assert.equal(mailed(k, p.email), 1);
});
test('Y6 確かめ終わった人に、18歳未満のボタンを送っても変わらない', async () => {
  for (const [form, status] of [[{ do: 'ok', birth: '1996-04-01' }, 'approved'], [{ do: 'no', reason: REASON }, 'rejected']] as const) {
    const k = await kit(), { p, id } = await waiting(k); await k.adm(`/admin/age/${id}`, form); const before = who(k, p.id);
    assert.match(decodeURIComponent((await k.adm(`/admin/age/${id}`, { do: 'minor' })).to!), /先に処理/); assert.deepEqual(who(k, p.id), before); assert.equal(before.age_status, status); assert.equal(before.minor_at, null); assert.equal(k.q('SELECT * FROM banned').length, 0); assert.deepEqual(logs(k), ['age_' + status]); assert.equal((await p.req('/home')).status, 303); assert.notEqual((await p.req('/home')).to, '/login');
  }
});
test('Y7 書類で18歳未満として止めるボタンを2人が同時に押しても、記録は1件だけ。何も書けずに失敗したら、もう一度押せて、そのときに記録する', async () => {
  for (const form of [{ do: 'minor' }, { do: 'ok', birth: '2009-12-01' }] as { do: string }[]) {
    const k = await kit(), { p, id } = await waiting(k, { birth_year: '2009' }), hit = afterRead(k, "FROM users WHERE person_key=? AND status<>'left'", () => k.adm(`/admin/age/${id}`, form));
    await k.adm(`/admin/age/${id}`, form); assert.ok(hit()); assert.deepEqual(logs(k), ['age_minor']); assert.equal(who(k, p.id).status, 'left'); assert.deepEqual({ ...k.q("SELECT actor,target,at FROM audit_log WHERE action='age_minor'")[0] }, { actor: 'owner', target: p.id, at: k.clock.t });
  }
  const k = await kit(), { p, id } = await waiting(k), real = k.deps.db.batch.bind(k.deps.db); (k.deps.db as any).batch = () => { throw new Error('こわれた'); }; assert.equal((await k.adm(`/admin/age/${id}`, { do: 'minor' })).status, 500); (k.deps.db as any).batch = real; assert.deepEqual(logs(k), []);
  await k.adm(`/admin/age/${id}`, { do: 'minor' }); assert.deepEqual(logs(k), ['age_minor']); assert.equal(who(k, p.id).status, 'left');
});
test('Y8 通報で18歳未満として止めるボタンを2人が同時に押しても、記録は1件だけ。先に「止める」で閉じられていても、18歳未満で止めたことは残る', async () => {
  for (const [first, want] of [['minor', ['report_minor']], ['stop', ['report_stop', 'report_minor']]] as const) {
    const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/report/${id}`, { category: '18歳未満と思われる' }); const path = `/admin/reports/${k.q('SELECT id FROM reports')[0].id}`, hit = afterRead(k, "r.status='open'", () => k.adm(path, { do: first, why: STOP_REASONS[0] }));
    await k.adm(path, { do: 'minor' }); assert.ok(hit()); assert.deepEqual(k.q("SELECT action FROM audit_log WHERE action LIKE 'report_%' ORDER BY seq").map((r) => r.action), want); assert.equal(k.q('SELECT action FROM reports')[0].action, '18歳未満のため止めた'); assert.equal(who(k, b.id).status, 'left'); assert.deepEqual(logs(k).filter((x) => x === 'age_minor'), []); // 書類で分かった記録は付けない
  }
  const k = await kit(), { a, id } = await k.couple(); await a.req(`/report/${id}`, { category: 'そのほか' }); const path = `/admin/reports/${k.q('SELECT id FROM reports')[0].id}`; afterRead(k, "r.status='open'", () => k.adm(path, { do: 'minor' }));
  await k.adm(path, { do: 'none' }); assert.equal(k.q('SELECT action FROM reports')[0].action, '18歳未満のため止めた'); assert.equal(k.q("SELECT * FROM audit_log WHERE action='report_none'").length, 0); // 遅れて届いた「問題なし」では変わらない
});
test('Y9 「止める」の途中で、ほかの人が「問題なし」や「確認済み」で閉じても、止めたことが通報と記録に残る', async () => {
  for (const [other, both] of [['none', ['report_none', 'report_stop']], ['done', ['report_done', 'report_stop']]] as const) for (const part of ["r.status='open'", "WHERE person_key=? AND status='active'"]) {
    const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/report/${id}`, { category: 'そのほか' }); const path = `/admin/reports/${k.q('SELECT id FROM reports')[0].id}`, hit = afterRead(k, part, () => k.adm(path, { do: other }));
    await k.adm(path, { do: 'stop', why: STOP_REASONS[0] }); assert.ok(hit()); assert.equal(who(k, b.id).status, 'suspended'); assert.equal(k.q('SELECT action FROM reports')[0].action, '利用を止めた'); assert.deepEqual(k.q("SELECT action FROM audit_log WHERE action LIKE 'report_%' ORDER BY seq").map((r) => r.action), both); assert.match((await k.adm('/admin/members')).text, /「そのほか」の通報/);
  }
  const k = await kit(), { a, id } = await k.couple(); await a.req(`/report/${id}`, { category: 'そのほか' }); const path = `/admin/reports/${k.q('SELECT id FROM reports')[0].id}`; afterRead(k, "r.status='open'", () => k.adm(path, { do: 'stop', why: STOP_REASONS[0] }));
  await k.adm(path, { do: 'stop', why: STOP_REASONS[0] }); assert.equal(k.q("SELECT * FROM audit_log WHERE action='report_stop'").length, 1); // 2人とも「止める」なら1件
});
test('Y10 書類で18歳未満と分かって止める途中で、本人が退会しても、止めた記録は1件残り、登録し直せない', async () => {
  for (const form of [{ do: 'minor' }, { do: 'ok', birth: '2009-12-01' }] as { do: string }[]) for (const part of ["a.status='pending'", "WHERE person_key=? AND status<>'left'"]) for (const two of [false, true]) {
    const k = await kit(), { p, id } = await waiting(k, { birth_year: '2009' }), hit = afterRead(k, part, async () => { await p.req('/me/leave', {}); if (two) await k.adm(`/admin/age/${id}`, form); });
    await k.adm(`/admin/age/${id}`, form); assert.ok(hit()); assert.equal(who(k, p.id).status, 'left'); assert.ok(who(k, p.id).minor_at); assert.deepEqual(k.q("SELECT target FROM audit_log WHERE action='age_minor'").map((r) => r.target), [p.id], `${part} ${two}`); assert.match((await p.login()).text, /利用できません/);
  }
});
