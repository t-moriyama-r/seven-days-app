import type { Context } from 'hono';
import type { Bytes, Keys } from './crypto.ts';
export interface FileStore { put(key: string, bytes: Bytes, ttlSec?: number): Promise<void>; get(key: string): Promise<Bytes | null>; delete(keys: string[]): Promise<void> }
/** id が同じものは、2回頼んでも1回だけ届く */
export interface Mail { id?: string; to: string; subject: string; text: string }
/** 中身が原因で、メール会社に断られた。やり直しても変わらない */
export class MailRefused extends Error {}
export interface Deps {
  db: D1Database; files: FileStore; keys: Keys;
  mailer: { send(mail: Mail): Promise<void> };
  /** ログイン状態の持ち方。公開版ではCookieにする */
  session: { read(c: Context): string | undefined; write(c: Context, token: string): void; clear(c: Context): void };
  /** 頼んできた端末の見分け。公開版では接続元のアドレスから作り、照合用の値だけを短い間持つ */
  client(c: Context): string;
  /** 通報と年齢確認が届いたときに知らせる、運営のアドレス */
  operator: string | null;
  /** 運営者なら記録に残す名前、違えば null */
  admin(c: Context): Promise<string | null>;
  /** ログインの前に、人が操作しているかを確かめる仕組み。設定がなければ使わない */
  human?: { siteKey: string; check(c: Context, token: string): Promise<boolean> };
  /** 返事をしたあとも続けたい仕事。返事はこれを待たない */
  later(c: Context, work: Promise<unknown>): void;
  /** サーバーの時計。7日の期限は、必ずこれで数える */
  now(): number;
}
export interface User {
  id: string; person_key: string; email_hash: string | null; email_enc: string | null; gender: 'f' | 'm' | null; birth_year: number | null; area: string | null;
  status: 'active' | 'suspended' | 'left'; age_status: 'none' | 'pending' | 'approved' | 'rejected'; likes_seen_at: number; agreed_terms: number; news: number;
  nickname: string | null; // profiles から
}
export type AppEnv = { Variables: { deps: Deps; user: User; admin: string } };
export type C = Context<AppEnv>;
