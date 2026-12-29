import { createApp } from './app.tsx';
import { housekeeping } from './cron.ts';
import { makeDeps, type Env } from './platform.ts';

const app = createApp((c) => makeDeps(c.env as Env));
const MAX_BODY = 1_000_000;
/** ほかのサイトから送られた操作と、大きすぎる送信を断る */
function refuse(req: Request): Response | null {
  const url = new URL(req.url);
  if (url.protocol === 'http:' && url.hostname !== 'localhost') { url.protocol = 'https:'; return new Response(null, { status: 308, headers: { Location: url.href } }); }
  if (req.method === 'GET' || req.method === 'HEAD') return null;
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const from = req.headers.get('Origin'); // 付けないブラウザーのときは、Sec-Fetch-Site で見る
  if (from ? from !== url.origin : req.headers.get('Sec-Fetch-Site') !== 'same-origin') return new Response('ほかのサイトからは操作できません。', { status: 403 });
  const n = Number(req.headers.get('Content-Length') ?? NaN);
  return n <= MAX_BODY ? null : new Response('送る内容が大きすぎます。', { status: 413 });
}
export default {
  fetch: (req, env, ctx) => refuse(req) ?? app.fetch(req, env, ctx),
  scheduled: async (_event, env) => housekeeping(await makeDeps(env)),
} satisfies ExportedHandler<Env>;
