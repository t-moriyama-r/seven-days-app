import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Cloudflare と同じ実行環境(workerd)と、本物と同じ種類のデータベースで動かして確かめる
const out = mkdtempSync(join(tmpdir(), 'sdw-'));
await build({ entryPoints: ['src/worker.ts'], bundle: true, format: 'esm', target: 'es2022', outfile: join(out, 'worker.mjs'), jsx: 'automatic', jsxImportSource: 'hono/jsx', logLevel: 'error', conditions: ['workerd'] });
process.exit(spawnSync(process.execPath, ['--test', '--test-force-exit', 'test/worker.mjs'], { stdio: 'inherit', env: { ...process.env, WORKER: join(out, 'worker.mjs'), HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '' } }).status ?? 1);
