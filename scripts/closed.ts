import type { Env } from '../src/platform.ts';
import app from '../src/worker.ts';
/** データを戻す間だけ、アプリの代わりに置く。だれにも開かない。定期の片付けは、CLEAN を付けて置いたときだけ動かす */
export default {
  fetch: () => new Response('ただいま手入れをしています。しばらくお待ちください。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '3600' } }),
  scheduled: async (event, env) => { if (env.CLEAN) await app.scheduled(event, env); },
} satisfies ExportedHandler<Env & { CLEAN?: string }>;
