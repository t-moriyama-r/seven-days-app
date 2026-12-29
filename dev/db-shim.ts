// D1と同じ呼び方で、手元のSQLiteを動かす。テストと試作版だけで使う
import type { Bytes } from '../src/core/crypto.ts';
export interface Engine { exec(sql: string, params: (string | number | null)[]): { rows: Record<string, unknown>[]; changes: number }; begin(): void; commit(): void; rollback(): void }
class Stmt {
  constructor(private e: Engine, public sql: string, public params: (string | number | null)[] = []) {}
  bind(...p: any[]) { for (const v of p) if (v === undefined) throw new Error('undefined は渡せません: ' + this.sql.slice(0, 80)); return new Stmt(this.e, this.sql, p); }
  runSync() {
    const nums = [...this.sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])), max = nums.length ? Math.max(...nums) : (this.sql.match(/\?/g) ?? []).length;
    if (max !== this.params.length) throw new Error(`値の数が合いません(${max} と ${this.params.length}): ${this.sql.slice(0, 90)}`);
    const r = this.e.exec(this.sql, this.params); return { success: true as const, results: r.rows, meta: { changes: r.changes } as any };
  }
  async all() { return this.runSync(); } async run() { return this.runSync(); } async first() { return this.runSync().results[0] ?? null; }
}
export const d1 = (e: Engine): D1Database => ({
  prepare: (sql: string) => new Stmt(e, sql),
  batch: async (list: Stmt[]) => { e.begin(); try { const out = list.map((s) => s.runSync()); e.commit(); return out; } catch (x) { e.rollback(); throw x; } },
}) as unknown as D1Database;
export class MemoryFiles {
  m = new Map<string, { b: Bytes; until: number }>(); constructor(private now: () => number) {}
  async put(k: string, b: Bytes, ttl?: number) { this.m.set(k, { b, until: ttl ? this.now() + ttl * 1000 : Infinity }); }
  async get(k: string) { const v = this.m.get(k); return v && v.until > this.now() ? v.b : null; }
  async delete(ks: string[]) { ks.forEach((k) => this.m.delete(k)); }
}
