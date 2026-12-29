import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
// 手元で動かしたアプリを本物のChromeで開いて確かめる。画面の画像は .tmp/shots/ に残す
const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync);
if (!chrome) { console.error('Chromeが見つかりません。CHROME_PATH に、Chromeの実行ファイルの場所を入れてください。'); process.exit(1); }
rmSync('.tmp/shots', { recursive: true, force: true });
for (const f of ['scripts/build-assets.mjs', 'test/browser.mjs']) {
  const r = spawnSync(process.execPath, f.startsWith('test/') ? ['--test', '--test-force-exit', f] : [f], { stdio: 'inherit', env: { ...process.env, CHROME_PATH: chrome, HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '' } });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
