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
for (const f of execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter((x) => x && !SKIP.test(x)))
  readFileSync(f, 'utf8').split('\n').forEach((line, i) => { for (const [name, re] of RULES) if (re.test(line)) { console.error(`${f}:${i + 1} ${name}らしいものがあります`); bad++; } });
if (bad) process.exit(1);
console.log('鍵や個人の情報は見つかりませんでした');
