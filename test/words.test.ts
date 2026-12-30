import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '../src/core/config.ts';
import { checkMessage, checkProfile, KINDS } from '../src/core/moderation.ts';
import { addWord, CONTACTS, NORMAL, removeWord, words } from '../src/core/words.ts';
import { kit } from './kit.ts';

// 公開のリポジトリなので、ここでは害のない言葉だけを使う
type Kit = Awaited<ReturnType<typeof kit>>;
const WORD = '青い風船', KIND = KINDS[2], JSON_ONLY = { accept: 'application/json' };
const act = (k: Kit, todo: string, word: string, more: Record<string, string> = {}) => k.adm('/admin/words', { do: todo, word, kind: KIND, ...more }), list = async (k: Kit) => (await words(k.deps)).map((x) => x[0]), logs = (k: Kit) => k.q("SELECT actor,action,target FROM audit_log WHERE action LIKE 'word_%' ORDER BY seq").map((x) => ({ ...x }));

test('N1 足した言葉は、次の送信からすぐに止まり、消すとすぐに送れる。会員には種類だけを伝え、どの言葉かは伝えない', async () => {
  const k = await kit(), { a, id } = await k.couple(), say = (body: string) => a.req(`/talk/${id}`, { body }, JSON_ONLY), sent = () => k.q('SELECT * FROM messages').length; assert.equal((await say('青い風船を見ました')).status, 200);
  assert.equal((await act(k, 'add', WORD)).to, '/admin/words?ok=add'); const r = await say('青い風船を見ました'); assert.equal(r.status, 400); assert.deepEqual(JSON.parse(r.text), { error: `${KIND}は送れません。` }); assert.equal((await say('青い空を見ました')).status, 200); assert.equal(sent(), 2);
  for (const x of [{ nickname: WORD }, { job: WORD }, { about: `はじめまして\n${WORD}です` }, { about: '青い\n風船です' }]) { const p = await a.req('/me/edit', { nickname: 'あや', job: '会社員', about: '', area: '東京都', ...x }); assert.equal(p.status, 400); assert.match(p.text, new RegExp(`role="status">${KIND}は送れません。</p>`)); }
  assert.equal((await act(k, 'remove', WORD)).to, '/admin/words?ok=remove'); assert.equal((await say('青い風船を見ました')).status, 200); assert.equal(sent(), 3); assert.equal((await a.req('/me/edit', { nickname: WORD, job: '会社員', about: '', area: '東京都' })).to, '/me');
});
test('N2 文字のそろえ方は、もとからある判定と同じ。記号は特別な意味を持たず、そのままの文字として比べる', async () => {
  const k = await kit(), stops = async (t: string) => checkMessage(t, await words(k.deps)) !== null; await act(k, 'add', 'Blue　バルーン'); assert.deepEqual(await list(k), ['blueバルン']);
  for (const t of ['blueバルーン', 'BLUE バルーン', 'ｂｌｕｅ・ﾊﾞﾙｰﾝ', 'きのうblue\nバルーンを']) assert.ok(await stops(t), t); assert.ok(!(await stops('blueの傘')));
  await act(k, 'add', '(青|赤)い傘[a-z]+$'); assert.ok(await stops('これは(青|赤)い傘[a-z]+$です')); for (const t of ['青い傘', '赤い傘abc']) assert.ok(!(await stops(t)), t);
  for (const x of ['"\'; DROP TABLE users; --', '<b>風船</b>', '$[#]\\風船']) { assert.equal((await act(k, 'add', x)).to, '/admin/words?ok=add', x); assert.ok(await stops(x), x); } assert.doesNotMatch((await k.adm('/admin/words')).text, /<b>風船/); assert.equal((await list(k)).length, 5);
});
test('N3 短すぎる言葉、ふつうの会話を止める言葉、重なる言葉は足せない。直接送っても同じ', async () => {
  const k = await kit(), no = async (word: string, why: RegExp, more = {}) => { for (const todo of ['try', 'add']) { const r = await act(k, todo, word, more); assert.equal(r.status, todo === 'add' ? 400 : 200, word); assert.match(r.text, why, word); assert.doesNotMatch(r.text, /この言葉を足す/); } };
  for (const w of ['', ' 　', '。', 'ー', '傘', 'かさ', 'ab', '傘 ']) await no(w, /短すぎて/); for (const w of ['仕事', '写真', 'です', 'ません', '会いたい', 'LINE', '電話', '投資信託']) await no(w, /ふつうの会話の例文が止まる|短すぎて/);
  for (const w of ['了解', 'おやすみ', 'すごい', 'ちょっと', 'わかりました', 'www', 'ｗｗｗ', 'インスタ', 'カカオ', '電話番号', 'https', 'メールアドレス', 'メアド', 'ありがとう', 'こんにちは', 'そうですね', '大丈夫', 'かわいい', '交換', 'QRコード', 'Instagram']) await no(w, /ふつうの会話の例文が止まる/);
  for (const w of ['090', '1000', '10/20', '!!!', '(^^)', '💰💰💰', '090-080']) await no(w, /記号や数字だけ/);
  await no('風'.repeat(LIMITS.wordLength + 1), /長すぎます/); await no('㍿'.repeat(LIMITS.wordLength), /長すぎます/); await no(WORD, /種類を選んでください/, { kind: 'ほかの種類' }); await act(k, 'add', WORD); await no(WORD, /もう「青い風船」で止まる/); await no('大きな青い風船', /もう「青い風船」で止まる/); assert.deepEqual(await list(k), [WORD]); assert.equal(logs(k).length, 1);
  for (let i = 1; i < LIMITS.words; i++) assert.ok(await addWord(k.deps, `むらさきの傘${i}番目`, KIND, 'owner')); await no('みどりの帽子', /200個まで/); assert.equal(await addWord(k.deps, 'みどりの帽子', KIND, 'owner'), false); assert.equal((await list(k)).length, LIMITS.words);
});
test('N4 ふつうの会話の例文は、もとからある判定でも、言葉を足したあとでも止まらない', async () => {
  const k = await kit(), { a, id } = await k.couple(); assert.ok(NORMAL.length >= 60); for (const w of [WORD, 'むらさきの傘', '赤い手帳']) await act(k, 'add', w); const list = await words(k.deps); assert.equal(list.length, 3);
  for (const t of NORMAL) { assert.equal(checkMessage(t, list), null, t); if (!CONTACTS.includes(t)) assert.equal(checkProfile(t, list), null, t); } assert.equal((await a.req(`/talk/${id}`, { body: NORMAL.slice(0, 20).join('\n') })).to, `/talk/${id}`);
});
test('N5 試す画面は、例文ごとの結果と、止まるふつうの会話を見せる。試しただけでは、足さず、例文も残さない', async () => {
  const k = await kit(); await act(k, 'add', '赤い手帳'); const r = await act(k, 'try', WORD, { examples: '青い 風船を売っています\n青い空です\n\n赤い手帳です' }); assert.match(r.text, /止まるのは0個/); assert.match(r.text, /この言葉を足す/); assert.match(r.text, /data-confirm="「青い風船」を足しますか/);
  assert.deepEqual([...r.text.matchAll(/<li><div>(.*?)<\/div><small>(.*?)<\/small>/g)].map((m) => [m[1], m[2]]), [['青い 風船を売っています', '足すと止まります'], ['青い空です', '止まりません'], ['赤い手帳です', 'いまも止まります']]);
  const bad = await act(k, 'try', '写真'); assert.match(bad.text, /写真を送ってくれてありがとう。/); assert.match(bad.text, /止まるのは2個/); assert.deepEqual(await list(k), ['赤い手帳']); assert.equal(logs(k).length, 1); assert.doesNotMatch(JSON.stringify(k.q('SELECT * FROM word_list')) + JSON.stringify(k.q('SELECT * FROM audit_log')), /風船/);
});
test('N6 足した人と消した人、その言葉が操作の記録に1件ずつ残る。同時に押しても重ならない。運営でなければ開けず、足せない', async () => {
  const k = await kit(), a = await k.person('女性'); await Promise.all([1, 2, 3].map(() => addWord(k.deps, WORD, KIND, 'owner'))); await act(k, 'add', '赤い手帳'); assert.deepEqual(await list(k), [WORD, '赤い手帳']);
  await act(k, 'remove', WORD); assert.match(decodeURIComponent((await act(k, 'remove', WORD)).to!), /ほかの人が先に変えました/); assert.deepEqual(await list(k), ['赤い手帳']);
  assert.deepEqual(logs(k), [['word_add', WORD], ['word_add', '赤い手帳'], ['word_remove', WORD]].map(([action, target]) => ({ actor: 'owner', action, target }))); const t = (await k.adm('/admin/log')).text; assert.match(t, /止める言葉を足した/); assert.match(t, /止める言葉を消した<\/b><small>[^<]*、owner、青い風船/);
  assert.equal((await a.req('/admin/words')).status, 404); assert.equal((await a.req('/admin/words', { do: 'add', word: 'みどりの帽子', kind: KIND })).status, 404); assert.deepEqual(await list(k), ['赤い手帳']);
});
/** 足した言葉の一覧を、こわれた中身に置きかえる。null なら行ごと消す */
const spoil = (k: Kit, list: string | null) => (list === null ? k.q('DELETE FROM word_list') : k.q('INSERT OR REPLACE INTO word_list (id,list) VALUES (1,?)', list)), raw = (k: Kit) => k.q('SELECT list FROM word_list')[0]?.list ?? null;
const good = [WORD, KIND, 1], LOST = /一覧を読めません/, SOME = (n: number) => new RegExp(`${n}個は、中身がこわれている`);
test('N7 足した言葉の一覧がこわれても、送信とプロフィールの保存は止まらず、もとからある判定は動く。効いていないことを運営の画面に出す', async () => {
  const k = await kit(), { a, id } = await k.couple(), say = async (body: string) => (await a.req(`/talk/${id}`, { body }, JSON_ONLY)).status, save = async (about: string) => (await a.req('/me/edit', { nickname: 'あや', job: '会社員', about, area: '東京都' })).status, error = console.error; console.error = () => {};
  const works = async (word: number, why: RegExp | null, name: string) => {
    assert.deepEqual([await say('土曜はどうですか'), await say('私は高校生です'), await say(`${WORD}です`), await save('よろしくお願いします'), await save('私は高校生です'), await save(`${WORD}です`)], [200, 400, word, 303, 400, word === 200 ? 303 : 400], name);
    for (const x of ['/admin', '/admin/words']) { const r = await k.adm(x); assert.equal(r.status, 200, name); if (why) assert.match(r.text, why, name); else assert.doesNotMatch(r.text, /効いていません/, name); } k.tick(60_000);
  };
  try {
    await works(200, null, '空'); await act(k, 'add', WORD); await works(400, null, 'ふつう');
    for (const x of [null, '', '[["青い', 'null', '{}', '{"a":["青い風船"]}', '5', '"青い風船"']) { spoil(k, x); await works(200, LOST, String(x)); const t = (await k.adm('/admin/words')).text; assert.doesNotMatch(t, /足した言葉はありません|\d+個<\/h2>/); assert.match(t, /<h2>足した言葉<\/h2>/); }
    const odd = [null, 5, '風船', {}, [], [''], ['', KIND, 1], [' ', KIND, 1], [null, KIND, 1], ['です'], ['です', 'ほかの種類', 1], ['です', KIND], ['です', KIND, 'きのう']]; spoil(k, JSON.stringify([...odd, good])); await works(400, SOME(odd.length), '一部'); assert.deepEqual(await list(k), [WORD]);
    k.q('DROP TABLE word_list'); await works(200, LOST, '表がない'); for (const x of ['add', 'remove', 'try']) assert.match((await act(k, x, WORD)).text, LOST);
  } finally { console.error = error; }
});
test('N8 一覧がこわれている間は、足しても消しても、残っている中身を消さない', async () => {
  const k = await kit(), error = console.error; console.error = () => {};
  try {
    for (const x of [null, '', '[["青い', 'null', '{"a":["青い風船"]}', '5']) { spoil(k, x); for (const todo of ['add', 'remove']) { const r = await act(k, todo, WORD); assert.equal(r.status, 400, String(x)); assert.match(r.text, LOST); } assert.deepEqual([await addWord(k.deps, WORD, KIND, 'owner'), await removeWord(k.deps, WORD, 'owner'), raw(k)], [false, false, x], String(x)); } assert.equal(logs(k).length, 0);
    const odd = [null, 5, '風船', { a: 1 }, [], [''], ['です']]; spoil(k, JSON.stringify([...odd, good])); assert.equal((await act(k, 'add', '赤い手帳')).to, '/admin/words?ok=add'); assert.deepEqual(JSON.parse(raw(k)), [...odd, good, ['赤い手帳', KIND, k.clock.t]]);
    assert.equal((await act(k, 'remove', WORD)).to, '/admin/words?ok=remove'); assert.deepEqual(JSON.parse(raw(k)), [...odd, ['赤い手帳', KIND, k.clock.t]]); assert.equal(logs(k).length, 2);
  } finally { console.error = error; }
});
test('N9 もう届いているメッセージは、あとから言葉が足されても、送り直したときに届いた扱いになる', async () => {
  const k = await kit(), { a, id } = await k.couple(), url = `/talk/${id}`, no = 'x'.repeat(22), f = { body: `${WORD}を見ました`, no }, sent = () => k.q('SELECT * FROM messages').length; assert.equal((await a.req(url, f)).to, url); await act(k, 'add', WORD);
  assert.deepEqual(JSON.parse((await a.req(url, f, JSON_ONLY)).text), { to: url }); assert.equal((await a.req(url, f)).to, url); assert.equal(sent(), 1);
  for (const x of [{ ...f, no: 'y'.repeat(22) }, { ...f, body: `${WORD}です` }, { body: f.body }]) assert.equal((await a.req(url, x, JSON_ONLY)).status, 400); assert.equal(sent(), 1);
});
