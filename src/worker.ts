import { createApp, type Refused } from './app.tsx';
import { housekeeping } from './cron.ts';
import { makeDeps, type Env } from './platform.ts';

const MAX_BODY = 1_000_000;
/** ほかのサイトから送られた操作と、大きすぎる送信を断る */
function guard(req: Request): Refused | null {
  if (req.method === 'GET' || req.method === 'HEAD') return null;
  if (req.method !== 'POST') return 405;
  const from = req.headers.get('Origin'); // 付けないブラウザーのときは、Sec-Fetch-Site で見る
  if (from ? from !== new URL(req.url).origin : req.headers.get('Sec-Fetch-Site') !== 'same-origin') return 403;
  const n = Number(req.headers.get('Content-Length') ?? NaN);
  return n <= MAX_BODY ? null : 413;
}
/** 暗号化されていない接続を、https に送る */
function toHttps(req: Request): Response | null {
  const url = new URL(req.url); if (url.protocol !== 'http:' || url.hostname === 'localhost') return null;
  url.protocol = 'https:'; return new Response(null, { status: 308, headers: { Location: url.href } });
}
const app = createApp((c) => makeDeps(c.env as Env), guard);
export default {
  fetch: (req, env, ctx) => toHttps(req) ?? app.fetch(req, env, ctx),
  scheduled: async (_event, env) => housekeeping(await makeDeps(env)),
} satisfies ExportedHandler<Env>;
