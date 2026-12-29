import { build } from 'esbuild';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare';
// 手元だけで動かす。アプリは公開版と同じで、メールはこの画面に出し、運営の署名はここで付ける
const port = Number(process.env.PORT ?? 8787), origin = `http://localhost:${port}`, team = 'local', aud = 'local';
mkdirSync('.tmp', { recursive: true });
await build({ entryPoints: ['src/worker.ts'], bundle: true, format: 'esm', target: 'es2022', outfile: '.tmp/worker.mjs', jsx: 'automatic', jsxImportSource: 'hono/jsx', logLevel: 'error', conditions: ['workerd'] });
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'dev' }, enc = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = async () => { const b = `${enc({ alg: 'RS256', kid: 'dev' })}.${enc({ aud: [aud], iss: `https://${team}.cloudflareaccess.com`, exp: Date.now() / 1000 + 60, email: 'owner@example.test' })}`; return `${b}.${Buffer.from(await crypto.subtle.sign(RSA.name, pair.privateKey, Buffer.from(b))).toString('base64url')}`; };
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: true, scriptPath: '.tmp/worker.mjs', compatibilityDate: '2026-12-01', d1Databases: ['DB'], kvNamespaces: ['FILES'],
  bindings: { APP_SECRET: 'local-only-local-only-local-only-local', MAIL_KEY: 'local', MAIL_FROM: 'no-reply@example.test', OPERATOR_EMAIL: 'owner@example.test', ACCESS_TEAM: team, ACCESS_AUD: aud },
  outboundService: async (req) => {
    if (req.url.startsWith('https://api.resend.com/')) { const m = await req.json(); console.log(`\n[メール] ${m.to[0]} ${m.subject}\n${m.text}`); return Response.json({ id: '1' }); }
    return req.url.includes('/cdn-cgi/access/certs') ? Response.json({ keys: [jwk] }) : new Response(null, { status: 502 });
  },
}));
const db = await mf.getD1Database('DB');
await db.batch(readFileSync('migrations/0001_init.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean).map((s) => db.prepare(s)));
setInterval(async () => (await mf.getWorker()).scheduled({ cron: '*/5 * * * *' }), 60_000).unref();
createServer(async (q, r) => {
  if (q.headers.host !== `localhost:${port}`) return r.writeHead(302, { Location: origin + q.url }).end();
  const path = q.url.split('?')[0], file = 'dist/assets' + path;
  if (/^\/app\.(js|css)$/.test(path) && existsSync(file)) return r.writeHead(200, { 'Content-Type': path.endsWith('js') ? 'text/javascript' : 'text/css' }).end(readFileSync(file));
  const parts = []; for await (const c of q) parts.push(c); const body = Buffer.concat(parts), headers = { ...q.headers, 'cf-connecting-ip': '127.0.0.1' }; delete headers.host; delete headers.connection; if (path.startsWith('/admin')) headers['cf-access-jwt-assertion'] = await jwt();
  try { const x = await mf.dispatchFetch(origin + q.url, { method: q.method, headers, body: q.method === 'POST' ? body : undefined, redirect: 'manual' }); r.writeHead(x.status, Object.fromEntries(x.headers)).end(Buffer.from(await x.arrayBuffer())); } catch (e) { console.error(e); r.writeHead(502).end(); }
}).listen(port, '127.0.0.1', () => console.log(`${origin} で動いています。運営の画面は ${origin}/admin です。止めるとデータは消えます。`));
