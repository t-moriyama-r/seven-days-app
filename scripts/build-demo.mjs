import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { migrations } from './migrations.mjs';
mkdirSync('dist-demo', { recursive: true });
await build({ entryPoints: ['demo/main.ts'], bundle: true, format: 'iife', target: 'es2022', outfile: 'dist-demo/demo.js', plugins: [migrations], loader: { '.css': 'text' }, jsx: 'automatic', jsxImportSource: 'hono/jsx', legalComments: 'none', charset: 'utf8' });
copyFileSync('demo/index.html', 'dist-demo/index.html');
copyFileSync('node_modules/sql.js/dist/sql-asm.js', 'dist-demo/sql-asm.js');
