import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import axe from 'axe-core';
import puppeteer from 'puppeteer-core';
import { startLocal } from '../scripts/local.mjs';
const WIDTHS = [320, 375, 430], SHOTS = '.tmp/shots', HOUR = 3_600_000, ABOUT = '休みの日は、近所の喫茶店で本を読むか、自転車で川沿いを走っています。'.repeat(6).slice(0, 200);
/** 見出しの抜けは axe では「ほどほど」の扱いなので、名前を挙げて失敗にする */
const HEADINGS = ['page-has-heading-one', 'heading-order', 'empty-heading'];
const empty = () => ({ wide: [], tiny: [], small: new Set(), axe: [] }), found = empty(), errors = [], mails = [], seen = [];
let app, chrome;

/** はみ出しているものと、押すところの大きさを集める。画面の中で動く */
function measure(width) {
  const name = (e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().replace(/\s+/g, '.') : ''}「${(e.getAttribute('aria-label') ?? e.innerText ?? '').trim().slice(0, 20)}」`;
  const shown = (e) => e.checkVisibility({ visibilityProperty: true }), cut = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; };
  const wide = [...document.body.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return shown(e) && r.width && (r.right > width + 0.5 || r.left < -0.5) && !cut(e); }).map(name);
  if (document.documentElement.scrollWidth > width) wide.push(`画面の幅が${document.documentElement.scrollWidth}`);
  // チェックや画像を選ぶところは、まわりの文字も押せる
  const press = new Set([...document.querySelectorAll('a[href],button,select,textarea,summary,input:not([type=hidden])')].filter(shown).map((e) => (/^(checkbox|radio|file)$/.test(e.type) ? e.closest('label') : null) ?? e));
  return { wide, press: [...press].map((e) => { const r = e.getBoundingClientRect(); return { name: name(e), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; }) };
}
/** 幅を1つ決めて確かめ、見つかったものを into に足す */
async function check(g, title, width, into) {
  await g.setViewport({ width, height: 700, isMobile: true, hasTouch: true });
  const at = `${title}(幅${width})`, { wide, press } = await g.evaluate(measure, width);
  into.wide.push(...wide.map((x) => `${at}: ${x}`));
  for (const p of press) { const least = Math.min(p.w, p.h); if (least < 24) into.tiny.push(`${at}: ${p.name} ${p.w}×${p.h}`); else if (least < 44) into.small.add(`${title}: ${p.name} 短い方が${least}px`); }
  if (!(await g.evaluate(() => 'axe' in window))) await g.evaluate(axe.source);
  const bad = await g.evaluate(async (headings) => {
    // このアプリは絵の代わりになる文字を使わない。日本語の文字の形がない機械だと、axe がふつうの文字を絵と取り違えて色を調べないので、見分けを止める
    Object.assign(CanvasRenderingContext2D.prototype, { measureText: () => ({ width: 30 }), getImageData: () => ({ data: new Uint8Array(4).fill(1) }) });
    const r = await window.axe.run(document), line = (v, n) => `${v.id} ${n.target.join(' ')} ${n.any[0]?.message ?? v.help}`;
    // 文字と背景が同じ色だと、axe は「わからない」に入れる。見えない文字なので失敗にする
    const same = r.incomplete.filter((v) => v.id === 'color-contrast').flatMap((v) => v.nodes.filter((n) => n.any.some((x) => x.data?.messageKey === 'equalRatio')).map((n) => line(v, n)));
    return [...r.violations.filter((v) => ['serious', 'critical'].includes(v.impact) || headings.includes(v.id)).flatMap((v) => v.nodes.map((n) => line(v, n))), ...same];
  }, HEADINGS);
  into.axe.push(...bad.map((x) => `${at}: ${x}`));
}
/** いまの画面を3つの幅で確かめて、画像を残す */
async function look(g, title) {
  const no = String(seen.push(title)).padStart(2, '0'); assert.equal(await g.evaluate(() => document.compatMode), 'CSS1Compat', `${title}が、昔のサイト向けの並べ方で表示されています`);
  for (const width of WIDTHS) { await check(g, `${no} ${title}`, width, found); await g.screenshot({ path: `${SHOTS}/${no}-${title}-${width}.png`, fullPage: true }); }
}
/** 読み上げソフトが読む名前で探す。名前がなければ、ここで止まる */
const named = (g, name) => g.waitForSelector(`aria/${name}`, { visible: true, timeout: 5000 });
const press = async (g, name) => (await named(g, name)).click();
const next = (g, name) => Promise.all([g.waitForNavigation({ timeout: 10_000 }), press(g, name)]);
const fill = async (g, form) => { for (const [k, v] of Object.entries(form)) { const e = await named(g, k); if (await e.evaluate((x) => x.tagName === 'SELECT')) { await e.select(v); continue; } await e.evaluate((x) => { x.value = ''; }); await e.type(v); } };
const nextOn = (g, css) => Promise.all([g.waitForNavigation({ timeout: 10_000 }), g.click(css)]);
const open = (g, path) => g.goto(app.origin + path);
const has = async (g, re) => assert.match(await g.evaluate(() => document.body.innerText), re);
async function person() {
  const g = await (await chrome.createBrowserContext()).newPage(); await g.setViewport({ width: 375, height: 700, isMobile: true, hasTouch: true });
  g.on('pageerror', (e) => errors.push(`${g.url()} ${e.message}`)); g.on('console', (m) => { if (m.type() === 'error' && !/status of (400|404)/.test(m.text())) errors.push(`${g.url()} ${m.text()}`); });
  return g;
}
async function login(g, email, before) {
  await open(g, '/'); if (before) await look(g, '最初の画面'); await next(g, '登録、ログイン'); if (before) await look(g, 'ログイン');
  await fill(g, { メールアドレス: email }); await next(g, '確認コードを送る');
  if (before) { await look(g, '確認コード'); await fill(g, { '確認コード(6桁)': 'abcdef' }); await next(g, '進む'); await look(g, '確認コードの間違い'); }
  await fill(g, { '確認コード(6桁)': mails.findLast((m) => m.to[0] === email).text.match(/\d{6}/)[0] }); await next(g, '進む');
}
const CONSENTS = ['利用規約とプライバシーポリシーに同意します。', '消えた会話を、通報に備えて運営側で30日残すことに同意します。', 'メッセージを送る前に、禁止の内容がないかを機械で確かめることに同意します。'];
async function basic(g, gender, area = '東京都') {
  await press(g, gender); await fill(g, { '生まれた年(西暦)': '1996', 住んでいる地域: area });
  for (const x of ['独身です。', '18歳以上です。', ...CONSENTS]) await press(g, x);
}
async function join(g, email, name, gender, shots) {
  const see = (t) => (shots ? look(g, t) : null);
  await login(g, email, shots); await see('基本の情報'); await basic(g, gender); await next(g, '次へ');
  await see('プロフィールの登録');
  if (shots) { await fill(g, { 'ニックネーム(10文字まで)': name, '仕事(12文字まで)': '会社員', '自己紹介(200文字まで)': 'https://example.com' }); await next(g, '次へ'); await look(g, 'プロフィールの間違い'); }
  await fill(g, { 'ニックネーム(10文字まで)': name, '仕事(12文字まで)': 'インテリアデザイナー見習', '自己紹介(200文字まで)': ABOUT }); await next(g, '次へ');
  await see('年齢確認'); await fill(g, { 書類の種類: '運転免許証' }); await (await g.$('#doc_file')).uploadFile('.tmp/card.jpg'); const cv = await g.waitForSelector('canvas', { visible: true });
  await cv.scrollIntoView(); const r = await cv.boundingBox(); await g.mouse.move(r.x + 20, r.y + 20); await g.mouse.down(); await g.mouse.move(r.x + 150, r.y + 60, { steps: 3 }); await g.mouse.up();
  await see('年齢確認の画像'); await next(g, 'この画像を送る'); await see('年齢の確認中');
}
before(async () => {
  mkdirSync(SHOTS, { recursive: true }); const pics = JSON.parse(readFileSync('demo/pics.json', 'utf8')); // 架空の書類と人の絵
  for (const [f, b] of [['card', pics.card], ['face', Object.values(pics.people)[0]]]) writeFileSync(`.tmp/${f}.jpg`, Buffer.from(b, 'base64'));
  app = await startLocal({ port: 0, onMail: (m) => mails.push(m) });
  chrome = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-proxy-server', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])] });
});
after(async () => {
  writeFileSync(`${SHOTS}/small-buttons.txt`, [...found.small].join('\n') + '\n');
  await chrome?.close(); await app?.stop();
});
const none = (list) => assert.ok(!list.length, `${list.length}件\n${list.join('\n')}`);
/** 途中で止まったときに、見ていない画面を「問題なし」にしない */
const all = () => assert.equal(seen.at(-1), '運営の操作の記録', `最後の画面まで進んでいません(${seen.length}枚目「${seen.at(-1)}」まで)`);

test('B1 登録からマッチ、メッセージ、「会った」までを、読み上げの名前を手がかりに進められる', { timeout: 240_000 }, async () => {
  const [a, b, out, admin] = [await person(), await person(), await person(), await person()];
  await join(a, 'a@example.test', 'さくらもちだいすきこ', '女性', true); await join(b, 'b@example.test', 'けんた', '男性', false);
  // 首都圏の外の人
  await login(out, 'c@example.test'); await basic(out, '男性', 'ほかの地域'); await next(out, '次へ'); await look(out, '首都圏の外'); await fill(out, { 住んでいる地域: '関西' }); await next(out, '開いたら知らせてもらう'); await look(out, '待つ人の受け付け');
  // 運営が年齢を確かめる
  await open(admin, '/admin'); await look(admin, '運営のはじめ'); await open(admin, '/admin/age'); await look(admin, '運営の年齢確認');
  for (let i = 0; i < 2; i++) { await (await named(admin, '書類の生年月日')).evaluate((x) => { x.value = '1996-04-01'; }); await next(admin, '確認できた'); }
  // 写真
  await open(b, '/me/photo'); await look(b, '写真'); await (await b.$('#photo_file')).uploadFile('.tmp/face.jpg'); await b.waitForSelector('canvas', { visible: true }); await look(b, '写真を選んだところ'); await next(b, 'この写真を送る');
  await open(admin, '/admin/photos'); await look(admin, '運営の写真'); await next(admin, '公開する');
  // さがす、いいね、マッチ
  await open(b, '/likes'); await look(b, 'いいねがない'); await open(b, '/talk'); await look(b, 'マッチがない');
  await open(a, '/home'); await look(a, 'さがす'); await next(a, 'いいねを送る'); await look(a, 'さがす相手がいない');
  await open(b, '/search'); await look(b, 'さがす、写真なし'); await next(b, '通報、ブロック'); await look(b, 'さがすからの通報');
  await open(b, '/likes'); await look(b, '届いたいいね'); await next(b, 'いいねを送る'); await look(b, 'マッチしました');
  // 会話。切れ目のない長い文字も混ぜる
  await next(b, 'メッセージを送る'); await look(b, 'まだ話していないチャット'); await fill(b, { メッセージ: 'はじめまして。土曜の午後、どこかでお茶しませんか。' }); await next(b, '送る');
  await open(a, '/talk'); await look(a, 'チャットの一覧'); await nextOn(a, '.talks a'); await has(a, /お茶しませんか/); await fill(a, { メッセージ: `ここはどうですか。https://example.test/${'a'.repeat(120)}` }); await next(a, '送る'); await look(a, 'チャット');
  await fill(a, { メッセージ: '必ず儲かる話を紹介します' }); await next(a, '送る'); await look(a, '送れない文');
  await press(a, '会った'); await look(a, '「会った」の確認'); await next(a, '進む'); await look(a, '1人だけ「会った」');
  await app.db.prepare('UPDATE matches SET expires_at=?').bind(Date.now() + 5 * HOUR).run();
  await open(b, '/talk'); await look(b, 'チャットの一覧、残りわずか'); await nextOn(b, '.talks a'); await look(b, 'チャット、残りわずか'); await press(b, '会った'); await next(b, '進む'); await has(b, /このチャットは残ります/); await look(b, '残ったチャット'); await open(b, '/talk'); await look(b, 'チャットの一覧、会った相手');
  // 規約が変わったとき。同意し直す前でも通報できる
  await app.db.prepare("UPDATE users SET agreed_terms=0 WHERE gender='f'").run(); await open(a, '/talk'); await look(a, '規約の同意し直し'); await next(a, '困ったことがあるときは、同意しなくても通報できます'); await look(a, '同意の前の通報');
  await open(a, '/talk'); for (const x of CONSENTS) await press(a, x); await next(a, '同意して続ける'); await look(a, 'チャットの一覧、同意のあと');
  // 終わったマッチと通報
  await nextOn(b, '.talks a'); const room = b.url(); await next(b, 'メニュー'); await look(b, 'チャットのメニュー'); await next(b, '通報する'); await look(b, '通報'); await b.goto(room + '/menu'); await press(b, 'このマッチを終える'); await next(b, '進む');
  await a.goto(room); await look(a, '終わったチャット'); await open(a, '/ended'); await look(a, '終わったマッチ'); await next(a, '通報'); await fill(a, { 理由: 'しつこい、こわい、失礼', 'くわしい内容(500文字まで、なくてもよい)': ABOUT }); await look(a, '終わったマッチの通報'); await next(a, '通報する'); await look(a, '通報の受け付け');
  await open(admin, '/admin/reports'); await look(admin, '運営の通報'); await next(admin, '確かめる'); await look(admin, '運営の通報の中身');
  // そのほか
  for (const [path, title] of [['/terms', '利用規約'], ['/privacy', 'プライバシーポリシー'], ['/nothing', 'ないページ'], ['/me', 'マイページ'], ['/me/edit', 'プロフィールの変更'], ['/me/leave', '退会']]) { await open(b, path); await look(b, title); }
  // 停止、停止を解く、操作の記録
  await open(admin, '/admin/members'); await look(admin, '運営の止めている会員、いない'); await open(admin, '/admin/reports'); await next(admin, '確かめる'); await fill(admin, { 本人に知らせる理由: '勧誘や営業をしたため' }); await next(admin, 'この会員を止める');
  await open(admin, '/admin/members'); await look(admin, '運営の止めている会員'); await next(admin, '停止を解く'); await look(admin, '運営の停止を解く画面'); await fill(admin, { 停止を解く理由: '申し出を確かめ、間違いと分かったため' }); await press(admin, '停止を解く'); await look(admin, '運営の停止を解く確認'); await next(admin, '進む'); await has(admin, /停止を解きました/);
  await open(admin, '/admin/log'); await has(admin, /理由: 申し出を確かめ/); await look(admin, '運営の操作の記録');
  assert.deepEqual(errors, []);
});
test('B2 幅320、375、430の画面で、横にはみ出さない', () => { none(found.wide); all(); });
test('B3 押すところは、どれも縦横24px以上ある', () => { none(found.tiny); all(); });
test('B4 読みにくい色、名前のないボタン、見出しの抜けがない', () => { none(found.axe); all(); });
test('B5 わざと崩した画面を、この検査が見つける', async () => {
  const g = await person(), r = empty();
  await g.setContent('<html lang="ja"><meta name="viewport" content="width=device-width,initial-scale=1"><title>崩れ</title><main><h3>見出し</h3><div style="width:500px">幅</div><button style="width:20px;height:20px;padding:0"></button><p style="color:#bbb">薄い</p><p style="color:#fff">見えない</p></main>'); await check(g, '崩した画面', 320, r);
  assert.equal(r.wide.length, 2); assert.equal(r.tiny.length, 1); for (const x of ['button-name', 'color-contrast p:nth-child(4)', 'color-contrast p:nth-child(5)', 'page-has-heading-one']) assert.ok(r.axe.some((y) => y.includes(x)), `${x} を見つけられません\n${r.axe.join('\n')}`);
});
