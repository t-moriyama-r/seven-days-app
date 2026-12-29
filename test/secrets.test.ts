import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const me = 'noreply' + '@anthropic.com', script = resolve('scripts/check-secrets.mjs');
/** 空のリポジトリに、この本文のコミットを1つ作って検査する。見つかれば true */
function caught(body: string): boolean {
  const cwd = mkdtempSync(join(tmpdir(), 'sec-')), git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Claude', '-c', 'user.email=' + me, ...a], { cwd });
  git('init', '-q'); git('commit', '-q', '--allow-empty', '--cleanup=verbatim', '-m', body);
  const r = spawnSync(process.execPath, [script], { cwd, env: { ...process.env, CHECK_RANGE: 'HEAD' } }); assert.ok(r.status === 0 || r.status === 1, String(r.stderr)); return r.status === 1;
}
const at = (host: string) => 'taro' + '@' + host; // このファイル自身が検査に掛からないように分けて書く
test('X1 コミットの本文にある個人のアドレスを見つける', () => {
  for (const b of [at('mail.test.jp'), `_${at('mail.test.jp')}_`, `${at('mail.test.jp')}-- メモ`, `Co-Authored-By: A <${at('mail.test.jp')}>`, at('xn--eckwd4c7c.xn--zckzah')]) assert.ok(caught('x\n\n' + b), b);
});
test('X2 部品の番号と、Dependabotの署名は通す', () => {
  for (const b of ['Bump wrangler@4.177.0 and @types/node@26.6.12', 'compare/miniflare@5.20261217.1...miniflare@5.20261220.0', 'Signed-off-by: dependabot[bot] <support' + '@github.com>', 'Co-Authored-By: Claude Opus 5.6 <' + me + '>']) assert.ok(!caught('x\n\n' + b), b);
});
