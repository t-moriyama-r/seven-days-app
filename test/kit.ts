import schema from 'migrations:all';
import { d1, MemoryFiles } from '../dev/db-shim.ts';
import { nodeEngine } from '../dev/engine-node.ts';
import { createApp } from '../src/app.tsx';
import { DAY, HOUR } from '../src/core/config.ts';
import { Keys } from '../src/core/crypto.ts';
import type { Deps, Mail } from '../src/core/deps.ts';
import { TERMS } from '../src/core/terms.ts';
import { housekeeping } from '../src/cron.ts';

/** 画像の代わり。JPEGの頭と、画素の始まりの印だけを持つ */
export const jpeg = (marker = 0xdb) => { const b = new Uint8Array(400); b.set([0xff, 0xd8, 0xff, marker, 0, 12, 71, 80, 83, 58, 51, 53, 46, 55, 49, 57, 0xff, 0xda, 0, 2]); b.set([0xff, 0xd9], 398); return new File([b], 'a.jpg', { type: 'image/jpeg' }); };
type Form = Record<string, string | File>;
export async function kit() {
  const e = nodeEngine(schema), mails: Mail[] = [], later: Promise<unknown>[] = [], clock = { t: Date.parse('2027-02-10T03:00:00Z') }, client = { ip: '192.0.2.1' }, files = new MemoryFiles(() => clock.t), keys = await Keys.from('test-secret-test-secret-test-secret');
  let sess: { token?: string } = {}, isAdmin = false;
  const deps: Deps = { client: () => client.ip, later: (_c, work) => void later.push(work), operator: 'owner@example.test', db: d1(e), files, keys, now: () => clock.t, mailer: { send: async (m) => void mails.push(m) }, session: { read: () => sess.token, write: (_c, t) => { sess.token = t; }, clear: () => { delete sess.token; } }, admin: async () => (isAdmin ? 'owner' : null) };
  const app = createApp(() => deps);
  const call = async (path: string, form?: Form, headers: Record<string, string> = {}) => {
    let init: RequestInit = { headers }; if (form) { const f = new FormData(); for (const [k, v] of Object.entries(form)) f.append(k, v as string); init = { method: 'POST', body: f, headers }; }
    const r = await app.request('https://app.test' + path, init), out = { status: r.status, to: r.headers.get('location'), headers: r.headers, text: r.headers.get('content-type')?.startsWith('image/') ? '(画像)' : await r.text() }; await Promise.all(later.splice(0)); return out;
  };
  const q = (sql: string, ...p: any[]) => e.db.prepare(sql).all(...p) as any[];
  class Person {
    s: { token?: string } = {}; id = ''; name = '';
    constructor(public email: string) {}
    async req(path: string, form?: Form, headers?: Record<string, string>) { sess = this.s; isAdmin = false; return call(path, form, headers); }
    async login() { clock.t += 31_000; const r = await this.req('/login', { email: this.email }), ticket = r.text.match(/name="ticket" value="([^"]+)"/)?.[1] ?? '', code = mails.findLast((m) => m.to === this.email)?.text.match(/\d{6}/)?.[0] ?? ''; const v = await this.req('/login/verify', { email: this.email, ticket, code }); this.id = q('SELECT id FROM users WHERE email_hash=?', await keys.hash('email', this.email))[0]?.id; return v; }
  }
  const adm = async (path: string, form?: Form) => { sess = {}; isAdmin = true; const r = await call(path, form); isAdmin = false; return r; };
  const basic = (o: Form = {}): Form => ({ gender: '女性', birth_year: '1996', area: '東京都', single: '1', adult: '1', terms: String(TERMS), keep: '1', check: '1', ...o });
  const approve = async (p: Person, birth = '1996-04-01') => adm(`/admin/age/${q("SELECT id FROM age_checks WHERE user_id=? AND status='pending'", p.id)[0].id}`, { do: 'ok', birth });
  let n = 0;
  async function person(gender: '女性' | '男性', name = `会員${n + 1}`, email = `p${++n}@example.test`) {
    const p = new Person(email); p.name = name; await p.login();
    await p.req('/start/basic', basic({ gender })); await p.req('/start/profile', { nickname: name, job: '会社員', about: 'よろしくお願いします' });
    await p.req('/start/age', { doc_type: '運転免許証', image: jpeg() }); await approve(p); return p;
  }
  /** お互いにいいねを送り、マッチの番号を返す */
  async function match(a: Person, b: Person) { await a.req(`/u/${b.id}/like`, { from: '/search' }); const r = await b.req(`/u/${a.id}/like`, { from: '/search' }); return r.to!.match(/^\/talk\/([^/]+)\/new-match$/)![1]!; }
  async function couple() { const a = await person('女性', 'あや'), b = await person('男性', 'けんた'), id = await match(a, b); return { a, b, id, at: clock.t }; }
  const row = (id: string) => q('SELECT * FROM matches WHERE id=?', id)[0];
  const stat = (k: string) => q('SELECT SUM(n) AS n FROM stats WHERE k=?', k)[0].n ?? 0;
  return { q, mails, clock, client, files, deps, Person, adm, basic, approve, person, match, couple, row, stat, tick: (ms: number) => { clock.t += ms; }, cron: () => housekeeping(deps), DAY, HOUR };
}
export type Kit = Awaited<ReturnType<typeof kit>>;
/** part を含む文で読んだ直後に、1回だけ between を済ませる。読んでから書くまでの間に、ほかの操作が入った場合を作る */
export function afterRead(k: Kit, part: string, between: () => Promise<unknown>) {
  const db = k.deps.db as any, real = db.prepare.bind(db); let done = false; const wait = async (r: unknown) => { if (!done) { done = true; db.prepare = real; await between(); } return r; };
  db.prepare = (q: string) => (q.includes(part) ? { bind: (...p: any[]) => { const s = real(q).bind(...p); return { all: async () => wait(await s.all()), first: async () => wait(await s.first()) }; } } : real(q)); return () => done;
}
