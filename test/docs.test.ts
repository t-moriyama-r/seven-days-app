import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DAY, LEGAL, LIMITS } from '../src/core/config.ts';
import { KEEP_MS } from '../src/week/rules.ts';
const read = (f: string) => readFileSync(f, 'utf8'), launch = read('docs/launch.md'), operations = read('docs/operations.md');

test('D1 公開の手順に、設定の名前がすべてある。表を当てるのは、アプリの入れ替えより先', () => {
  const env = read('src/platform.ts').match(/interface Env \{([^}]+)\}/)![1]!, names = [...env.matchAll(/([A-Z_]+)\??: string/g)].map((m) => m[1]!);
  assert.ok(names.length >= 8); for (const n of [...names, ...Object.keys(LEGAL)]) assert.ok(launch.includes(`\`${n}\``), n);
  const at = (x: string) => { const i = launch.indexOf(x); assert.ok(i > 0, x); return i; };
  const again = launch.slice(at('\n## 入れ替える'), at('\n## 前の形に戻す')), first = launch.slice(at('\n### 5.'), at('\n### 8.'));
  for (const s of [first, again]) { const table = s.indexOf('d1 migrations apply'); assert.ok(table > 0 && table < s.indexOf('wrangler deploy --message')); }
});
test('D2 困ったときの手順の日数は、実際の動きと同じ', () => {
  assert.equal(LIMITS.remindEveryHours, 12); // 文書では「半日ごと」と書く
  for (const x of [`書類の画像は${LIMITS.ageImageHours}時間`, `${LIMITS.ageTellHours}時間に1通まで`]) assert.ok(launch.includes(x), x);
  for (const x of [`${LIMITS.ageImageHours}時間を過ぎると画像が消え`, `情報は${LIMITS.suspendedDays}日で消える`, `閉じてから${LIMITS.reportDays}日で消えます`, `定期の片付けが${LIMITS.cronStopMinutes}分以上、最後まで動いていません`, `規約の案では${LEGAL.closeNoticeDays}日前まで`, `${LIMITS.remindAfterHours}時間を過ぎると、半日ごとに運営へのメールで`, `${LIMITS.ageTellHours}時間に1通まで`, `マッチが終わってから${KEEP_MS / DAY}日 |`, `情報を消してから${KEEP_MS / DAY}日 |`, `対応が終わってから${LIMITS.reportDays}日 |`, `長くても${LIMITS.personKeyDays / 365}年 |`, `最長${LEGAL.backupDays}日 |`]) assert.ok(operations.includes(x), x);
});
test('D3 手順のリンク先のファイルと見出しと、引いた出典の番号がある', () => {
  for (const [name, doc] of [['launch.md', launch], ['operations.md', operations]] as const) {
    const heads = new Set([...doc.matchAll(/^#+ (.+)$/gm)].map((m) => m[1]!)), files = readdirSync('docs');
    for (const [, to] of doc.matchAll(/\]\(([^)\s]+)\)/g)) if (!to!.startsWith('https://')) assert.ok(to!.startsWith('#') ? heads.has(to!.slice(1)) : files.includes(to!), `${name} ${to}`);
    const cited = new Set([...doc.matchAll(/\[(\d+)\](?!\()/g)].map((m) => m[1]!)), listed = [...doc.slice(doc.indexOf('\n## 出典')).matchAll(/^\| (\d+) \|/gm)].map((m) => m[1]!);
    assert.deepEqual([...cited].sort(), [...listed].sort(), name);
  }
});
test('D4 閉じた画面を置く前に組み立て、あとで見分ける文を付ける。設定のファイルの注釈は、手順と同じ', () => {
  for (const [name, doc] of [['launch.md', launch], ['operations.md', operations]] as const) {
    const blocks = [...doc.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]!).filter((b) => b.includes('deploy scripts/closed.ts')); assert.ok(blocks.length >= 2, name);
    for (const b of blocks) { const i = b.indexOf('git switch release && git pull --ff-only && npm ci && npm run build'); assert.ok(i >= 0 && i < b.indexOf('deploy scripts/closed.ts'), b); }
    for (const [line] of doc.matchAll(/^.*wrangler deploy scripts\/closed\.ts.*$/gm)) assert.match(line, /--message "|--dry-run/, name);
  }
  const names = (s: string) => [...s.matchAll(/\b[A-Z]+_[A-Z_]+\b/g)].map((m) => m[0]).sort(), notes = read('wrangler.jsonc'), part = (from: string, to: string) => launch.slice(launch.indexOf(from), launch.indexOf(to));
  assert.deepEqual(names(notes.match(/\/\/ wrangler secret put で入れる: (.+)/)![1]!), [...part('### 秘密の値として入れるもの', '### `wrangler.jsonc`').matchAll(/^\| `([A-Z_]+)`/gm)].map((m) => m[1]!).sort());
  assert.deepEqual(names(notes.match(/\/\/ vars に書く: (.+)/)![1]!), [...part('### `wrangler.jsonc`', '### `src/core').matchAll(/^\| `vars` の `([A-Z_]+)`/gm)].map((m) => m[1]!).sort());
});
test('D5 規約に残る仮の文は、公開の手順の検索で見つかる', () => {
  const find = new RegExp(launch.match(/grep -cE '([^']+)'/)![1]!); assert.match(LEGAL.mailService, find); for (const x of ['【未定】', '公開前の下書きです']) assert.match(x, find);
});
