import { readdirSync, readFileSync } from 'node:fs';
// 表を作るファイルを、番号の順にすべて読む。テスト、試作版、手元の環境が同じものを使う
export const schema = () => readdirSync('migrations').filter((f) => /^\d{4}_\w+\.sql$/.test(f)).sort().map((f) => readFileSync('migrations/' + f, 'utf8')).join('\n');
/** D1 は1文ずつ渡す必要がある。文の途中に ; は書かない */
export const statements = () => schema().replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
/** コードから 'migrations:all' で読めるようにする */
export const migrations = { name: 'migrations', setup(b) { b.onResolve({ filter: /^migrations:all$/ }, () => ({ path: 'all', namespace: 'migrations' })); b.onLoad({ filter: /.*/, namespace: 'migrations' }, () => ({ contents: schema(), loader: 'text' })); } };
