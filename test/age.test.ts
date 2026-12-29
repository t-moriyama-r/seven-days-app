import assert from 'node:assert/strict';
import { test } from 'node:test';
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
