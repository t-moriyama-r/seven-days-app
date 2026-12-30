import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { config, LIMITS } from './core/config.ts';
import { Keys, unb64 } from './core/crypto.ts';
import { MailRefused, type Deps, type FileStore } from './core/deps.ts';

// Cloudflare とのつなぎ。アプリの決まりは、ここには書かない
export interface Env {
  DB: D1Database; FILES: KVNamespace; APP_SECRET: string;
  MAIL_KEY?: string; MAIL_FROM?: string; OPERATOR_EMAIL?: string;
  ACCESS_TEAM?: string; ACCESS_AUD?: string;
  TURNSTILE_SITE?: string; TURNSTILE_SECRET?: string;
}
const kv = (ns: KVNamespace): FileStore => ({
  put: (k, b, ttl) => ns.put(k, b, ttl ? { expirationTtl: Math.max(60, ttl) } : {}),
  get: async (k) => { const b = await ns.get(k, 'arrayBuffer'); return b ? new Uint8Array(b) : null; },
  delete: async (ks) => { for (const k of ks) await ns.delete(k); },
});
const COOKIE = '__Host-s', OPT = { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' } as const;
let keys: { secret: string; value: Promise<Keys> } | null = null;

export async function makeDeps(env: Env, now = () => Date.now()): Promise<Deps> {
  if (!env.TURNSTILE_SITE !== !env.TURNSTILE_SECRET) throw new Error('TURNSTILE_SITE と TURNSTILE_SECRET は、両方入れてください'); // 片方だけだと、確かめずに通してしまう
  if (keys?.secret !== env.APP_SECRET) keys = { secret: env.APP_SECRET, value: Keys.from(env.APP_SECRET ?? '') };
  return {
    db: env.DB, files: kv(env.FILES), keys: await keys.value, now, operator: env.OPERATOR_EMAIL ?? null,
    mailer: { send: async (m) => {
      if (!env.MAIL_KEY || !env.MAIL_FROM) throw new Error('メールの設定がありません');
      const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${env.MAIL_KEY}`, 'Content-Type': 'application/json', ...(m.id ? { 'Idempotency-Key': m.id } : {}) }, signal: AbortSignal.timeout(10_000), body: JSON.stringify({ from: `${config.mailFromName} <${env.MAIL_FROM}>`, to: [m.to], subject: m.subject, text: m.text }) });
      if (r.ok) return;
      console.error(`mail status ${r.status}`); // 401や403は、鍵か設定の間違い。アドレスと文は書かない
      // 捨てるのは、中身が原因で断られたものだけ。鍵の間違いや混雑は、あとで送れるのでやり直す
      const refused = [400, 413, 422].includes(r.status) || (r.status === 409 && ((await r.json().catch(() => null)) as { name?: string } | null)?.name === 'invalid_idempotent_request');
      throw new (refused ? MailRefused : Error)(`メールを送れませんでした(${r.status})`);
    } },
    session: { read: (c) => getCookie(c, COOKIE), write: (c, t) => setCookie(c, COOKIE, t, { ...OPT, maxAge: LIMITS.sessionDays * 86400 }), clear: (c) => void deleteCookie(c, COOKIE, OPT) },
    client: (c) => c.req.header('CF-Connecting-IP') ?? 'unknown',
    later: (c, work) => c.executionCtx.waitUntil(work),
    admin: (c) => accessUser(c, env, now()),
    human: env.TURNSTILE_SITE && env.TURNSTILE_SECRET ? { siteKey: env.TURNSTILE_SITE, check: (c, token) => turnstile(c, env.TURNSTILE_SECRET!, token) } : undefined,
  };
}
async function turnstile(c: Context, secret: string, token: string): Promise<boolean> {
  if (!token) return false;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret, response: token, remoteip: c.req.header('CF-Connecting-IP') }) });
    return ((await r.json()) as { success: boolean }).success === true;
  } catch { return false; }
}

// ---- 運営の入口。Cloudflare Access の署名を、アプリの側でも確かめる ----
type Jwk = JsonWebKey & { kid: string };
let certs: { team: string; at: number; list: Jwk[] } | null = null;
async function signingKey(team: string, kid: string, now: number): Promise<Jwk | undefined> {
  const fresh = certs?.team === team && now - certs.at < 3_600_000, hit = fresh ? certs!.list.find((k) => k.kid === kid) : undefined;
  if (hit || (fresh && now - certs!.at < 60_000)) return hit;
  certs = { team, at: now, list: certs?.team === team ? certs.list : [] }; // 取れなくても、1分は取りに行かない
  const r = await fetch(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`); if (!r.ok) return undefined;
  certs.list = ((await r.json()) as { keys: Jwk[] }).keys;
  return certs.list.find((k) => k.kid === kid);
}
export async function accessUser(c: Context, env: Pick<Env, 'ACCESS_TEAM' | 'ACCESS_AUD'>, now: number): Promise<string | null> {
  const token = c.req.header('Cf-Access-Jwt-Assertion'), { ACCESS_TEAM: team, ACCESS_AUD: aud } = env;
  if (!token || !team || !aud) return null;
  try {
    const [h, p, s] = token.split('.') as [string, string, string], json = (x: string) => JSON.parse(new TextDecoder().decode(unb64(x)));
    const head = json(h) as { alg: string; kid: string }, body = json(p) as { aud: string | string[]; iss: string; exp: number; nbf?: number; email?: string };
    if (head.alg !== 'RS256' || body.iss !== `https://${team}.cloudflareaccess.com` || ![body.aud].flat().includes(aud) || !(body.exp * 1000 > now) || (body.nbf ?? 0) * 1000 > now + 60_000 || !body.email) return null;
    const jwk = await signingKey(team, head.kid, now); if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true } as JsonWebKey, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64(s), new TextEncoder().encode(`${h}.${p}`))) ? body.email : null;
  } catch { return null; }
}
