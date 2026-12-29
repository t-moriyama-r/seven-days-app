import { startLocal } from './local.mjs';
const { origin } = await startLocal({ port: Number(process.env.PORT ?? 8787), onMail: (m) => console.log(`\n[メール] ${m.to[0]} ${m.subject}\n${m.text}`) });
console.log(`${origin} で動いています。運営の画面は ${origin}/admin です。止めるとデータは消えます。`);
