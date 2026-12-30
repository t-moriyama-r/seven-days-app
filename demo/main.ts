import css from '../public/app.css';
import schema from 'migrations:all';
import { d1, MemoryFiles, type Engine } from '../dev/db-shim.ts';
import { createApp } from '../src/app.tsx';
import { start } from '../src/client/index.ts';
import { DAY, HOUR } from '../src/core/config.ts';
import { Keys, randomId, unb64 } from '../src/core/crypto.ts';
import { beat } from '../src/core/db.ts';
import type { Deps, Mail } from '../src/core/deps.ts';
import { dayLabel, timeLabel } from '../src/core/util.ts';
import { housekeeping } from '../src/cron.ts';
import pics from './pics.json';
import { seed } from './seed.ts';

// 公開版と同じアプリを、サーバーなしで画面の中に立ち上げる試作用の入れ物。時計だけを自由に進められる
declare const initSqlJs: () => Promise<{ Database: new () => any }>;
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!, $$ = <T extends HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];
const sheet = css.replace(/:root/g, ':host').replace(/(^|[}\n])body\{/g, '$1.body{').replace(/100d?vh/g, '100%') + '.body{height:100%}.app,.admin{width:100%;max-width:none}';
let offset = 0, deps: Deps, mails: (Mail & { at: number })[] = [];
const now = () => Date.now() + offset;
function engine(db: any): Engine {
  const cache = new Map<string, any>();
  return { begin: () => db.exec('BEGIN'), commit: () => db.exec('COMMIT'), rollback: () => db.exec('ROLLBACK'), exec(sql, p) {
    let s = cache.get(sql); if (!s) cache.set(sql, (s = db.prepare(sql))); s.reset(); s.bind(/\?\d/.test(sql) ? Object.fromEntries(p.map((v, i) => [`?${i + 1}`, v])) : p);
    const rows: any[] = []; while (s.step()) rows.push(s.getAsObject()); s.reset(); return { rows, changes: db.getRowsModified() };
  } };
}
/** 1人分の画面 */
class Pane {
  token: string | undefined; url: string; stop = () => {}; root: ShadowRoot; app; turn = 0;
  constructor(public key: string, private home: string, private host: HTMLElement) {
    this.url = home; this.root = host.attachShadow({ mode: 'open' });
    this.app = createApp(() => ({ ...deps, session: { read: () => this.token, write: (_c, t) => { this.token = t; }, clear: () => { this.token = undefined; } }, admin: async () => (key === 'admin' ? '運営(試作)' : null) }));
    this.root.addEventListener('click', (e) => { const a = (e.target as Element).closest<HTMLAnchorElement>('a[href]'); if (!a) return; e.preventDefault(); void this.show(a.getAttribute('href')!); });
    this.root.addEventListener('submit', (e) => { e.preventDefault(); const f = e.target as HTMLFormElement, by = (e as SubmitEvent).submitter as HTMLButtonElement | null, d = new FormData(f); if (by?.name) d.append(by.name, by.value); void this.show(f.getAttribute('action')!, d).then(others); });
  }
  req = async (path: string, init?: RequestInit) => this.app.request('https://demo.invalid' + path, init);
  async show(path: string, body?: FormData) {
    const turn = ++this.turn, posted = path; let r = await this.req(path, body ? { method: 'POST', body } : undefined);
    for (let i = 0; i < 6 && r.status >= 300 && r.status < 400; i++) { path = r.headers.get('location')!; r = await this.req(path); }
    const html = await r.text(); if (turn !== this.turn) return; if (!body || path !== posted) this.url = path;
    this.stop(); const doc = new DOMParser().parseFromString(html, 'text/html'), b = document.createElement('div'), st = document.createElement('style'); b.className = 'body ' + doc.body.className; for (const n of [...doc.body.childNodes]) b.appendChild(n);
    for (const i of b.querySelectorAll<HTMLImageElement>('img[src^="/"]')) { const p = i.getAttribute('src')!; i.removeAttribute('src'); void this.req(p).then(async (x) => { if (x.ok) i.src = URL.createObjectURL(await x.blob()); }); }
    st.textContent = sheet; this.root.replaceChildren(); this.root.appendChild(st); this.root.appendChild(b); this.host.scrollTop = 0; this.samples();
    this.stop = start(this.root, { post: async (u, d) => this.req(u, { method: 'POST', body: d, headers: { Accept: 'application/json' } }), get: async (u) => this.req(u), go: (u) => void this.show(u).then(others) });
    if (b.querySelector('.msgs')) requestAnimationFrame(() => { this.host.scrollTop = this.host.scrollHeight; }); bar();
  }
  refresh = () => this.show(this.url);
  reset(token?: string, url = this.home) { this.token = token; this.url = url; }
  /** 手元に画像がなくても試せるように、見本を入れるボタンを出す */
  private samples() {
    for (const [q, b, t] of [['#doc_file', pics.card, '見本の書類を使う'], ['#photo_file', pics.people.cat, '見本の写真を使う']] as const) {
      const i = this.root.querySelector<HTMLInputElement>(q); if (!i) continue; const x = document.createElement('button'), l = i.closest('label')!; x.type = 'button'; x.className = 'btn line wide'; x.style.borderStyle = 'dashed'; x.textContent = `試作用: ${t}`;
      x.onclick = () => { const dt = new DataTransfer(); dt.items.add(new File([unb64(b)], 'sample.jpg', { type: 'image/jpeg' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); }; l.parentElement!.insertBefore(x, l.nextSibling);
    }
  }
}
const panes: Record<string, Pane> = {}; let view = 'two';
/** 片方の操作を、もう片方の画面にも映す。文字を書いている途中の画面は変えない */
const others = async () => { if (view === 'two') for (const p of [panes.misaki!, panes.kenta!]) { const t = p.root.querySelector<HTMLTextAreaElement>('textarea'); if (!t?.value && !p.root.querySelector('dialog')) await p.refresh(); } bar(); };
function bar() {
  $('#now').textContent = `${dayLabel(now())} ${timeLabel(now())}`; $('#mailn').textContent = String(mails.length);
  const c = panes.fresh?.root.querySelector('#code') ? mails.at(-1)?.text.match(/\d{6}/)?.[0] : null; $('#code').hidden = !(view === 'fresh' && c); if (c) $('#code').textContent = `届いたメールの確認コード: ${c}`;
}
async function setView(v: string) {
  view = v; for (const s of $$('[data-pane]')) s.hidden = !s.dataset.pane!.split(' ').includes(v); $$('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  if (v === 'mail') { const u = $('#mails'); u.replaceChildren(); for (const m of [...mails].reverse()) { const a = document.createElement('article'); for (const [t, x] of [['small', `${dayLabel(m.at)} ${timeLabel(m.at)} ${m.to}`], ['h3', m.subject], ['p', m.text]] as const) { const e = document.createElement(t); e.textContent = x; a.appendChild(e); } u.appendChild(a); } if (!mails.length) u.textContent = 'まだメールはありません。時計を進めて残り24時間にすると、お知らせが届きます。'; }
  else if (v !== 'two') await panes[v]!.refresh(); else await others(); bar();
}
const phone = (k: string) => { document.body.dataset.phone = k; $$('[data-phone]').forEach((b) => b.tagName === 'BUTTON' && b.setAttribute('aria-pressed', String(b.dataset.phone === k))); };
async function advance(ms: number) {
  if (ms > 0) for (let left = ms; left > 0; left -= HOUR) { offset += Math.min(left, HOUR); if (left % (6 * HOUR) < HOUR || left <= HOUR) await housekeeping(deps); }
  await deps.db.prepare('UPDATE sessions SET expires_at=?').bind(now() + 14 * DAY).run(); await setView(view);
}
async function boot() {
  const db = new (await initSqlJs()).Database(); db.exec('PRAGMA foreign_keys=ON'); db.exec(schema); offset = 0; mails = [];
  deps = { db: d1(engine(db)), files: new MemoryFiles(() => now()), keys: await Keys.from(randomId(32)), now, session: null as any, admin: async () => null, client: () => 'demo', later: () => {}, operator: 'unei@example.com', mailer: { send: async (m) => { mails.push({ ...m, at: now() }); } } };
  const s = await seed(deps, pics); deps.now = now; mails = []; await beat(deps);
  for (const k of ['misaki', 'kenta']) (panes[k] ??= new Pane(k, '/talk', $('#p-' + k))).reset(s.sessions[k], `/talk/${s.main}`);
  (panes.fresh ??= new Pane('fresh', '/', $('#p-fresh'))).reset(); (panes.admin ??= new Pane('admin', '/admin', $('#p-admin'))).reset(); await setView('two');
}
$$('[data-view]').forEach((b) => (b.onclick = () => void setView(b.dataset.view!)));
$$('button[data-phone]').forEach((b) => (b.onclick = () => phone(b.dataset.phone!)));
$$('[data-go]').forEach((b) => (b.onclick = async () => { b.setAttribute('disabled', ''); await advance(Number(b.dataset.go) * HOUR); b.removeAttribute('disabled'); }));
$('#edge').onclick = async () => { const r = await deps.db.prepare("SELECT m.expires_at AS t FROM matches m JOIN users u ON u.id IN (m.a_id,m.b_id) JOIN sessions s ON s.user_id=u.id WHERE m.ended_at IS NULL AND m.expires_at>? ORDER BY 1 LIMIT 1").bind(now() + 60_000).first<{ t: number }>(); if (r) await advance(r.t - 60_000 - now()); };
$('#reset').onclick = () => void boot();
phone('misaki'); setInterval(bar, 10_000);
boot().then(() => { $('#loading').hidden = true; $('#main').hidden = false; setInterval(() => void beat(deps), 60_000); }).catch((e) => { console.error(e); $('#loading').textContent = '試作版を始められませんでした。ページを読み込み直してください。'; });
