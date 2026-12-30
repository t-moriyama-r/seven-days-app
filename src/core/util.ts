import type { Context } from 'hono';
import { HOUR } from './config.ts';
import type { Bytes } from './crypto.ts';
export const jstDay = (ms: number) => new Date(ms + 9 * HOUR).toISOString().slice(0, 10);
export const dayLabel = (ms: number) => { const [, m, d] = jstDay(ms).split('-').map(Number); return `${m}月${d}日`; };
export const timeLabel = (ms: number) => new Date(ms + 9 * HOUR).toISOString().slice(11, 16);
export const ageOf = (birthYear: number, now: number) => Number(jstDay(now).slice(0, 4)) - birthYear;
export const pick = <T extends string>(all: readonly T[], v: unknown): T | null => all.find((x) => x === v) ?? null;
/** 送られてきた文。改行をそろえ、前後の空白を取り、長すぎる分は切る */
export const text = (v: unknown, max: number) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);
/** 見えない文字。向きを変える文字や、空白に見えるだけの文字も含む。絵文字をつなぐ U+200D と、絵文字や漢字の形を選ぶ文字は、その役に立っているところだけ残す */
const HIDDEN = new RegExp([
  String.raw`(?![\n\r\t])\p{Cc}|\u2800|(?![\u200d\ufe00-\ufe0f\u{e0020}-\u{e007f}\u{e0100}-\u{e01ef}])\p{Default_Ignorable_Code_Point}`,
  String.raw`(?<!\p{Extended_Pictographic}\ufe0f?\p{Emoji_Modifier}?)\u200d|\u200d(?!\p{Extended_Pictographic})`,
  String.raw`(?<![\p{Emoji}\p{Script=Han}])[\ufe00-\ufe0f\u{e0100}-\u{e01ef}]|(?<!\u{1f3f4}[\u{e0020}-\u{e007e}]*)[\u{e0020}-\u{e007f}]`,
].join('|'), 'gu');
/** プロフィールの文。見えない文字を取り除くので、見たままの名前で探せる */
export const plain = (v: unknown, max: number) => text(String(v ?? '').replace(HIDDEN, ''), max);
export const normalizeEmail = (v: unknown): string | null => {
  const s = String(v ?? '').normalize('NFKC').trim().toLowerCase();
  return s.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(s) ? s : null;
};
/** このサイトの中の場所だけを返す。ほかは other */
export const inside = (v: unknown, other: string) => (typeof v === 'string' && /^\/(?!\/)[\w\-/?=&]*$/.test(v) ? v : other);
/** 操作をした画面の場所 */
export const cameFrom = (c: Context, other: string) => { const at = URL.parse(c.req.header('referer') ?? ''); return inside(at && at.pathname + at.search, other); };
/** 画面の中の仕組みが送ってきたか。そのときは、画面を作り直さず、答えだけを返す */
export const byScript = (c: Context) => c.req.header('accept') === 'application/json';
/** 18歳以上か。書類の生年月日を、日本時間の今日と比べる */
export function isAdult(birth: string, now: number): boolean {
  const [y, m, d] = birth.split('-').map(Number), [ty, tm, td] = jstDay(now).split('-').map(Number);
  return ty! - y! - (tm! * 100 + td! < m! * 100 + d! ? 1 : 0) >= 18;
}
export const validDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
/** JPEGを読み、撮影場所などの記録を取り除いて返す。読めなければ理由の文を返す */
export function cleanJpeg(b: Bytes, max: number): Bytes | string {
  const bad = '画像を読み取れませんでした。', out: Bytes[] = [];
  if (b.length > max) return '画像が大きすぎます。';
  if (b.length < 100 || b[0] !== 0xff || b[1] !== 0xd8) return bad;
  let i = 2, pixels = false; out.push(b.slice(0, 2));
  while (i + 4 <= b.length || (i + 2 <= b.length && b[i + 1] === 0xd9)) {
    if (b[i] !== 0xff) return bad;
    if (b[i + 1] === 0xff) { i++; continue; } // 印の前の詰めもの
    const m = b[i + 1]!;
    if (m === 0xd9) { if (!pixels) return bad; out.push(b.slice(i, i + 2)); return join(out); } // 終わりの印より後ろに付いたものは捨てる
    const len = (b[i + 2]! << 8) | b[i + 3]!; if (len < 2 || i + 2 + len > b.length) return bad;
    // 0xe0:形式 0xe2:色の情報(それだと名乗るものだけ) 0xee:色の並び。ほかの付け足し(撮影場所、機種、コメント)は入れない
    if (!((m >= 0xe1 && m <= 0xef && m !== 0xee && !(m === 0xe2 && isColor(b, i + 4))) || m === 0xfe)) out.push(b.slice(i, i + 2 + len));
    i += 2 + len;
    if (m === 0xda) { const from = i; pixels = true; while (i + 1 < b.length && !(b[i] === 0xff && b[i + 1] !== 0 && b[i + 1] !== 0xff && !(b[i + 1]! >= 0xd0 && b[i + 1]! <= 0xd7))) i++; out.push(b.slice(from, i)); }
  }
  return bad;
}
const isColor = (b: Bytes, at: number) => [...'ICC_PROFILE'].every((x, n) => b[at + n] === x.charCodeAt(0));
function join(list: Bytes[]): Bytes { const r = new Uint8Array(list.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of list) { r.set(x, i); i += x.length; } return r; }
