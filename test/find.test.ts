import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REPORT } from '../src/core/config.ts';
import { STOP_MINOR, STOP_QUIET, STOP_REASONS, stopText } from '../src/core/stop.ts';
import { afterRead, jpeg, kit, type Kit } from './kit.ts';

const WHY = STOP_REASONS[2], OTHER = STOP_REASONS[6], ACTIVE = "WHERE person_key=? AND status='active'";
const user = (k: Kit, id: string) => k.q('SELECT * FROM users WHERE id=?', id)[0], find = (k: Kit, form: Record<string, string>) => k.adm('/admin/find', form), page = (id: string) => `/admin/find/${id}`, message = (r: { to: string | null }) => decodeURIComponent(r.to!);
/** 止めたことの記録。開いたことと探したことは除く */
const told = (k: Kit) => k.q("SELECT action,target,note FROM audit_log WHERE action LIKE 'stop_%' OR action LIKE 'member_%' AND action<>'member_open' ORDER BY seq").map((r) => [r.action, r.target, r.note]), acts = (k: Kit) => told(k).map((r) => r[0]);
const names = (html: string) => [...html.matchAll(/<b>([^<]+)さん<\/b>/g)].map((m) => m[1]!), rows = (k: Kit) => k.q("SELECT name FROM sqlite_schema WHERE type='table'").map((t) => JSON.stringify(k.q(`SELECT * FROM ${t.name}`))).join();
/** 男性が女性に通報され、運営が「問題なし」にしたところ */
async function closed(act: Record<string, string> = { do: 'none' }) {
  const k = await kit(), x = await k.couple(); await x.a.req(`/report/${x.id}`, { category: REPORT[3] }); const path = `/admin/reports/${k.q('SELECT id FROM reports')[0].id}`; await k.adm(path, act); k.tick(k.HOUR); k.mails.length = 0;
  return { ...k, k, ...x, path, seen: async () => (await k.adm(path)).text.match(/<input type="hidden" name="seen" value="(\d+)"\/><label/)?.[1] ?? '', report: () => k.q('SELECT status,action,closed_at FROM reports')[0], did: () => k.q("SELECT action FROM audit_log WHERE action IN ('report_none','report_stop','report_minor') ORDER BY seq").map((r) => r.action) };
}

test('F1 ニックネームの始まりか、メールアドレスで会員を探せる。出すのは、判断に要るものだけ', async () => {
  const k = await kit(), { a, b, id } = await k.couple(), c = await k.person('男性', 'けんたろう'); await k.person('男性', 'そらけんた'); await b.req('/me/photo', { image: jpeg() }); await b.req(`/talk/${id}`, { body: '秘密の約束' }); await a.req(`/report/${id}`, { category: REPORT[3], detail: '困った話', talk: '1' });
  const r = await find(k, { name: ' けんた ' }); assert.deepEqual(names(r.text), ['けんた', 'けんたろう']); assert.match(r.text, /使っている、東京都、2027\/02\/10に登録、通報1件\(未対応1件\)/); assert.match(r.text, /使っている、東京都、2027\/02\/10に登録、通報なし/); assert.match(r.text, /会社員/); assert.match(r.text, /よろしくお願いします/); assert.ok(r.text.includes(`src="/admin/photos/${b.id}"`)); assert.match(r.text, /確認待ちの写真/);
  for (const email of [b.email, ' P2@Example.test ']) { const one = await find(k, { email }); assert.deepEqual(names(one.text), ['けんた']); assert.ok(one.text.includes(page(b.id))); }
  for (const t of [r.text, (await find(k, { email: b.email })).text, (await k.adm(page(b.id))).text, (await k.adm(page(c.id))).text]) assert.doesNotMatch(t, /example\.test|秘密の約束|困った話|運転免許証|在留カード/i);
  assert.match((await find(k, { name: 'いない人' })).text, /見つかりません/); assert.match((await find(k, { email: 'none@example.test' })).text, /見つかりません/); assert.deepEqual(names((await find(k, { name: '%' })).text), []);
  const d = await k.person('女性', 'Mika'); assert.deepEqual(names((await find(k, { name: 'mik' })).text), ['Mika']); assert.equal((await k.adm(page('nothing'))).status, 404); assert.equal((await d.req('/admin/find')).status, 404); assert.equal((await d.req(page(b.id), { do: 'stop', why: WHY })).status, 404); assert.equal((await d.req('/admin/find', { name: 'けんた' })).status, 404); assert.equal(user(k, b.id).status, 'active');
});
test('F2 探したことは記録に残るが、入れたニックネームとアドレスは、記録、データベース、ログ、画面のアドレスに残らない', async () => {
  const k = await kit(), logs: string[] = [], real = console.error; await k.person('男性', 'けんた', 'secret@example.test'); console.error = (...x) => void logs.push(x.join(' '));
  try {
    for (const form of [{ email: 'secret@example.test' }, { name: 'secret@example.test' }, { name: 'ｓｅｃｒｅｔ＠example.test' }] as Record<string, string>[]) { const r = await find(k, form); assert.deepEqual(names(r.text), ['けんた']); assert.equal(r.to, null); assert.doesNotMatch(r.text, /secret/i); }
    for (const form of [{ email: 'secret@example' }, { name: 'secret@exam' }, { name: ' ' }, { email: '' }] as Record<string, string>[]) { const r = await find(k, form); assert.equal(r.status, 400); assert.doesNotMatch(r.text, /secret/); }
    const db = k.deps.db.prepare; k.deps.db.prepare = ((q: string) => { if (q.includes('email_hash')) throw new Error('secret@example.test'); return db.call(k.deps.db, q); }) as any; assert.equal((await find(k, { email: 'secret@example.test' })).status, 500); k.deps.db.prepare = db;
  } finally { console.error = real; }
  await find(k, { name: 'けん' }); assert.deepEqual(logs, ['POST /admin/find Error']); assert.deepEqual(k.q("SELECT actor,action,target,note FROM audit_log WHERE action LIKE 'find_%' ORDER BY seq").map((r) => ({ ...r })), [...Array(4).fill('find_email'), 'find_name'].map((action) => ({ actor: 'owner', action, target: null, note: null })));
  assert.doesNotMatch(rows(k), /secret/); const log = (await k.adm('/admin/log')).text; assert.match(log, /会員をメールアドレスで探した/); assert.match(log, /会員をニックネームで探した/); assert.doesNotMatch(log, /そのほかの操作/);
});
test('F3 同じ名前が多いときは、20人ずつ出す。重なりも抜けもない', async () => {
  const k = await kit(), ids = Array.from({ length: 45 }, (_, i) => `n${String((i * 17) % 45).padStart(2, '0')}`); for (const id of ids) { k.q("INSERT INTO users (id,person_key,created_at) VALUES (?,?,0)", id, 'k' + id); k.q("INSERT INTO profiles (user_id,nickname,job) VALUES (?,'はな','x')", id); }
  const see = async (p?: string) => { const t = (await find(k, { name: 'はな', ...(p ? { p } : {}) })).text; return { ids: [...t.matchAll(/href="\/admin\/find\/(n\d\d)"/g)].map((m) => m[1]!), next: /次の20人/.test(t), back: /前の20人/.test(t), name: /<input type="hidden" name="name" value="はな"\/>/.test(t) }; };
  const [one, two, three] = [await see(), await see('2'), await see('3')]; assert.deepEqual([one, two, three].map((x) => [x.ids.length, x.back, x.next, x.name]), [[20, false, true, true], [20, true, true, true], [5, true, false, true]]); assert.deepEqual([...one.ids, ...two.ids, ...three.ids], [...ids].sort()); assert.deepEqual((await see('x')).ids, one.ids);
});
test('F4 通報がなくても止められる。だれが、どの理由で止めたかが記録と「止めている会員」に残り、本人には理由だけが届く', async () => {
  const k = await kit(), { a, b, id } = await k.couple(); k.mails.length = 0; for (const why of ['', '通報があったため', STOP_QUIET]) assert.match(message(await k.adm(page(b.id), { do: 'stop', why })), /理由を選んでください/); assert.equal(user(k, b.id).status, 'active'); assert.deepEqual(told(k), []);
  assert.equal((await k.adm(page(b.id), { do: 'stop', why: WHY })).to, '/admin/find?ok=1'); assert.equal(user(k, b.id).status, 'suspended'); assert.equal(k.row(id).end_reason, 'suspended'); assert.equal((await a.req(`/talk/${id}`)).status, 404); assert.deepEqual(k.mails.map((m) => [m.to, m.text]), [[b.email, stopText(WHY)]]);
  assert.deepEqual(told(k), [['stop_told', b.id, WHY], ['member_stop', b.id, WHY]]); assert.equal(k.q("SELECT actor FROM audit_log WHERE action='member_stop'")[0].actor, 'owner'); const log = (await k.adm('/admin/log')).text; assert.match(log, /会員を探して、利用を止めた/); assert.ok(log.includes(`理由: ${WHY}`)); assert.match((await b.login()).text, /利用できません/);
  for (const p of ['/admin/members', `/admin/members/${b.id}`]) assert.ok((await k.adm(p)).text.includes(`理由は「${WHY}」(会員を探して停止)`), p); assert.match((await k.adm(`/admin/members/${b.id}`)).text, /ほかの通報はありません/); assert.match((await k.adm(page(b.id))).text, /もう止めています/); assert.match(message(await k.adm(page(b.id), { do: 'stop', why: OTHER })), /様子が、さきほどと変わっています/); assert.equal(k.mails.filter((m) => /止めました/.test(m.text)).length, 1);
  // 停止を解いて、別の理由で止め直すと、新しい理由が出る
  await k.adm(`/admin/members/${b.id}`, { why: 'まちがい' }); k.tick(k.HOUR); await k.adm(page(b.id), { do: 'stop', why: OTHER }); const t = (await k.adm('/admin/members')).text; assert.ok(t.includes(`「${OTHER}」`)); assert.ok(!t.includes(WHY));
});
test('F5 「本人に知らせない」を選ぶと何も送らないが、止めた理由は記録と画面に残る', async () => {
  const k = await kit(), b = await k.person('男性', 'けんた'); k.mails.length = 0; await k.adm(page(b.id), { do: 'stop', why: WHY, quiet: '1' }); for (let i = 0; i < 3; i++) { k.tick(k.HOUR); await k.cron(); } assert.equal(k.mails.length, 0); assert.deepEqual(told(k), [['stop_quiet', b.id, null], ['member_stop', b.id, WHY]]); assert.ok((await k.adm('/admin/members')).text.includes(`「${WHY}」`));
});
test('F6 2人が同時に止めても、記録もメールも1件だけ。画面に出る理由は、記録と同じ', async () => {
  for (const [first, second] of [[{ do: 'stop', why: WHY }, { do: 'stop', why: OTHER }], [{ do: 'stop', why: WHY }, { do: 'stop', why: OTHER, quiet: '1' }]] as Record<string, string>[][]) for (const part of [' WHERE u.person_key=(SELECT person_key', 'WHERE person_key=? AND status']) {
    const k = await kit(), b = await k.person('男性', 'けんた'); k.mails.length = 0; const hit = afterRead(k, part, () => k.adm(page(b.id), first!)); await k.adm(page(b.id), second!); assert.ok(hit()); await k.cron(); assert.deepEqual(told(k), [['stop_told', b.id, WHY], ['member_stop', b.id, WHY]], part); assert.deepEqual(k.mails.map((m) => m.text), [stopText(WHY)]); assert.ok((await k.adm('/admin/members')).text.includes(`「${WHY}」`));
  }
  for (const part of [' WHERE u.person_key=(SELECT person_key', "WHERE person_key=? AND status<>'left'"]) { const k = await kit(), b = await k.person('男性'); k.mails.length = 0; const hit = afterRead(k, part, () => k.adm(page(b.id), { do: 'minor' })); await k.adm(page(b.id), { do: 'minor' }); assert.ok(hit()); assert.deepEqual(acts(k).sort(), ['member_minor', 'stop_told'], part); assert.deepEqual(k.mails.map((m) => m.text), [stopText(STOP_MINOR)]); }
  // 通報から止めるのと重なったときは、先に止めた方の理由が残る
  const k = await kit(), { a, b, id } = await k.couple(); await a.req(`/report/${id}`, { category: REPORT[3] }); const path = `/admin/reports/${k.q('SELECT id FROM reports')[0].id}`, hit = afterRead(k, ACTIVE, () => k.adm(page(b.id), { do: 'stop', why: WHY })); k.mails.length = 0; await k.adm(path, { do: 'stop', why: OTHER }); assert.ok(hit()); assert.deepEqual(k.mails.map((m) => m.text), [stopText(WHY)]);
  assert.ok((await k.adm('/admin/members')).text.includes(`「${WHY}」`)); assert.match((await k.adm(`/admin/members/${b.id}`)).text, /ほかの通報が1件あります/);
});
test('F7 18歳未満と分かったときは、使っている人も、止めている人も、その場で情報を消す。停止は解けない', async () => {
  for (const [stopped, quiet] of [[false, ''], [false, '1'], [true, '']] as const) {
    const k = await kit(), b = await k.person('男性', 'けんた'); await b.req('/me/photo', { image: jpeg() }); if (stopped) await k.adm(page(b.id), { do: 'stop', why: WHY }); k.mails.length = 0; const n = told(k).length;
    assert.equal((await k.adm(page(b.id), { do: 'minor', quiet })).to, '/admin/find?ok=1'); const u = user(k, b.id); assert.deepEqual([u.status, u.email_enc, !!u.minor_at, k.files.m.size, k.q('SELECT * FROM profiles').length], ['left', null, true, 0, 0]); assert.deepEqual(told(k).slice(n).map((r) => r[0]), stopped ? ['member_minor'] : [quiet ? 'stop_quiet' : 'stop_told', 'member_minor']);
    assert.deepEqual(k.mails.map((m) => m.text), stopped || quiet ? [] : [stopText(STOP_MINOR)]); const t = (await k.adm(page(b.id))).text; assert.match(t, /18歳未満として止めました/); assert.doesNotMatch(t, /<button class="btn/); assert.match(message(await k.adm(page(b.id), { do: 'minor' })), /先に処理しました/); assert.deepEqual(names((await find(k, { name: 'けんた' })).text), []); assert.match((await k.adm('/admin/members')).text, /止めている会員はいません/); assert.match((await b.login()).text, /利用できません/);
  }
});
test('F8 止める途中で本人が退会しても、登録し直しを断り、記録が1件残る。登録し直していれば、いまの登録を止める', async () => {
  for (const again of [false, true]) for (const part of [' WHERE u.person_key=(SELECT person_key', ACTIVE]) {
    const k = await kit(), b = await k.person('男性', 'けんた'), old = b.id; k.mails.length = 0; const hit = afterRead(k, part, async () => { await b.req('/me/leave', {}); if (again) await b.login(); }); await k.adm(page(old), { do: 'stop', why: WHY }); assert.ok(hit());
    assert.equal(k.q("SELECT * FROM users WHERE status='active'").length, 0); assert.equal(k.q('SELECT * FROM banned').length, 1); const live = again && part !== ACTIVE; assert.deepEqual(told(k).filter((r) => r[0] === 'member_stop'), [['member_stop', live ? b.id : old, WHY]], `${again} ${part}`); assert.match((await b.login()).text, /利用できません/); // 断る印を書いたあとは、登録し直せない
  }
});
test('F9 退会した相手は、理由を記録に残して、登録し直せないようにできる。もう登録し直していたら、止めずに選び直してもらう', async () => {
  const k = await kit(), b = await k.person('男性', 'けんた'), old = b.id; await b.req('/me/leave', {}); k.mails.length = 0; const t = (await k.adm(page(old))).text; assert.match(t, /退会した相手が登録し直せないようにする/); assert.doesNotMatch(t, /name="quiet"|けんた/); assert.match(message(await k.adm(page(old), { do: 'stop', why: WHY })), /様子が/); assert.deepEqual(told(k), []);
  const hit = afterRead(k, ' WHERE u.person_key=(SELECT person_key', () => b.login()); assert.match(message(await k.adm(page(old), { do: 'ban', why: WHY })), /様子が/); assert.ok(hit()); assert.notEqual(b.id, old); assert.equal(k.q('SELECT * FROM banned').length, 0); assert.deepEqual(told(k), []); assert.match((await k.adm(page(old))).text, /退会して登録し直しています[\s\S]*プロフィールのない会員[\s\S]*この会員を止める/);
  await b.req('/me/leave', {}); k.mails.length = 0; const twice = afterRead(k, ' WHERE u.person_key=(SELECT person_key', () => k.adm(page(b.id), { do: 'ban', why: WHY })); await k.adm(page(b.id), { do: 'ban', why: OTHER }); assert.ok(twice()); assert.deepEqual(told(k), [['member_stop', b.id, WHY]]); assert.match((await k.adm(page(b.id))).text, /登録し直せません/); assert.match((await b.login()).text, /利用できません/); assert.equal(k.mails.filter((m) => /止めました/.test(m.text)).length, 0);
});
test('F10 終わった通報からも止められ、通報の結果、操作の記録、「止めている会員」の理由がそろう', async () => {
  const x = await closed(), { k, b, path } = x; assert.match((await k.adm(path)).text, /処理済み: 問題なし[\s\S]*この会員を止める[\s\S]*18歳未満なので/); const seen = await x.seen(); assert.ok(seen); assert.equal((await k.adm(path, { do: 'stop', why: WHY, seen })).to, '/admin/reports/done');
  assert.equal(user(k, b.id).status, 'suspended'); assert.deepEqual({ ...x.report() }, { status: 'closed', action: '利用を止めた', closed_at: k.clock.t }); assert.deepEqual(x.did(), ['report_none', 'report_stop']); assert.deepEqual(k.mails.map((m) => m.text), [stopText(WHY)]); assert.ok((await k.adm('/admin/members')).text.includes(`「${REPORT[3]}」の通報`));
  const t = (await k.adm(path)).text; assert.doesNotMatch(t, /この会員を止める/); assert.match(t, /18歳未満なので/); // 止めたあとでも、18歳未満と分かれば消せる
  k.tick(k.HOUR); await k.adm(path, { do: 'minor', seen: String(x.report().closed_at) }); assert.equal(user(k, b.id).status, 'left'); assert.equal(x.report().action, '18歳未満のため止めた'); assert.deepEqual(x.did(), ['report_none', 'report_stop', 'report_minor']); assert.doesNotMatch((await k.adm(path)).text, /18歳未満なので|この会員を止める|あとから分かった/);
});
test('F11 停止を解いたあと、同じ通報からもう一度止めると、新しい停止の理由として出る。同時に押しても記録は1件', async () => {
  const x = await closed({ do: 'stop', why: WHY }), { k, b, path } = x; assert.equal(await x.seen(), ''); await k.adm(`/admin/members/${b.id}`, { why: 'まちがい' }); k.tick(k.HOUR); const seen = await x.seen(), press = () => k.adm(path, { do: 'stop', why: OTHER, seen }), at = k.clock.t; assert.ok(seen);
  const hit = afterRead(k, 'r.closed_at=?2', async () => { await press(); k.tick(1); }); await press(); assert.ok(hit()); assert.equal(k.clock.t, at + 1); assert.deepEqual(x.did(), ['report_stop', 'report_stop']); assert.equal(x.report().closed_at, at); // 1ミリ秒あとに書いた方は、記録も時刻も変えない assert.deepEqual(k.mails.map((m) => m.text), [stopText(OTHER)]); assert.ok((await k.adm('/admin/members')).text.includes(`「${REPORT[3]}」の通報`));
  // 見ていた結果と同じ時刻に、もう一度止め直したときも、2人で1件
  await k.adm(`/admin/members/${b.id}`, { why: 'まちがい' }); const now = String(k.clock.t = x.report().closed_at), same = () => k.adm(path, { do: 'stop', why: OTHER, seen: now }), twice = afterRead(k, 'r.closed_at=?2', same); await same(); assert.ok(twice()); assert.equal(x.did().length, 2);
});
test('F12 開いている間にほかの人が処理した通報では、止めずに、いまの結果を見せて選び直してもらう。「問題なし」などでは、終わった通報は変わらない', async () => {
  const x = await closed(), { k, b, path } = x, was = { ...x.report() }; for (const form of [{ do: 'stop', why: WHY }, { do: 'minor' }, { do: 'stop', why: WHY, seen: '1' }] as Record<string, string>[]) { const r = await k.adm(path, form); assert.match(message(r), /先に処理しました/); assert.equal((await k.adm(r.to!)).status, 200); }
  for (const act of ['none', 'done', 'x']) await k.adm(path, { do: act, seen: String(was.closed_at) }); assert.deepEqual({ ...x.report() }, was); assert.equal(user(k, b.id).status, 'active'); assert.match(message(await k.adm(path, { do: 'stop', seen: String(was.closed_at) })), /理由を選んでください/); assert.equal(user(k, b.id).status, 'active');
  // 相手が退会していれば、登録し直しだけを断る
  await b.req('/me/leave', {}); assert.match((await k.adm(path)).text, /登録し直せないようにする/); await k.adm(path, { do: 'stop', seen: String(was.closed_at) }); assert.equal(k.q('SELECT * FROM banned').length, 1); assert.equal(x.report().action, '利用を止めた');
});
test('F13 18歳未満で止めて30日たち、会員の行が消えた通報では、もう一度止めるボタンを出さず、送られてきても何も変えない', async () => {
  for (const act of ['minor', 'none']) {
    const x = await closed({ do: act }), { k, b, path } = x, state = () => [x.report(), x.did(), k.q('SELECT * FROM banned')].map((v) => JSON.stringify(v)); if (act === 'none') { assert.match((await k.adm(path)).text, /18歳未満なので/); await b.req('/me/leave', {}); assert.match((await k.adm(path)).text, /18歳未満なので/); }
    k.tick(30 * k.DAY); await k.cron(); assert.equal(user(k, b.id), undefined); const was = state(), t = (await k.adm(path)).text; assert.doesNotMatch(t, /18歳未満なので/, act); assert.equal(/登録し直せないようにする/.test(t), act === 'none');
    assert.match(message(await k.adm(path, { do: 'minor', seen: String(x.report().closed_at) })), /いまの結果を確かめて/); assert.deepEqual(state(), was, act);
  }
});
test('F14 「@」を含むニックネームも探せる。長いアドレスは切れずに届き、アドレスの形のときだけ案内を出す', async () => {
  const k = await kit(), long = 'a.very.long.address.of.someone@mail.example.test'; for (const name of ['@けん', 'けん＠東京', 'ゆう@']) await k.person('男性', name); const c = await k.person('男性', 'けんた', long); assert.match((await k.adm('/admin/find')).text, /id="name" name="name" maxlength="254"/);
  for (const [name, want] of [['@けん', '@けん'], ['@', '@けん'], ['けん＠', 'けん＠東京'], ['ゆう@', 'ゆう@'], [long, 'けんた']] as const) assert.deepEqual(names((await find(k, { name })).text), [want], name); assert.ok((await find(k, { name: long })).text.includes(page(c.id)));
  for (const name of [long.slice(0, -5) + ',', 'a.very.long.address.of.someone@mail', 'けんた <x@example.test>', 'ｋｅｎ＠ｅｘａｍｐｌｅ']) { const r = await find(k, { name }); assert.equal(r.status, 400, name); assert.match(r.text, /「@」は入れずに/); }
});
test('F15 登録とプロフィールの保存で、見えない文字を取り除く。絵文字と漢字の形は変えない', async () => {
  const k = await kit(), b = await k.person('男性', '\u200bけ\u200dん\u2060\ufe0fた\u3164'), saved = () => ({ ...k.q('SELECT nickname,job,about FROM profiles WHERE user_id=?', b.id)[0] }), save = (x: Record<string, string>) => b.req('/me/edit', { nickname: 'けんた', job: '会社員', about: '', area: '東京都', ...x });
  assert.equal(saved().nickname, 'けんた'); assert.deepEqual(names((await find(k, { name: 'け\u200bんた' })).text), ['けんた']);
  const EMOJI = ['👩\u200d💻', '👩🏽\u200d🚀', '🏳\ufe0f\u200d🌈', '❤\ufe0f\u200d🔥', '👨\u200d👩\u200d👧', '1\ufe0f\u20e3', '🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}', '🇯🇵', '葛\u{e0100}']; for (const x of EMOJI) { await save({ nickname: x.length > 10 ? 'けんた' : x, about: `${x}\n${x}です` }); assert.equal(saved().about, `${x}\n${x}です`); if (x.length <= 10) assert.equal(saved().nickname, x); }
  await save({ nickname: '\u202eけ\u{e0061}んた\ufeff', job: '会\u00ad社員\u200d', about: 'あ\u200bい\r\nう\u2800' }); assert.deepEqual(saved(), { nickname: 'けんた', job: '会社員', about: 'あい\nう' }); for (const nickname of ['\u200b', '\u3164\u200d']) assert.match((await save({ nickname })).text, /入力していないところ/); assert.equal(saved().nickname, 'けんた');
});
test('F16 停止を解ける会員のときだけ、解く画面へのリンクを出す', async () => {
  const k = await kit(), p = await k.person('男性'); await k.adm(page(p.id), { do: 'stop', why: WHY }); const link = `/admin/members/${p.id}`; assert.ok((await k.adm(page(p.id))).text.includes(link)); assert.equal((await k.adm(link)).status, 200);
  k.q('UPDATE users SET suspended_at=0 WHERE id=?', p.id); const r = await k.adm(page(p.id)); assert.equal((await k.adm(link)).status, 404); assert.ok(!r.text.includes(link)); assert.match(r.text, /停止は解けません/);
});
