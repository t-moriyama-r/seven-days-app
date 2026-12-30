import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { sessionUser, stageOf } from '../core/auth.ts';
import { ageOf, byScript, cameFrom, cleanJpeg, dayLabel, inside as insideOr, jstDay, pick, plain, text, timeLabel } from '../core/util.ts';
import { closedAreas, DAY, DOC_TYPES, LIMITS, OPEN_AREAS, OUTSIDE, REPORT } from '../core/config.ts';
import { randomId } from '../core/crypto.ts';
import { all, dropFiles, dropped, kept, one, putFile, rateLimit, readFile, run, st, tellOperator, willDropOf } from '../core/db.ts';
import type { AppEnv, C, Deps, User } from '../core/deps.ts';
import { changesSince, TERMS } from '../core/terms.ts';
import { checkMessage, checkProfile } from '../core/moderation.ts';
import { words } from '../core/words.ts';
import { CARD, FROM, keepApart, nextCard, visibleCard, VISIBLE, type Card } from '../core/people.ts';
import { arrived, block, end, endedMatch, endedMatches, leave, like, markRead, matchFor, matchWith, messages, met, myMatches, report, send, unread, type Match, type Msg } from '../week/match.ts';
import { seenAll, setNews } from '../week/news.ts';
import { KEEP_MS, leftLabel, leftPercent, leftShort, WARN_MS } from '../week/rules.ts';
import { Empty, Face, Flash, Head, Icon, LinkRow, Options, Page, PersonBody, Prog, Ring, Tabs } from '../views/ui.tsx';

export const member = new Hono<AppEnv>();
const go = (c: C, to: string) => c.redirect(to, 303);
const gone = (c: C, title = '見つかりません', body = '終わったか、表示できない相手です。') => c.html(<Page title={title}><Head title={title} back="/talk" /><main class="pad"><Empty title={title}><p>{body}</p><a class="btn line" href="/talk">チャットの一覧へ</a></Empty></main></Page>, 404);
/** 登録のあとに規約が変わり、まだ同意し直していない人か。番号が読めないときも、同意していないものとして止める */
const mustAgree = (u: User) => stageOf(u) !== 'basic' && !(u.agreed_terms >= TERMS);
/** 同意し直す前でも使えるところ。通報、ブロック、マッチを終えること、お知らせを止めること */
const SAFETY = /^\/(ended|me\/mail|report\/[^/]+|u\/[^/]+\/report|talk\/[^/]+\/end)$/;
member.use('*', async (c, next) => {
  const u = await sessionUser(c.get('deps'), c.get('deps').session.read(c));
  if (!u) return byScript(c) ? c.json({ error: 'ログインの期限が切れました。画面を開き直して、ログインしてください。' }, 401) : go(c, '/login');
  c.set('user', u);
  const stage = stageOf(u), path = c.req.path;
  if (/^\/(agree|logout|me\/leave)$/.test(path)) return next();
  if (mustAgree(u) && !(stage === 'ready' && SAFETY.test(path))) return askAgain(c);
  // 年齢の確認が済むまでは、登録の続きと退会だけを使える
  if (stage !== 'ready' && !/^\/(home|start\/)/.test(path)) return go(c, '/home');
  return next();
});
const HOME = { basic: '/start/basic', profile: '/start/profile', age: '/start/age', waiting: '/start/status', ready: '/search' } as const;
member.get('/home', (c) => go(c, HOME[stageOf(c.get('user'))]));
member.post('/logout', async (c) => { const d = c.get('deps'); await run(d, 'DELETE FROM sessions WHERE token_hash=?', await d.keys.hash('session', d.session.read(c)!)); d.session.clear(c); return go(c, '/'); });
async function badges(d: Deps, u: User) {
  const likes = (await one<{ n: number }>(d, `SELECT COUNT(*) AS n ${FROM} JOIN likes k ON k.from_id=u.id AND k.to_id=?1 WHERE ${VISIBLE} AND k.created_at>?2 AND NOT EXISTS (SELECT 1 FROM passes x WHERE x.from_id=?1 AND x.to_id=u.id)`, u.id, u.likes_seen_at))!.n;
  return { likes, talk: await unread(d, u.id) };
}

// ---- 規約の同意 ----
const Consents = () => <>
  <label class="agree"><input type="checkbox" name="terms" value={TERMS} required /><span><a href="/terms" target="_blank">利用規約</a>と<a href="/privacy" target="_blank">プライバシーポリシー</a>に同意します。</span></label>
  <label class="agree"><input type="checkbox" name="keep" value="1" required /><span>消えた会話を、通報に備えて運営側で{KEEP_MS / DAY}日残すことに同意します。</span></label>
  <label class="agree"><input type="checkbox" name="check" value="1" required /><span>メッセージを送る前に、禁止の内容がないかを機械で確かめることに同意します。</span></label></>;
const NOT_ALL = 'すべての確認にチェックを入れてください。';
/** 3つとも同意していれば null、足りなければ画面に出す文。開いたままの古い画面から送られた、前の規約への同意は数えない */
const lacks = (f: Record<string, unknown>) => (f.terms && f.terms !== String(TERMS) ? '規約が変わりました。もう一度確かめてください。' : f.terms && f.keep === '1' && f.check === '1' ? null : NOT_ALL);
/** 同意のあとに戻る先。このサイトの中だけ */
const inside = (v: unknown) => insideOr(v, '/home');
/** 規約が変わっていたら、同意の画面へ送る。いた画面を覚えておく */
function askAgain(c: C) {
  const post = c.req.method === 'POST', path = c.req.path;
  if (/^\/talk\/[^/]+\/new$/.test(path)) return c.body(null, 205); // 開いたままの会話は、書きかけの文がなければ読み直す
  const at = new URL(c.req.url), to = `/agree?to=${encodeURIComponent(post ? cameFrom(c, '/home') : inside(at.pathname + at.search))}${post ? '&undone=1' : ''}`;
  return post && (byScript(c) || /^\/(start\/age|me\/photo)$/.test(path)) ? c.json({ to }) : go(c, to); // 画像は、画面の中の仕組みが送ってくる
}
const Danger = () => <p class="note">いま危険を感じているときは、先に110番に電話してください。</p>;
const Agree = (c: C, to: string, error?: string, status: 200 | 400 = 200) => c.html(<Page title="規約が変わりました"><Head title="規約が変わりました" /><main class="pad"><Flash text={error} bad />
  <p>変わったところを読んで、同意すると続けて使えます。</p><ul class="notes">{changesSince(c.get('user').agreed_terms).map((x) => <li>{x}</li>)}</ul>
  <form class="form" method="post" action="/agree"><input type="hidden" name="to" value={to} /><Consents /><button class="btn wide">同意して続ける</button></form>
  <p class="note">この画面で止まっている間も、マッチの7日は進みます。</p>
  {stageOf(c.get('user')) === 'ready' ? <><a class="later" href="/ended">困ったことがあるときは、同意しなくても通報できます</a><Danger />{c.get('user').news ? <a class="later" href="/me/mail">マッチとメッセージのお知らせのメールを止める</a> : null}</> : null}
  <form method="post" action="/logout"><button class="btn line wide">ログアウト</button></form><a class="later" href="/me/leave">同意せずに退会する</a></main></Page>, status);
member.get('/agree', (c) => { const to = inside(c.req.query('to')); return mustAgree(c.get('user')) ? Agree(c, to, c.req.query('undone') ? 'いまの操作は、まだ終わっていません。同意したあとに、もう一度お試しください。' : undefined) : go(c, to); });
member.post('/agree', async (c) => {
  const d = c.get('deps'), u = c.get('user'), f = await c.req.parseBody(), to = inside(f.to); if (!mustAgree(u)) return go(c, to);
  const lack = lacks(f); if (lack) return Agree(c, to, lack, 400);
  await run(d, "UPDATE users SET agreed_terms=?, agreed_at=? WHERE id=? AND status='active'", TERMS, d.now(), u.id); return go(c, to);
});

// ---- 登録 ----
const Basic = (c: C, error?: string) => c.html(<Page title="基本の情報"><Head title="基本の情報" /><main class="pad"><Prog on={0} /><Flash text={error} bad />
  <form class="form" method="post" action="/start/basic">
    <fieldset><legend>性別</legend><div class="pills">{['女性', '男性'].map((x) => <label><input type="radio" name="gender" value={x} required /><span>{x}</span></label>)}</div></fieldset>
    <label for="birth_year">生まれた年(西暦)</label><input id="birth_year" name="birth_year" inputmode="numeric" pattern="\d{4}" maxlength={4} required />
    <label for="area">住んでいる地域</label><Options name="area" all={[...OPEN_AREAS, OUTSIDE]} /><p class="note">会いやすいように、いまは首都圏だけで始めています。</p>
    <label class="agree"><input type="checkbox" name="single" value="1" required /><span>独身です。</span></label>
    <label class="agree"><input type="checkbox" name="adult" value="1" required /><span>18歳以上です。</span></label>
    <Consents /><button class="btn wide">次へ</button></form></main></Page>, error ? 400 : 200);
member.get('/start/basic', (c) => (stageOf(c.get('user')) === 'basic' ? Basic(c) : go(c, '/home')));
member.post('/start/basic', async (c) => {
  const d = c.get('deps'), u = c.get('user'), f = await c.req.parseBody(); if (stageOf(u) !== 'basic') return go(c, '/home');
  const g = f.gender === '女性' ? 'f' : f.gender === '男性' ? 'm' : null, y = Number(f.birth_year), age = ageOf(y, d.now());
  if (f.area === OUTSIDE) return go(c, '/start/outside');
  if (!g || !Number.isInteger(y) || !pick(OPEN_AREAS, f.area)) return Basic(c, '入力していないところがあります。');
  if (age < 18) return Basic(c, '18歳未満の方はこのサイトを利用できません。');
  if (age > 100) return Basic(c, '生まれた年を確かめてください。');
  const lack = lacks(f) ?? (f.single === '1' && f.adult === '1' ? null : NOT_ALL); if (lack) return Basic(c, lack);
  await d.db.batch([st(d, "UPDATE users SET gender=?, birth_year=?, area=?, agreed_at=?, agreed_terms=? WHERE id=? AND status='active' AND gender IS NULL", g, y, String(f.area), d.now(), TERMS, u.id),
    st(d, 'DELETE FROM waitlist WHERE email_hash=(SELECT email_hash FROM users WHERE id=?)', u.id)]); // 登録できたので、知らせる必要がなくなった
  return go(c, '/home');
});
member.get('/start/outside', (c) => (stageOf(c.get('user')) !== 'basic' ? go(c, '/home') : c.html(<Page title="首都圏から始めています"><Head title="首都圏から始めています" back="/start/basic" /><main class="pad">
  <p>マッチしても会いに行けないことを減らすため、いまは{OPEN_AREAS.join('、')}だけで登録できます。</p>
  <form class="form" method="post" action="/start/outside"><label for="area">住んでいる地域</label><Options name="area" all={closedAreas()} /><p class="note">開いたときに1回だけメールで知らせます。地域とメールアドレスだけを残し、いまの登録は消します。</p><button class="btn wide">開いたら知らせてもらう</button></form></main></Page>)));
member.post('/start/outside', async (c) => {
  const d = c.get('deps'), u = c.get('user'), area = pick(closedAreas(), (await c.req.parseBody()).area); if (stageOf(u) !== 'basic') return go(c, '/home');
  if (!area) return go(c, '/start/outside');
  const email = await d.keys.open('email:' + u.id, u.email_enc!), now = d.now();
  // まだ使えて、登録の続きが済んでいないときだけ、待つ人に移す
  const me = "FROM users AS u WHERE u.id=?1 AND u.status='active' AND u.gender IS NULL AND NOT EXISTS (SELECT 1 FROM banned b WHERE b.person_key=u.person_key AND b.until>?2)";
  const r = await d.db.batch([st(d, `INSERT OR REPLACE INTO waitlist (email_hash,person_key,email_enc,area,created_at) SELECT u.email_hash,u.person_key,?3,?4,?2 ${me}`, u.id, now, await d.keys.seal('wait:' + u.email_hash, email), area), st(d, `DELETE ${me}`, u.id, now),
    ...keepApart(d, u.person_key, now + LIMITS.personKeyDays * DAY, 'NOT EXISTS (SELECT 1 FROM users WHERE id=?3)', u.id)]);
  if (!r[0]!.meta.changes) return go(c, '/home');
  d.session.clear(c);
  return c.html(<Page title="受け付けました"><Head title="受け付けました" /><main class="pad"><Empty title="受け付けました"><p>{area}で始めるときに、メールで知らせます。</p><a class="btn line" href="/">最初の画面へ</a></Empty></main></Page>);
});
interface Profile { nickname: string; job: string; about: string }
const ProfileFields = ({ v }: { v: Partial<Profile> }) => <>
  <label for="nickname">ニックネーム(10文字まで)</label><input id="nickname" name="nickname" maxlength={10} value={v.nickname ?? ''} required />
  <label for="job">仕事(12文字まで)</label><input id="job" name="job" maxlength={12} value={v.job ?? ''} placeholder="会社員" required />
  <label for="about">自己紹介(200文字まで)</label><textarea id="about" name="about" maxlength={200} rows={4}>{v.about ?? ''}</textarea></>;
async function saveProfile(c: C): Promise<{ error: string; v: Profile } | null> {
  const f = await c.req.parseBody(), v = { nickname: plain(f.nickname, 10), job: plain(f.job, 12), about: plain(f.about, 200) };
  if (!v.nickname || !v.job) return { error: '入力していないところがあります。', v };
  const error = checkProfile(`${v.nickname}\n${v.job}\n${v.about}`, await words(c.get('deps'))); if (error) return { error, v };
  await run(c.get('deps'), "INSERT INTO profiles (user_id,nickname,job,about) SELECT id,?2,?3,?4 FROM users WHERE id=?1 AND status='active' ON CONFLICT(user_id) DO UPDATE SET nickname=?2, job=?3, about=?4", c.get('user').id, v.nickname, v.job, v.about);
  return null;
}
const StartProfile = (c: C, v: Partial<Profile>, error?: string) => c.html(<Page title="プロフィール"><Head title="プロフィール" /><main class="pad"><Prog on={1} /><Flash text={error} bad /><form class="form" method="post" action="/start/profile"><ProfileFields v={v} /><button class="btn wide">次へ</button></form></main></Page>, error ? 400 : 200);
member.get('/start/profile', (c) => (stageOf(c.get('user')) === 'profile' ? StartProfile(c, {}) : go(c, '/home')));
member.post('/start/profile', async (c) => { if (stageOf(c.get('user')) !== 'profile') return go(c, '/home'); const r = await saveProfile(c); return r ? StartProfile(c, r.v, r.error) : go(c, '/home'); });
member.get('/start/age', async (c) => {
  if (stageOf(c.get('user')) !== 'age') return go(c, '/home');
  const last = await one<{ status: string; reason: string | null }>(c.get('deps'), 'SELECT status,reason FROM age_checks WHERE user_id=? ORDER BY submitted_at DESC LIMIT 1', c.get('user').id);
  return c.html(<Page title="年齢確認"><Head title="年齢確認" /><main class="pad"><Prog on={2} />
    <Flash text={last?.status === 'rejected' ? `確認できませんでした。${last.reason}。もう一度送ってください。` : last?.status === 'expired' ? '時間内に確認できませんでした。もう一度送ってください。' : null} bad />
    <p>18歳以上であることを、運営が書類の画像で確かめます。18歳未満の方は利用できません。</p>
    <div class="docguide"><div><h2>見えるようにする</h2><ul><li>生年月日</li><li>書類の名前</li><li>発行元</li></ul></div><div><h2>黒く塗る</h2><ul><li>氏名、住所</li><li>顔写真</li><li>番号</li></ul></div></div>
    <form class="form" data-mask="/start/age"><label for="doc_type">書類の種類</label><Options name="doc_type" all={DOC_TYPES} />
      <label class="btn line filebtn" for="doc_file"><Icon n="camera" />画像を選ぶ<input type="file" id="doc_file" name="doc_file" accept="image/jpeg,image/png,image/webp" /></label>
      <div class="maskbox" hidden><p class="note">隠すところを指でなぞると、黒く塗れます。塗る前の画像は送りません。</p><canvas></canvas><button type="button" class="btn line small" data-undo>1つ戻す</button></div>
      <p class="flash bad" data-error hidden></p><button class="btn wide" disabled>この画像を送る</button></form>
    <p class="note">画像は確かめたらすぐに消します。長くても72時間で消します。</p></main></Page>);
});
member.post('/start/age', async (c) => {
  const d = c.get('deps'), u = c.get('user'), f = await c.req.parseBody(), type = pick(DOC_TYPES, f.doc_type), img = f.image; const no = (error: string, status: 400 | 429 | 500 = 400) => c.json({ error }, status);
  if (stageOf(u) !== 'age') return c.json({ to: '/home' });
  if (!type) return no('書類の種類を選んでください。'); if (!(img instanceof File)) return no('画像を選んでください。');
  if (!(await rateLimit(d, 'age:' + u.id, 5, 86_400_000))) return no('今日はこれ以上送れません。明日お試しください。', 429);
  const b = cleanJpeg(new Uint8Array(await img.arrayBuffer()), LIMITS.ageImageBytes); if (typeof b === 'string') return no(b);
  const ok = await putFile(d, 'age', b, LIMITS.ageImageHours * 3600, async (key) => { const r = await d.db.batch([st(d, "INSERT INTO age_checks (id,user_id,doc_type,file_key,submitted_at) SELECT ?2,id,?3,?4,?5 FROM users WHERE id=?1 AND status='active'", u.id, key.slice(4), type, key, d.now()), st(d, "UPDATE users SET age_status='pending', seen_at=?2 WHERE id=?1 AND status='active'", u.id, d.now()), kept(d, key)]); return r[0]!.meta.changes === 1; });
  if (ok && (await rateLimit(d, 'tell:age', 1, LIMITS.ageTellHours * 3_600_000))) await tellOperator(d, '年齢確認の画像が届きました。72時間以内に、運営の画面で確かめてください。');
  return ok ? c.json({ to: '/home' }) : no('送れませんでした。もう一度お試しください。', 500);
});
member.get('/start/status', (c) => (stageOf(c.get('user')) !== 'waiting' ? go(c, '/home') : c.html(<Page title="確認中"><Head title="確認中" /><main class="pad"><Empty title="年齢を確認しています"><p>終わったらメールで知らせます。確認が済むまで、ほかの人は表示されません。</p></Empty><form method="post" action="/logout"><button class="btn line wide">ログアウト</button></form><a class="later" href="/me/leave">退会する</a></main></Page>)));

// ---- さがす、いいね ----
const PersonCard = ({ c, now }: { c: Card; now: number }) => <div class="card"><Face id={c.id} name={c.nickname} photo={c.photo} />{c.likes_me ? <em class="liked">いいねが届いています</em> : null}<div class="nm"><PersonBody c={c} now={now} /></div></div>;
const Act = ({ id, from }: { id: string; from: string }) => <div class="act"><form method="post" action={`/u/${id}/pass`}><input type="hidden" name="from" value={from} /><button class="round" aria-label="見送る"><Icon n="x" /></button></form><form method="post" action={`/u/${id}/like`}><input type="hidden" name="from" value={from} /><button class="round y" aria-label="いいねを送る"><Icon n="heart" fill /></button></form></div>;
member.get('/search', async (c) => {
  const d = c.get('deps'), u = c.get('user'), p = await nextCard(d, u.id), passed = p ? 0 : (await one<{ n: number }>(d, 'SELECT COUNT(*) AS n FROM passes WHERE from_id=?', u.id))!.n;
  return c.html(<Page title="さがす" cls="tabbed"><Head title="さがす" right={p ? <a class="iconbtn" href={`/u/${p.id}/report`} aria-label="通報、ブロック"><Icon n="dots" /></a> : null} />
    <main class="find">{c.req.query('e') ? <Flash text={`今日のいいねは${LIMITS.likesPerDay}人までです。日付が変わると、また送れます。`} bad /> : null}
      {p ? <><PersonCard c={p} now={d.now()} /><Act id={p.id} from="/search" /></> : <Empty title="いまは、これで全員です"><p>新しい人が登録すると、ここに出ます。一度マッチした相手は出ません。</p>{passed ? <form method="post" action="/search/again"><button class="btn line">見送った人をもう一度見る</button></form> : null}</Empty>}</main>
    <Tabs on="/search" {...await badges(d, u)} /></Page>);
});
member.post('/search/again', async (c) => { await run(c.get('deps'), 'DELETE FROM passes WHERE from_id=?', c.get('user').id); return go(c, '/search'); });
const from = (v: unknown) => (v === '/likes' ? '/likes' : '/search');
member.post('/u/:id/like', async (c) => {
  const d = c.get('deps'), u = c.get('user'), p = await visibleCard(d, u.id, c.req.param('id')), to = from((await c.req.parseBody()).from); if (!p) return go(c, to);
  const r = await like(d, u, p); if ('error' in r) return go(c, '/search?e=1');
  return go(c, r.matchId ? `/talk/${r.matchId}/new-match` : to);
});
member.post('/u/:id/pass', async (c) => {
  const d = c.get('deps'), u = c.get('user'), p = await visibleCard(d, u.id, c.req.param('id'));
  if (p) await run(d, "INSERT OR IGNORE INTO passes (from_id,to_id) SELECT a.id,b.id FROM users a JOIN users b ON b.id=?2 WHERE a.id=?1 AND a.status='active' AND b.status='active'", u.id, p.id);
  return go(c, from((await c.req.parseBody()).from));
});
member.get('/likes', async (c) => {
  const d = c.get('deps'), u = c.get('user');
  const list = await all<Card>(d, `SELECT ${CARD} ${FROM} JOIN likes k ON k.from_id=u.id AND k.to_id=?1 WHERE ${VISIBLE} AND NOT EXISTS (SELECT 1 FROM passes x WHERE x.from_id=?1 AND x.to_id=u.id) ORDER BY k.created_at DESC LIMIT 50`, u.id);
  await run(d, "UPDATE users SET likes_seen_at=? WHERE id=? AND status='active'", d.now(), u.id);
  return c.html(<Page title="いいね" cls="tabbed"><Head title="届いたいいね" /><main>{list.length ? <ul class="likes">{list.map((p) => <li><PersonCard c={p} now={d.now()} /><Act id={p.id} from="/likes" /></li>)}</ul> : <Empty title="届いたいいねはありません"><p>「さがす」でいいねを送って、待ってみてください。</p></Empty>}</main>
    <Tabs on="/likes" likes={0} talk={await unread(d, u.id)} /></Page>);
});
member.get('/photo/:id', async (c) => {
  const d = c.get('deps'), u = c.get('user'), id = c.req.param('id');
  const ok = id === u.id || (await visibleCard(d, u.id, id)) || (await matchWith(d, u.id, id));
  const f = ok ? await one<{ file_key: string }>(d, `SELECT file_key FROM photos WHERE user_id=?1${id === u.id ? '' : " AND status='approved'"}`, id) : null, b = f && (await readFile(d, f.file_key));
  return b ? c.body(b, 200, { 'Content-Type': 'image/jpeg' }) : c.notFound();
});

// ---- チャット ----
member.get('/talk', async (c) => {
  const d = c.get('deps'), u = c.get('user'), now = d.now(); await seenAll(d, u.id); const list = await myMatches(d, u.id);
  const last = new Map((await all<{ match_id: string; body_enc: string }>(d, `SELECT x.match_id, x.body_enc FROM messages x JOIN matches m ON m.id=x.match_id WHERE (m.a_id=?1 OR m.b_id=?1) AND m.ended_at IS NULL AND x.seq=(SELECT MAX(seq) FROM messages y WHERE y.match_id=m.id)`, u.id)).map((r) => [r.match_id, r.body_enc]));
  const Row = async (m: Match) => { const left = m.expires_at === null ? null : m.expires_at - now, body = last.get(m.id), isNew = m.last_sender !== null && m.last_sender !== u.id && m.last_at > m.read_at;
    return <li><a href={`/talk/${m.id}`} class={isNew ? 'unread' : ''}><Ring left={left}><Face id={m.other} name={m.name} photo={m.photo} /></Ring><span class="tx"><b>{m.name}</b><span>{body ? await d.keys.open('msg:' + m.id, body) : 'マッチしました'}</span></span><em class={left === null ? 'kept' : left <= WARN_MS ? 'hot' : ''}>{left === null ? '残る' : leftShort(left)}</em></a></li>; };
  const a = await Promise.all(list.filter((m) => m.expires_at !== null).map(Row)), b = await Promise.all(list.filter((m) => m.expires_at === null).map(Row));
  return c.html(<Page title="チャット" cls="tabbed"><Head title="チャット" /><main>
    {a.length ? <><h2 class="sec">消えるまで</h2><ul class="talks">{a}</ul></> : null}{b.length ? <><h2 class="sec">会った相手</h2><ul class="talks">{b}</ul></> : null}
    {list.length ? null : <Empty title="マッチはありません"><p>お互いにいいねを送ると、ここに出ます。</p></Empty>}
    <LinkRow href="/ended" label="終わったマッチ" note="30日以内なら通報できます" /></main>
    <Tabs on="/talk" likes={(await badges(d, u)).likes} talk={0} /></Page>);
});
member.get('/talk/:id/new-match', async (c) => {
  const d = c.get('deps'), u = c.get('user'), m = await matchFor(d, u.id, c.req.param('id')); if (!m || !m.expires_at) return go(c, '/talk');
  const mine = await one(d, "SELECT 1 FROM photos WHERE user_id=?", u.id);
  return c.html(<Page title="マッチしました" cls="matched"><main><h1>マッチしました</h1><div class="two"><Face id={u.id} name={u.nickname!} photo={!!mine} /><Face id={m.other} name={m.name} photo={m.photo} /></div><p class="big">{leftLabel(m.expires_at - d.now())}</p><p>{dayLabel(m.expires_at)} {timeLabel(m.expires_at)}に、{m.name}さんとのマッチは消えます。</p><a class="btn wide" href={`/talk/${m.id}`}>メッセージを送る</a><a class="later" href="/search">あとで</a></main></Page>);
});
const MsgItem = ({ m }: { m: Msg }) => <li class={m.mine ? 'mine' : ''} data-seq={m.seq}><p>{m.text}</p><time>{timeLabel(m.at)}</time></li>;
/** 日付の区切りと「会った」の行を、時刻の順に混ぜる */
function lines(ms: Msg[], notes: { at: number; text: string }[], day = '') {
  const out = [], items = [...ms.map((m) => ({ at: m.at, m })), ...notes.map((n) => ({ at: n.at, n }))].sort((a, b) => a.at - b.at);
  for (const x of items) { const k = jstDay(x.at); if (k !== day) out.push(<li class="day" data-day={k}>{dayLabel(x.at)}</li>); day = k; out.push('m' in x ? <MsgItem m={x.m} /> : <li class="day">{x.n.text}</li>); }
  return out;
}
/** 「会った」の進み具合。開いたままの画面が、これの変化で読み直す */
const stateOf = (m: Match) => (m.kept_at ? 'kept' : `${m.my_met ? 1 : 0}${m.other_met ? 1 : 0}`);
/** no は、この画面から送る1通の番号。送れなかったときは同じ番号のままにして、もう一度送っても1通だけ届くようにする */
async function Room(c: C, p: { error?: string; draft?: string; no?: string | null; status?: 400 | 429 } = {}) {
  const d = c.get('deps'), u = c.get('user'), id = c.req.param('id')!, now = d.now(), m = await matchFor(d, u.id, id); if (!m) return gone(c, 'このマッチは終わりました', '7日たったか、どちらかが終えたため、会話は表示できません。');
  const before = Number(c.req.query('before')) || undefined, ms = await messages(d, u.id, id, undefined, before), left = m.expires_at === null ? null : m.expires_at - now;
  if (!before) await markRead(d, u.id, id, ms.at(-1)?.at ?? m.last_at);
  const notes = before ? [] : [...(m.other_met ? [{ at: m.other_met, text: `${m.name}さんが「会った」を押しました` }] : []), ...(m.my_met ? [{ at: m.my_met, text: 'あなたが「会った」を押しました' }] : [])];
  return c.html(<Page title={m.name} cls="room"><Head title={m.name} back="/talk" right={<a class="iconbtn" href={`/talk/${id}/menu`} aria-label="メニュー"><Icon n="dots" /></a>} />
    {left === null ? <div class="count kept"><div><b>このチャットは残ります</b><span>2人とも「会った」を押しました</span></div></div> : (
      <div class={`count ${left <= WARN_MS ? 'hot' : ''}`} data-left={left}><div><b>あと<span data-label>{leftLabel(left)}</span></b><span>{dayLabel(m.expires_at!)} {timeLabel(m.expires_at!)}に消えます</span></div>
        {m.my_met ? <span class="wait">相手を待っています</span> : <form method="post" action={`/talk/${id}/met`} data-confirm={`${m.name}さんと会いましたか。2人とも押すと、このチャットは消えずに残ります。押したことは相手にも見えます。`}><button class="met">会った</button></form>}
        <u><s style={`width:${leftPercent(left).toFixed(1)}%`}></s></u></div>)}
    <main>{ms.length === LIMITS.messagesPerPage ? <a class="older" href={`/talk/${id}?before=${ms[0]!.seq}`}>前のメッセージ</a> : null}<ul class="msgs" data-chat={`/talk/${id}/new`} data-state={stateOf(m)}>{lines(ms, notes)}</ul>{ms.length || before ? null : <p class="first">まだメッセージはありません。会う日を早めに決めるのがおすすめです。</p>}</main>
    <form class="composer" method="post" action={`/talk/${id}`}><input type="hidden" name="no" value={p.no ?? randomId()} /><p class="flash bad" role="alert" data-error hidden={!p.error}>{p.error}</p><textarea name="body" rows={1} maxlength={LIMITS.messageLength} placeholder="メッセージを書く" aria-label="メッセージ" required>{p.draft}</textarea><button class="sendbtn" aria-label="送る"><Icon n="send" fill /></button></form></Page>, p.status ?? 200);
}
member.get('/talk/:id', (c) => Room(c));
member.get('/talk/:id/new', async (c) => {
  const d = c.get('deps'), u = c.get('user'), id = c.req.param('id'), m = await matchFor(d, u.id, id); if (!m) return c.body(null, 410);
  const ms = await messages(d, u.id, id, Number(c.req.query('after')) || 0); if (!ms.length) return c.body(null, (c.req.query('state') ?? stateOf(m)) === stateOf(m) ? 204 : 205);
  await markRead(d, u.id, id, ms.at(-1)!.at); return c.html(<>{lines(ms, [], c.req.query('day'))}</>);
});
member.post('/talk/:id', async (c) => {
  const d = c.get('deps'), u = c.get('user'), id = c.req.param('id'), f = await c.req.parseBody(), body = text(f.body, LIMITS.messageLength), to = `/talk/${id}`, js = byScript(c), sent = () => (js ? c.json({ to }) : go(c, to)); if (!body) return sent();
  const no = typeof f.no === 'string' && /^[\w-]{16,64}$/.test(f.no) ? f.no : null, stop = (error: string, status: 400 | 429) => (js ? c.json({ error }, status) : Room(c, { error, draft: body, no, status }));
  const refuse = async (error: string, status: 400 | 429) => ((await arrived(d, u.id, id, body, no)) ? sent() : stop(error, status)); // もう届いているものの送り直しは、断らない
  const bad = checkMessage(body, await words(d)); if (bad) return refuse(bad, 400);
  if (!(await rateLimit(d, 'msg:' + u.id, 30, 60_000))) return refuse('続けて送りすぎています。1分ほど待って、もう一度送ってください。', 429);
  if (await send(d, u.id, id, body, no)) return sent();
  const title = 'このマッチは終わりました', note = 'メッセージは送られていません。'; return js ? c.json({ error: `${title}。${note}` }, 404) : gone(c, title, note);
});
member.post('/talk/:id/met', async (c) => { await met(c.get('deps'), c.get('user').id, c.req.param('id')); return go(c, `/talk/${c.req.param('id')}`); });
const EndForm = ({ m, children }: { m: Match; children?: Child }) => <form method="post" action={`/talk/${m.id}/end`} data-confirm={`${m.name}さんとのマッチを終えますか。2人の画面から会話が消え、元に戻せません。`}>{children}</form>;
member.get('/talk/:id/menu', async (c) => {
  const m = await matchFor(c.get('deps'), c.get('user').id, c.req.param('id')); if (!m) return gone(c);
  return c.html(<Page title={m.name}><Head title={`${m.name}さん`} back={`/talk/${m.id}`} /><main class="pad"><a class="btn line wide" href={`/report/${m.id}`}>通報する</a>
    <EndForm m={m}><button class="btn line wide">このマッチを終える</button></EndForm><p class="note">どちらかが終えると、相手の画面からも消えます。だれが終えたかは伝えません。</p></main></Page>);
});
member.post('/talk/:id/end', async (c) => { await end(c.get('deps'), c.get('user').id, c.req.param('id')); return go(c, '/talk'); });

// ---- 終わったマッチと通報 ----
member.get('/ended', async (c) => {
  const d = c.get('deps'), u = c.get('user'), now = d.now(), list = await endedMatches(d, u.id), live = mustAgree(u) ? await myMatches(d, u.id) : []; // 同意し直す前はチャットを開けないので、続いている相手もここに出す
  return c.html(<Page title="終わったマッチ"><Head title="終わったマッチ" back="/talk" /><main class="pad">
    {live.length ? <><h2>続いているマッチ</h2><ul class="plain">{live.map((m) => <li><div><b>{m.name}</b></div><div class="actions"><a class="btn line small" href={`/report/${m.id}`}>通報</a><EndForm m={m}><button class="btn line small">終える</button></EndForm></div></li>)}</ul><h2>終わったマッチ</h2></> : null}<p class="note">会話はもう読めません。困ったことがあれば、終わってから30日以内に通報できます。</p>
    {list.length ? <ul class="plain">{list.map((m) => <li><div><b>{m.name}</b><small>{dayLabel(m.ended)}に終了。通報はあと{Math.ceil((m.ended + KEEP_MS - now) / 86_400_000)}日</small></div><a class="btn line small" href={`/report/${m.id}`}>通報</a></li>)}</ul> : <Empty title="終わったマッチはありません" />}</main></Page>);
});
const ReportForm = (c: C, p: { action: string; name: string; talk: boolean; ended: boolean; back: string }, f?: Record<string, unknown>, error?: string, status: 200 | 400 | 429 = 200) => c.html(<Page title="通報"><Head title="通報、ブロック" back={p.back} /><main class="pad"><Flash text={error} bad />
  <form class="form" method="post" action={p.action}><p>{p.name}さんを運営に通報します。だれが通報したかは、相手に伝えません。</p><label for="category">理由</label><Options name="category" all={REPORT} value={pick(REPORT, f?.category)} />
    <label for="detail">くわしい内容(500文字まで、なくてもよい)</label><textarea id="detail" name="detail" rows={4} maxlength={500}>{text(f?.detail, 500)}</textarea>
    {p.talk ? <label class="agree"><input type="checkbox" name="talk" value="1" checked={!f || f.talk === '1'} /><span>会話を添える。運営は、添えた会話だけを読めます。300通をこえるときは、新しい方から300通を添えます。</span></label> : null}
    {p.ended ? null : <label class="agree"><input type="checkbox" name="block" value="1" checked={!f || f.block === '1'} /><span>この相手をブロックする。お互いに二度と出なくなります。</span></label>}
    <button class="btn wide danger">通報する</button></form>
  <Danger /></main></Page>, status);
async function reportPage(c: C, submit: boolean) {
  const d = c.get('deps'), u = c.get('user'), id = c.req.param('id')!, byMatch = c.req.path.startsWith('/report/');
  const live = byMatch ? await matchFor(d, u.id, id) : null, old = byMatch && !live ? await endedMatch(d, u.id, id) : null, card = byMatch ? null : await visibleCard(d, u.id, id);
  const target = live ?? old; if (!target && !card) return gone(c);
  const who = target ? { id: target.other, name: target.name } : { id: card!.id, name: card!.nickname }, p = { action: c.req.path, name: who.name, talk: !!target, ended: !!old, back: old ? '/ended' : live ? `/talk/${id}` : '/search' };
  if (!submit) return ReportForm(c, p);
  const f = await c.req.parseBody(), cat = pick(REPORT, f.category); if (!cat) return ReportForm(c, p, f, '理由を選んでください。', 400);
  if (!(await rateLimit(d, 'report:' + u.id, 10, 86_400_000))) return ReportForm(c, p, f, '今日はこれ以上通報できません。明日、もう一度お試しください。', 429);
  await report(d, u.id, who, target && f.talk === '1' ? id : null, cat, text(f.detail, 500));
  if (f.block === '1' && !old) await block(d, u.id, who.id);
  return c.html(<Page title="受け付けました"><Head title="受け付けました" /><main class="pad"><Empty title="通報を受け付けました"><p>運営が確かめます。</p><a class="btn line" href="/talk">チャットの一覧へ</a></Empty></main></Page>);
}
for (const p of ['/report/:id', '/u/:id/report']) { member.get(p, (c) => reportPage(c, false)); member.post(p, (c) => reportPage(c, true)); }

// ---- マイページ ----
const myPhoto = (c: C) => one<{ status: string }>(c.get('deps'), 'SELECT status FROM photos WHERE user_id=?', c.get('user').id);
const PHOTO: Record<string, string> = { pending: '確認中', approved: '公開中', rejected: '公開できませんでした' };
member.get('/me', async (c) => {
  const d = c.get('deps'), u = c.get('user'), ph = await myPhoto(c);
  return c.html(<Page title="マイページ" cls="tabbed"><Head title="マイページ" /><main><div class="mecard"><span class="ava"><Face id={u.id} name={u.nickname!} photo={!!ph} /></span><div><b>{u.nickname} {ageOf(u.birth_year!, d.now())}</b><small>{u.area}</small></div></div>
    <div class="list"><LinkRow href="/me/edit" label="プロフィール" /><LinkRow href="/me/photo" label="写真" note={ph ? PHOTO[ph.status] : '未登録'} /><LinkRow href="/me/mail" label="メールのお知らせ" note={u.news ? '受け取る' : '止めています'} /><LinkRow href="/ended" label="終わったマッチ" /></div>
    <div class="list"><LinkRow href="/terms" label="利用規約" /><LinkRow href="/privacy" label="プライバシーポリシー" /><LinkRow href="/me/leave" label="退会" /></div><form class="pad" method="post" action="/logout"><button class="btn line wide">ログアウト</button></form></main>
    <Tabs on="/me" {...await badges(d, u)} /></Page>);
});
async function Edit(c: C, v?: Partial<Profile>, error?: string) {
  const d = c.get('deps'), u = c.get('user'); v ??= (await one<Profile>(d, 'SELECT nickname,job,about FROM profiles WHERE user_id=?', u.id)) ?? {};
  return c.html(<Page title="プロフィール"><Head title="プロフィール" back="/me" /><main class="pad"><Flash text={error} bad /><form class="form" method="post" action="/me/edit"><ProfileFields v={v} /><label for="area">住んでいる地域</label><Options name="area" all={OPEN_AREAS} value={u.area} /><p class="note">年齢は生まれた年から数えます。誕生日の前は1つ多く出ます。</p><button class="btn wide">保存する</button></form></main></Page>, error ? 400 : 200);
}
member.get('/me/edit', (c) => Edit(c));
member.post('/me/edit', async (c) => {
  const area = pick(OPEN_AREAS, (await c.req.parseBody()).area); if (!area) return Edit(c, undefined, '地域を選んでください。'); const r = await saveProfile(c); if (r) return Edit(c, r.v, r.error);
  await run(c.get('deps'), "UPDATE users SET area=? WHERE id=? AND status='active'", area, c.get('user').id); return go(c, '/me');
});
member.get('/me/photo', async (c) => { const u = c.get('user'), ph = await myPhoto(c); return c.html(<Page title="写真"><Head title="写真" back="/me" /><main class="pad">{ph ? <div class="nowphoto"><Face id={u.id} name={u.nickname!} photo /><p>{PHOTO[ph.status]}</p></div> : null}
  <form class="form" data-photo="/me/photo"><label class="btn line filebtn" for="photo_file"><Icon n="camera" />写真を選ぶ<input type="file" id="photo_file" accept="image/jpeg,image/png,image/webp" /></label><div class="maskbox" hidden><canvas></canvas></div><p class="flash bad" data-error hidden></p><button class="btn wide" disabled>この写真を送る</button></form><p class="note">運営が確かめてから公開します。撮影した場所などの記録は、送る前に取り除きます。</p></main></Page>); });
member.post('/me/photo', async (c) => {
  const d = c.get('deps'), u = c.get('user'), img = (await c.req.parseBody()).image; if (!(img instanceof File)) return c.json({ error: '写真を選んでください。' }, 400);
  if (!(await rateLimit(d, 'photo:' + u.id, 10, 86_400_000))) return c.json({ error: '今日はこれ以上送れません。明日お試しください。' }, 429);
  const b = cleanJpeg(new Uint8Array(await img.arrayBuffer()), LIMITS.photoBytes); if (typeof b === 'string') return c.json({ error: b }, 400);
  const ok = await putFile(d, 'photo', b, undefined, async (key) => {
    const r = await d.db.batch([willDropOf(d, u.id, false), st(d, "INSERT INTO photos (user_id,file_key,created_at) SELECT id,?2,?3 FROM users WHERE id=?1 AND status='active' ON CONFLICT(user_id) DO UPDATE SET file_key=?2, status='pending', created_at=?3", u.id, key, d.now()), kept(d, key)]);
    if (r[1]!.meta.changes !== 1) return false; await dropFiles(d, dropped(r[0])); return true;
  });
  return ok ? c.json({ to: '/me/photo' }) : c.json({ error: '送れませんでした。もう一度お試しください。' }, 500);
});
member.get('/me/mail', (c) => { const on = !!c.get('user').news; return c.html(<Page title="メールのお知らせ"><Head title="メールのお知らせ" back="/me" /><main class="pad"><p>{on ? '新しいマッチとメッセージを、メールで知らせています。' : '新しいマッチとメッセージのお知らせを、止めています。'}</p>
  <ul class="notes"><li>メッセージのお知らせは、1日1回までです。</li><li>相手の名前と、メッセージの内容は書きません。</li><li>アプリで先に見たときは送りません。込み合う日は、届かないことがあります。</li><li>残り24時間のお知らせと、年齢確認や利用の停止など、大事なお知らせは、止めていても届きます。</li></ul>
  <form method="post" action="/me/mail"><input type="hidden" name="on" value={on ? '0' : '1'} /><button class={`btn wide${on ? ' line' : ''}`}>{on ? 'お知らせを止める' : 'お知らせを受け取る'}</button></form></main></Page>); });
member.post('/me/mail', async (c) => { await setNews(c.get('deps'), c.get('user').id, (await c.req.parseBody()).on === '1'); return go(c, '/me/mail'); });
member.get('/me/leave', (c) => c.html(<Page title="退会"><Head title="退会" back="/home" /><main class="pad"><ul class="notes"><li>すべてのマッチが、相手の画面からもすぐに消えます。</li><li>プロフィール、写真、メールアドレスはすぐに消します。</li><li>会話は、通報に備えて30日だけ残し、そのあと完全に消します。</li><li>1年以内に同じアドレスで登録し直しても、一度マッチした相手は出ません。</li></ul>
  <form method="post" action="/me/leave" data-confirm="退会しますか。元に戻せません。"><button class="btn wide danger">退会する</button></form></main></Page>));
member.post('/me/leave', async (c) => { const d = c.get('deps'); await leave(d, c.get('user').id); d.session.clear(c); return go(c, '/'); });
