import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('dist/assets', { recursive: true });
await build({ entryPoints: ['src/client/entry.ts'], bundle: true, minify: true, format: 'esm', target: 'es2022', outfile: 'dist/assets/app.js' });
copyFileSync('public/app.css', 'dist/assets/app.css');
