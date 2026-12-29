import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEGAL, LIMITS, OPEN_AREAS } from '../src/core/config.ts';
import { audit } from '../src/core/db.ts';
import { KEEP_MS, MATCH_MS } from '../src/week/rules.ts';
import { kit } from './kit.ts';

type Kit = Awaited<ReturnType<typeof kit>>;
const read = async (k: Kit, path: string) => { const r = await new k.Person('').req(path); assert.equal(r.status, 200); return r.text; };
/** 表を、1列目から残りの列を引ける形にする */
const table = (html: string) => new Map([...html.matchAll(/<tr>((?:<td>.*?<\/td>)+)<\/tr>/g)].map((r) => { const [k, ...v] = [...r[1]!.matchAll(/<td>(.*?)<\/td>/g)].map((x) => x[1]!); return [k!, v.join(' / ')]; }));
/** 値を一時的に変えて試し、元に戻す */
async function withValues<T extends object>(target: T, v: Partial<T>, fn: () => Promise<void>) { const old = { ...target }; Object.assign(target, v); try { await fn(); } finally { Object.assign(target, old); } }

test('L1 規約とプライバシーポリシーは、ログインしなくても全文を読める。下書きと分かる', async () => {
  const k = await kit(), terms = await read(k, '/terms'), privacy = await read(k, '/privacy');
  assert.deepEqual([...terms.matchAll(/<h2>第(\d+)条/g)].map((m) => Number(m[1])), Array.from({ length: 13 }, (_, i) => i + 1)); assert.ok(terms.includes(OPEN_AREAS.join('、')));
  for (const h of ['受け取る情報と使いみち', '情報が消える時期', '外部のサービスの利用', 'Cookie', '窓口と変更']) assert.ok(privacy.includes(`<h2>${h}</h2>`), h);
  for (const t of [terms, privacy]) assert.match(t, /公開前の下書きです/);
});
test('L2 書いてある日数と回数は、実際に使う値と同じ', async () => {
  const k = await kit(), keep = `${KEEP_MS / k.DAY}日`, when = table(await read(k, '/privacy')), terms = await read(k, '/terms');
  assert.equal(when.get('終わったマッチのメッセージ、相手のニックネーム'), `マッチが終わってから${keep}`); assert.ok(terms.includes(`暗号化し、${keep}間保管`)); assert.ok(terms.includes(`${keep}以内なら通報`)); assert.ok(terms.includes(`ちょうど${MATCH_MS / k.DAY}日(${MATCH_MS / k.HOUR}時間)`));
  assert.match(when.get('退会した人を見分けるための値')!, /^退会から1年。/); assert.equal(when.get('運営者の操作の記録'), '1年');
  // 値を変えると、文も変わる。文の側に数字を書いてしまうと、ここで落ちる
  await withValues(LIMITS, { ageImageHours: 41, personKeyDays: 42, suspendedDays: 43, reportDays: 44, abandonedDays: 45, auditDays: 46, sessionDays: 47, evidenceMessages: 48 }, async () => {
    const privacy = await read(k, '/privacy'), t = table(privacy), has = (row: string, part: string) => assert.ok(t.get(row)?.includes(part), row);
    has('年齢がわかる書類の画像', '長くても41時間'); has('退会した人を見分けるための値', '退会から42日'); has('利用を止められた人の情報', '停止から43日'); has('利用を止められた人の再登録を防ぐための値', '42日');
    has('通報の内容、相手のニックネーム、添えられたメッセージ', '対応が終わってから44日'); has('登録の途中でやめた人の情報', '最後に使ってから45日'); has('運営者の操作の記録', '46日'); assert.ok(privacy.includes('47日で切れます'));
    const terms = await read(k, '/terms'); assert.ok(terms.includes('退会から42日がたった')); assert.ok(terms.includes('新しい方から48通まで'));
  });
});
test('L3 決まっていない値は「未定」と出し、設定に入れると両方のページに出る', async () => {
  const k = await kit(), none = { operator: null, address: null, contact: null, startDate: null, court: null, damagesYen: null, dataCountries: null, closeNoticeDays: null, changeNoticeDays: null, backupDays: null };
  await withValues(LEGAL, none, async () => { assert.equal((await read(k, '/terms')).match(/【未定】/g)!.length, 7); assert.equal((await read(k, '/privacy')).match(/【未定】/g)!.length, 6); });
  await withValues(LEGAL, { operator: '見本の運営者', address: '見本の住所です', contact: 'contact@example.test', startDate: '2027年4月1日', court: '見本地方裁判所', damagesYen: 12345, dataCountries: '見本の国', closeNoticeDays: 31, changeNoticeDays: 15, backupDays: 8 }, async () => {
    const terms = await read(k, '/terms'), privacy = await read(k, '/privacy'); for (const t of [terms, privacy]) { assert.doesNotMatch(t, /未定/); for (const v of ['見本の運営者', 'contact@example.test', '施行日: 2027年4月1日']) assert.ok(t.includes(v), v); }
    for (const v of ['12,345円を上限', '見本地方裁判所', '31日前', '15日前']) assert.ok(terms.includes(v), v); for (const v of ['見本の住所です。', '見本の国です', '最長で8日']) assert.ok(privacy.includes(v), v);
  });
});
test('L4 ログインの画面に使いみちと案内がある。外へ送る情報は、送り先、中身、目的を表で出す', async () => {
  const k = await kit(), login = await read(k, '/login'); assert.match(login, /メールアドレスは、確認コードとお知らせを送るため/); assert.match(login, /<a href="\/privacy">/);
  const out = table(await read(k, '/privacy')); assert.match(out.get('Cloudflare')!, /すべてのデータ.*サーバーとデータの保管/); assert.match(out.get('Cloudflare(ログイン画面の確認)')!, /接続元のアドレス.*不正な操作を防ぐ/); assert.match(out.get('Resend(利用するか確認中)')!, /メールアドレス、お知らせの短い文.*メールの送信/);
});
test('L5 運営の操作の記録は、書いてある日数で消える', async () => {
  const k = await kit(); await audit(k.deps, 'owner', '見本'); k.tick(LIMITS.auditDays * k.DAY - 1); await k.cron(); assert.equal(k.q('SELECT * FROM audit_log').length, 1); k.tick(1); await k.cron(); assert.equal(k.q('SELECT * FROM audit_log').length, 0);
});
