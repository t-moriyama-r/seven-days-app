import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LEGAL, LIMITS } from '../src/core/config.ts';
const read = (f: string) => readFileSync(f, 'utf8'), launch = read('docs/launch.md'), operations = read('docs/operations.md');

test('D1 公開の手順に、設定の名前がすべてある。表を当てるのは、アプリの入れ替えより先', () => {
  const env = read('src/platform.ts').match(/interface Env \{([^}]+)\}/)![1]!, names = [...env.matchAll(/([A-Z_]+)\??: string/g)].map((m) => m[1]!);
  assert.ok(names.length >= 8); for (const n of [...names, ...Object.keys(LEGAL)]) assert.ok(launch.includes(`\`${n}\``), n);
  const at = (x: string) => { const i = launch.indexOf(x); assert.ok(i > 0, x); return i; };
  const again = launch.slice(at('\n## 入れ替える'), at('\n## 前の形に戻す')), first = launch.slice(at('\n### 5.'), at('\n### 8.'));
  for (const s of [first, again]) { const table = s.indexOf('d1 migrations apply'); assert.ok(table > 0 && table < s.indexOf('wrangler deploy --message')); }
});
test('D2 困ったときの手順の日数は、実際の動きと同じ', () => {
  for (const x of [`書類の画像は${LIMITS.ageImageHours}時間`]) assert.ok(launch.includes(x), x);
  for (const x of [`${LIMITS.ageImageHours}時間を過ぎると画像が消え`, `情報は${LIMITS.suspendedDays}日で消える`, `閉じてから${LIMITS.reportDays}日で消えます`, `定期の片付けが${LIMITS.cronStopMinutes}分以上、最後まで動いていません`, `規約の案では${LEGAL.closeNoticeDays}日前まで`]) assert.ok(operations.includes(x), x);
});
test('D3 手順のリンク先のファイルと見出しと、引いた出典の番号がある', () => {
  for (const [name, doc] of [['launch.md', launch], ['operations.md', operations]] as const) {
    const heads = new Set([...doc.matchAll(/^#+ (.+)$/gm)].map((m) => m[1]!)), files = readdirSync('docs');
    for (const [, to] of doc.matchAll(/\]\(([^)\s]+)\)/g)) if (!to!.startsWith('https://')) assert.ok(to!.startsWith('#') ? heads.has(to!.slice(1)) : files.includes(to!), `${name} ${to}`);
    const cited = new Set([...doc.matchAll(/\[(\d+)\](?!\()/g)].map((m) => m[1]!)), listed = [...doc.slice(doc.indexOf('\n## 出典')).matchAll(/^\| (\d+) \|/gm)].map((m) => m[1]!);
    assert.deepEqual([...cited].sort(), [...listed].sort(), name);
  }
});
