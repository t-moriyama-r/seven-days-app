import { readdirSync, readFileSync } from 'node:fs';
// 表を作るファイルを、番号の順にすべて読む。テスト、試作版、手元の環境が同じものを使う
export function schema() {
  const files = readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort(), odd = files.filter((f) => !/^\d{4}_\w+\.sql$/.test(f));
  if (odd.length) throw new Error(`表を作るファイルの名前は 0002_name.sql の形にしてください: ${odd.join(', ')}`); // 本番だけに反映されるのを防ぐ
  return files.map((f) => readFileSync('migrations/' + f, 'utf8')).join('\n');
}
/** D1 は1文ずつ渡す必要がある。文の途中に ; は書かない */
export const statements = () => schema().replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
/** コードから 'migrations:all' で読めるようにする */
export const migrations = { name: 'migrations', setup(b) { b.onResolve({ filter: /^migrations:all$/ }, () => ({ path: 'all', namespace: 'migrations' })); b.onLoad({ filter: /.*/, namespace: 'migrations' }, () => ({ contents: schema(), loader: 'text' })); } };
