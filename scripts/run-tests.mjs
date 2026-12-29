import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrations } from './migrations.mjs';
const out = mkdtempSync(join(tmpdir(), 'sd-')), files = readdirSync('test').filter((f) => f.endsWith('.test.ts'));
await build({ entryPoints: files.map((f) => 'test/' + f), bundle: true, platform: 'node', format: 'esm', target: 'node22', outdir: out, outExtension: { '.js': '.mjs' }, plugins: [migrations], jsx: 'automatic', jsxImportSource: 'hono/jsx', logLevel: 'error', sourcemap: 'inline' });
process.exit(spawnSync(process.execPath, ['--test', '--enable-source-maps', '--disable-warning=ExperimentalWarning', ...files.map((f) => join(out, f.replace('.ts', '.mjs')))], { stdio: 'inherit' }).status ?? 1);
