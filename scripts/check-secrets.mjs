// 公開のリポジトリなので、鍵、個人のアドレス、電話番号が混ざっていないかを毎回調べる
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const RULES = [
  ['鍵', /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk|pk|rk)_(?:live|test)_\w{10,}|\bsk-[\w-]{20,}|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bAKIA[0-9A-Z]{16}\b|\bre_\w{16,}|\bAIza[\w-]{30,}|\bxox[abprs]-[\w-]{10,}/],
  ['メールアドレス', /[\w.+-]+@(?!(?:[\w-]+\.)*(?:example\.(?:com|test|org|net)|invalid)\b)[\w-]+\.(?:com|net|org|jp|dev|app|me|io)\b/],
  ['電話番号', /(?<![\d.])0[5-9]0-?(?!1234)\d{4}-?\d{4}(?!\d)/],
  ['非公開のページ', /claude\.ai\/(?:artifact|public|chat|code)\//],
];
const SKIP = /^package-lock\.json$|\.(?:png|jpe?g|ico|woff2?)$/;
let bad = 0;
for (const f of execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\0').filter((x) => x && !SKIP.test(x)))
  readFileSync(f, 'utf8').split('\n').forEach((line, i) => { for (const [name, re] of RULES) if (re.test(line)) { console.error(`${f}:${i + 1} ${name}らしいものがあります`); bad++; } });
// コミットの作者、取り込んだ人、本文(Co-Authored-Byなど)のアドレスも、公開のリポジトリでは誰でも読める。アドレスそのものは記録に出さない
const OK = /^(?:noreply@(?:anthropic|github)\.com|(?:\d+\+)?[\w-]+(?:\[bot\])?@users\.noreply\.github\.com)$/, range = process.env.CHECK_RANGE;
// 部品の更新を知らせるDependabotが、本文に必ず入れる署名の行。この行だけを、調べる前に外す
const BOT_SIGN = /^Signed-off-by: dependabot\[bot\] <support@github\.com>$/gm;
const log = execFileSync('git', ['log', '-z', '--format=%h%n%ae%n%ce%n%an%n%cn%n%B', ...(range ? ['--end-of-options', range] : ['HEAD', '--not', '--remotes'])], { encoding: 'utf8' }).split('\0').filter(Boolean);
for (const c of log) {
  const [id, author, committer, ...rest] = c.split('\n'), written = rest.join('\n').replace(BOT_SIGN, '').match(/[^\s<>()"',:;]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?![\w-])/gi) ?? [];
  if (![author, committer, ...written].every((x) => OK.test(x))) { console.error(`${id} のコミットに、公開してよいと決めていないアドレスがあります`); bad++; }
}
if (bad) process.exit(1);
console.log(`鍵や個人の情報は見つかりませんでした(コミットは${log.length}件を確認)`);
