import { Hono, type Context } from 'hono';
import type { AppEnv, Deps } from './core/deps.ts';
import { cameFrom, inside } from './core/util.ts';
import { admin } from './routes/admin.tsx';
import { member } from './routes/member.tsx';
import { pub } from './routes/public.tsx';
import { Empty, Page } from './views/ui.tsx';

/** 受け付ける前に断るときの番号 */
export type Refused = 403 | 405 | 413;
/** 使わなかった本文を、ためずに読み捨てる。読み残すと接続ごと切れ、断った理由も次の送信も届かないことがある。max をこえるものは、読むのをやめる */
async function skim({ body, bodyUsed, headers }: Request, max = 10_000_000): Promise<void> {
  if (!body || bodyUsed || Number(headers.get('Content-Length')) > max) return;
  const r = body.getReader(); try { for (let n = 0; n <= max;) { const { done, value } = await r.read(); if (done) return; n += value.byteLength; } await r.cancel(); } catch { /* 送る側が先に切った */ }
}
/** guard は、操作を受け付ける前の確かめ。断るなら番号を返す */
export function createApp(deps: (c: Context) => Deps | Promise<Deps>, guard: (req: Request) => Refused | null = () => null) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    await next(); await skim(c.req.raw);
    const h = c.res.headers;
    h.set('Cache-Control', 'no-store'); // 消えたはずの会話が、端末や中継の機器に残らないようにする
    const cf = c.get('deps')?.human && /^\/login(\/verify)?$/.test(c.req.path) ? ' https://challenges.cloudflare.com' : '';
    h.set('Content-Security-Policy', `default-src 'none'; script-src 'self'${cf};${cf ? ` frame-src${cf};` : ''} style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`);
    h.set('Strict-Transport-Security', 'max-age=31536000'); h.set('Referrer-Policy', 'same-origin'); h.set('X-Content-Type-Options', 'nosniff'); h.set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  });
  /** 断る画面。次にすることを1つだけ示す */
  const message = (c: Context<AppEnv>, status: Refused | 404 | 500, title: string, text: string, to = '/', label = '最初の画面へ') => c.html(<Page title={title}><main class="pad"><Empty title={title} top><p>{text}</p><a class="btn line" href={to}>{label}</a></Empty></main></Page>, status);
  const refused = (c: Context<AppEnv>, status: Refused) => {
    if (status === 413) return message(c, 413, '送る内容が大きすぎます', '前の画面に戻り、画像か文を小さくして、もう一度お試しください。', cameFrom(c, '/'), '前の画面へ');
    if (status === 405) c.header('Allow', 'GET, HEAD, POST');
    return message(c, status, status === 403 ? 'ほかのサイトからは操作できません' : 'この操作はできません', 'このアプリの画面から、もう一度操作してください。');
  };
  app.use('*', async (c, next) => { c.set('deps', await deps(c)); const no = guard(c.req.raw); return no ? refused(c, no) : next(); });
  app.notFound((c) => message(c, 404, 'ページが見つかりません', 'アドレスが変わったか、表示できる期間が過ぎています。'));
  app.onError((e, c) => {
    console.error(`${c.req.method} ${c.req.path.replace(/[\w-]{20,}/g, ':id')} ${e.name}`); // 本文や会員の情報は記録しない
    const title = '処理できませんでした', at = new URL(c.req.url);
    return c.req.method === 'POST' ? message(c, 500, title, '少し時間をおいて、前の画面からもう一度お試しください。', cameFrom(c, '/'), '前の画面へ') : message(c, 500, title, '少し時間をおいて、もう一度開いてください。', inside(at.pathname + at.search, '/'), 'もう一度開く');
  });
  app.route('/', pub); app.route('/admin', admin); app.route('/', member);
  return app;
}
