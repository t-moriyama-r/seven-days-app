import { Hono, type Context } from 'hono';
import type { AppEnv, Deps } from './core/deps.ts';
import { admin } from './routes/admin.tsx';
import { member } from './routes/member.tsx';
import { pub } from './routes/public.tsx';
import { Empty, Page } from './views/ui.tsx';

export function createApp(deps: (c: Context) => Deps | Promise<Deps>) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('deps', await deps(c));
    await next();
    const h = c.res.headers;
    h.set('Cache-Control', 'no-store'); // 消えたはずの会話が、端末や中継の機器に残らないようにする
    const cf = c.get('deps').human && /^\/login(\/verify)?$/.test(c.req.path) ? ' https://challenges.cloudflare.com' : '';
    h.set('Content-Security-Policy', `default-src 'none'; script-src 'self'${cf};${cf ? ` frame-src${cf};` : ''} style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`);
    h.set('Strict-Transport-Security', 'max-age=31536000'); h.set('Referrer-Policy', 'same-origin'); h.set('X-Content-Type-Options', 'nosniff'); h.set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  });
  const message = (c: Context<AppEnv>, title: string, text: string, status: 404 | 500) => c.html(<Page title={title}><main class="pad"><Empty title={title} top><p>{text}</p><a class="btn line" href="/">最初の画面へ</a></Empty></main></Page>, status);
  app.notFound((c) => message(c, 'ページが見つかりません', 'アドレスが変わったか、表示できる期間が過ぎています。', 404));
  app.onError((e, c) => { console.error(`${c.req.method} ${c.req.path.replace(/[\w-]{20,}/g, ':id')} ${e.name}`); return c.get('deps') ? message(c, '処理できませんでした', '少し時間をおいて、もう一度お試しください。', 500) : c.text('error', 500); }); // 本文や会員の情報は記録しない
  app.route('/', pub); app.route('/admin', admin); app.route('/', member);
  return app;
}
