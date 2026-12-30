import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { config } from '../core/config.ts';
import type { Card } from '../core/people.ts';
import { ageOf } from '../core/util.ts';
import { leftPercent } from '../week/rules.ts';

const ICONS: Record<string, string> = {
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm4.8 11.3L20.5 20.5', heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.400 12 20 12 20Z',
  talk: 'M4 5.5h16v11H11l-4.5 3.5v-3.5H4z', me: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7.5 8c.6-4 3.6-6 7.5-6s6.900 2 7.500 6', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', x: 'M6 6l12 12M18 6L6 18',
  send: 'M4 12l16-7.500-5 15-3.500-6z', dots: 'M6 12h.010M12 12h.010M18 12h.010', check: 'M5 12.500l4.500 4.500L19 7.500', camera: 'M4 8h3.500L9 5.500h6L16.500 8H20v11H4zM12 16.500a3.300 3.300 0 1 0 0-6.600 3.300 3.300 0 0 0 0 6.600Z',
};
export const Icon = ({ n, fill }: { n: string; fill?: boolean }) => <svg class={fill ? 'ic fill' : 'ic'} viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[n]} /></svg>;
/** すべての画面の土台。先頭の宣言がないと、ブラウザーが昔のサイト向けの並べ方をする */
export const Page = (p: { title?: string; wide?: boolean; cls?: string; children?: Child }) => <>{raw('<!DOCTYPE html>')}
  <html lang="ja">
    <head>
      <meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
      <title>{p.title ? `${p.title} | ${config.serviceName}` : config.serviceName}</title>
      <link rel="stylesheet" href="/app.css" /><script type="module" src="/app.js"></script>
    </head>
    <body class={p.cls ?? ''}><div class={p.wide ? 'admin' : 'app'}>{p.children}</div></body>
  </html></>;
export const Head = (p: { title: Child; back?: string; right?: Child }) => (
  <header class="head"><div>{p.back ? <a class="iconbtn" href={p.back} aria-label="戻る"><Icon n="back" /></a> : null}</div><h1>{p.title}</h1><div>{p.right}</div></header>
);
export const Tabs = (p: { on: string; likes: number; talk: number }) => {
  const t = (href: string, icon: string, label: string, n = 0) => (
    <a href={href} class={p.on === href ? 'on' : ''} aria-current={p.on === href ? 'page' : undefined}><span class="ti"><Icon n={icon} fill={p.on === href} />{n ? <b class="badge">{n > 99 ? '99+' : n}</b> : null}</span>{label}</a>
  );
  return <nav class="tabs" aria-label="メニュー">{t('/search', 'search', 'さがす')}{t('/likes', 'heart', 'いいね', p.likes)}{t('/talk', 'talk', 'チャット', p.talk)}{t('/me', 'me', 'マイページ')}</nav>;
};
export const Flash = ({ text, bad }: { text?: string | null; bad?: boolean }) => (text ? <p class={bad ? 'flash bad' : 'flash'} role="status">{text}</p> : null);
export const Face = ({ id, name, photo }: { id: string; name: string; photo: number | boolean }) => photo ? <img src={`/photo/${id}`} alt={`${name}さんの写真`} /> : (
  <span class="noface" role="img" aria-label="写真なし"><svg viewBox="0 0 24 24"><path d="M12 13a4.2 4.2 0 1 0 0-8.4A4.2 4.2 0 0 0 12 13Zm-8 11c.4-5.500 3.700-8.500 8-8.500s7.600 3 8 8.500z" /></svg></span>
);
/** 残り時間の輪。left は残りのミリ秒。残ったチャットは null */
export const Ring = ({ left, children }: { left: number | null; children?: Child }) => (
  <span class={`ring ${left === null ? 'kept' : left <= 86_400_000 ? 'hot' : ''}`}>
    <svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="28" />{left === null ? null : <circle class="v" cx="30" cy="30" r="28" pathlength="100" stroke-dasharray={`${leftPercent(left).toFixed(1)} 100`} />}</svg>{children}
  </span>
);
export const PersonBody = ({ c, now }: { c: Card; now: number }) => <><b>{c.nickname} {ageOf(c.birth_year, now)}</b><span>{c.area} {c.job}</span>{c.about ? <span class="ab">{c.about}</span> : null}</>;
export const Options = ({ name, all, value, empty }: { name: string; all: readonly string[]; value?: string | null; empty?: string }) => (
  <select name={name} id={name} aria-label={empty} required><option value="">{empty ?? '選んでください'}</option>{all.map((x) => <option value={x} selected={x === value}>{x}</option>)}</select>
);
export const Empty = ({ title, top, children }: { title: string; top?: boolean; children?: Child }) => <div class="empty">{top ? <h1>{title}</h1> : <p><strong>{title}</strong></p>}{children}</div>;
export const LinkRow = ({ href, label, note }: { href: string; label: string; note?: Child }) => <a class="lrow" href={href}><span>{label}</span><small>{note}</small><Icon n="next" /></a>;
export const Prog = ({ on }: { on: number }) => <ol class="prog">{['基本', 'プロフィール', '年齢確認'].map((t, i) => <li class={i < on ? 'done' : i === on ? 'on' : ''}>{t}</li>)}</ol>;
