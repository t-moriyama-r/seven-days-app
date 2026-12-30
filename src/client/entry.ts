import { start, waitMs } from './index.ts';
start(document, { post: (u, body) => fetch(u, { method: 'POST', body, headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(waitMs(body)) }), get: (u) => fetch(u), go: (u) => location.assign(u) });
// 戻るボタンで開いたとき、消えたはずの会話が端末の控えから出ないようにする
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
