import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { issueCode, sessionUser, startSession, verifyCode } from '../core/auth.ts';
import { config, OPEN_AREAS } from '../core/config.ts';
import { rateLimit } from '../core/db.ts';
import type { AppEnv, C } from '../core/deps.ts';
import { normalizeEmail } from '../core/util.ts';
import { Flash, Head, Page } from '../views/ui.tsx';

export const pub = new Hono<AppEnv>();
pub.get('/', async (c) => {
  if (await sessionUser(c.get('deps'), c.get('deps').session.read(c))) return c.redirect('/home', 303);
  return c.html(
    <Page cls="lp">
      <section class="hero"><p class="mark">{config.serviceName}</p><h1><span>マッチは、</span><span>7日で消えます。</span></h1><p>会いたい人とだけ、早めに会うためのアプリです。</p>
        <a class="btn" href="/login">登録、ログイン</a><small>18歳未満の方はこのサイトを利用できません。</small></section>
      <section class="pad"><ol class="how">
        <li><b>マッチから7日</b><span>残り時間は2人とも見えます。止めることも延ばすこともできません。</span></li>
        <li><b>会えたら残る</b><span>2人とも「会った」を押すと、チャットが残ります。連絡先の交換も自由です。</span></li>
        <li><b>会わなければ消える</b><span>マッチも会話も画面から消え、同じ相手は二度と出てきません。</span></li>
      </ol><p class="note">独身の方向けです。いまは{OPEN_AREAS.join('、')}で登録できます。年齢は書類で確かめます。</p></section>
      <footer class="foot"><a href="/terms">利用規約</a><a href="/privacy">プライバシーポリシー</a></footer>
    </Page>);
});
const Login = (c: C, p: { email?: string; ticket?: string; error?: string }, status: 200 | 400 | 429 | 503 = 200) => c.html(
  <Page title="ログイン"><Head title="登録、ログイン" back="/" /><main class="pad">
    <Flash text={p.error} bad />
    {p.ticket ? (
      <form class="form" method="post" action="/login/verify"><p>{p.email} に確認コードを送りました。10分以内に入力してください。</p>
        <input type="hidden" name="email" value={p.email} /><input type="hidden" name="ticket" value={p.ticket} />
        <label for="code">確認コード(6桁)</label><input class="codebox" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength={6} required />
        <button class="btn wide">進む</button></form>
    ) : (
      <form class="form" method="post" action="/login"><label for="email">メールアドレス</label><input id="email" name="email" type="email" autocomplete="email" value={p.email ?? ''} required />
        <p class="note">届いた6桁のコードを入力します。パスワードはありません。</p>{c.get('deps').human ? <><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script><div class="cf-turnstile" data-sitekey={c.get('deps').human!.siteKey} data-language="ja"></div></> : null}<button class="btn wide">確認コードを送る</button></form>
    )}
  </main></Page>, status);
pub.get('/login', (c) => Login(c, {}));
pub.post('/login', async (c) => {
  const d = c.get('deps'), f = await c.req.parseBody(), email = normalizeEmail(f.email);
  if (!email) return Login(c, { email: String(f.email ?? ''), error: 'メールアドレスの形を確かめてください。' }, 400);
  if (d.human && !(await d.human.check(c, String(f['cf-turnstile-response'] ?? '')))) return Login(c, { email, error: '人の操作かどうかを確かめられませんでした。もう一度お試しください。' }, 400);
  const h = await d.keys.hash('email', email);
  const who = await d.keys.hash('client', d.client(c));
  if (!(await rateLimit(d, `code30:${who}:${h}`, 1, 30_000)) || !(await rateLimit(d, 'codeclient:' + who, 60, 86_400_000)) || !(await rateLimit(d, `code10:${who}:${h}`, 10, 86_400_000)) || !(await rateLimit(d, 'codeday:' + h, 50, 86_400_000))) return Login(c, { email, error: '少し待ってから、もう一度お試しください。' }, 429);
  const ticket = await issueCode(d, email);
  return ticket ? Login(c, { email, ticket }) : Login(c, { email, error: 'メールを送れませんでした。アドレスを確かめて、少し待ってから、もう一度お試しください。' }, 503);
});
pub.post('/login/verify', async (c) => {
  const d = c.get('deps'), f = await c.req.parseBody(), email = normalizeEmail(f.email), ticket = String(f.ticket ?? '');
  if (!email) return Login(c, {}, 400);
  const r = await verifyCode(d, email, String(f.code ?? '').normalize('NFKC').trim(), ticket);
  if (typeof r === 'string') return Login(c, { email, ticket, error: r }, 400);
  d.session.write(c, await startSession(d, r.id));
  return c.redirect('/home', 303);
});
const Doc = (c: C, title: string, body: Child) => c.html(<Page title={title}><Head title={title} back="/" /><main class="pad doc"><p class="flash">公開前の下書きです。公開の前に専門家の確認を受けます。</p>{body}</main></Page>);
pub.get('/terms', (c) => Doc(c, '利用規約', <ul>
  <li>18歳以上の独身の方だけが利用できます。</li><li>マッチは、できた時刻からちょうど7日で消えます。延長も復元もできません。</li><li>2人とも「会った」を押したチャットは、どちらかが終えるまで残ります。</li>
  <li>お金と引きかえに会う話、勧誘、営業、18歳未満に関わる内容は禁止です。</li><li>違反があれば利用を止めます。</li></ul>));
pub.get('/privacy', (c) => Doc(c, 'プライバシーポリシー', <ul>
  <li>氏名、住所、電話番号、位置情報は受け取りません。</li><li>書類の画像は、年齢を確かめたらすぐに消します。長くても72時間で消します。</li>
  <li>消えたマッチの会話は、会ったあとの被害の通報に備えて、暗号化して30日残します。運営が読めるのは、通報に添えられた会話だけです。30日たつと完全に消します。通報に添えられた会話は、対応が終わってから90日で消します。</li>
  <li>退会すると、メールアドレス、生まれた年、プロフィール、写真はすぐに消えます。会話と、マッチした相手の一覧に出るニックネームは、通報に備えて30日残します。同じ相手にまた出ないように、元のアドレスに戻せない照合用の値だけを1年残します。1年以内に同じアドレスで登録し直すと、使っている間は残します。</li>
  <li>運営が利用を止めた会員の情報は、90日で消します。18歳未満と分かったときは、退会と同じように、すぐに消します。同じアドレスで登録し直せないように、照合用の値だけを1年残します。</li>
  <li>首都圏の外で待つ方は、地域とメールアドレスだけを受け取り、開いたことを知らせるためだけに使います。同じアドレスで登録するか退会すると消えます。</li>
  <li>通報の記録には、相手のニックネームも残ります。対応が終わってから90日で消します。</li>
  <li>登録の途中で30日使わなかったときは、入力した情報を消します。</li></ul>));
