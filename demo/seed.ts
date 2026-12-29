import { startSession, userById } from '../src/core/auth.ts';
import { DAY, HOUR } from '../src/core/config.ts';
import { randomId, unb64 } from '../src/core/crypto.ts';
import { run } from '../src/core/db.ts';
import type { Deps } from '../src/core/deps.ts';
import { visibleCard } from '../src/core/people.ts';
import { TERMS } from '../src/core/terms.ts';
import { like, met, report, send } from '../src/week/match.ts';
import { housekeeping } from '../src/cron.ts';

export interface Pics { people: Record<string, string>; card: string; masked: string }
type P = [key: string, name: string, year: number, area: string, job: string, about: string, pic: string];
// 登場する人はすべて架空
const F: P[] = [
  ['misaki', 'みさき', 1997, '東京都', '会社員', '休みの日は喫茶店をまわっています。', 'w1'], ['yui', 'ゆい', 1999, '神奈川県', '看護師', '夜勤明けに食べるカレーが好きです。', 'w2'], ['aya', 'あや', 1994, '埼玉県', '事務', '月に1回、日帰りで温泉に行きます。', 'w3'],
  ['natsu', 'なつ', 1996, '東京都', 'デザイナー', '猫と暮らしています。', 'cat'], ['riko', 'りこ', 1998, '千葉県', '保育士', '海の近くで育ちました。', 'sea'], ['mayu', 'まゆ', 1993, '東京都', '販売', 'コーヒーの豆を集めています。', 'cup'],
];
const M: P[] = [
  ['kenta', 'けんた', 1995, '東京都', 'エンジニア', '散歩と写真が好きです。', 'm1'], ['takuya', 'たくや', 1993, '神奈川県', '営業', 'おいしい定食屋を探しています。', 'm2'], ['hiro', 'ひろ', 1990, '東京都', '料理人', '火曜日が休みです。', 'm3'],
  ['shinji', 'しんじ', 1996, '埼玉県', '公務員', '週末は山に登ります。', 'hill'], ['daiki', 'だいき', 1994, '千葉県', '会社員', '犬の散歩が日課です。', 'dog'], ['ryo', 'りょう', 1992, '東京都', '編集者', '本屋に行くと2時間は出てきません。', 'book'],
];
export async function seed(d: Deps, pics: Pics): Promise<{ sessions: Record<string, string>; main: string }> {
  const real = d.now, t0 = real(), ids: Record<string, string> = {};
  const user = async (key: string, g: 'f' | 'm', year: number, area: string, age: string) => {
    const id = randomId(), email = `${key}@example.com`; ids[key] = id;
    await run(d, 'INSERT INTO users (id,person_key,email_hash,email_enc,gender,birth_year,area,age_status,agreed_at,agreed_terms,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, await d.keys.hash('person', email), await d.keys.hash('email', email), await d.keys.seal('email:' + id, email), g, year, area, age, t0 - 20 * DAY, TERMS, t0 - 20 * DAY - Object.keys(ids).length);
  };
  const photo = async (key: string, pic: string, status: string) => { const k = 'photo/' + randomId(); await d.files.put(k, await d.keys.sealBytes(k, unb64(pics.people[pic]!))); await run(d, 'INSERT INTO photos (user_id,file_key,status,created_at) VALUES (?,?,?,?)', ids[key]!, k, status, t0 - DAY); };
  for (const [g, list] of [['f', F], ['m', M]] as const) for (const [key, name, year, area, job, about, pic] of list) {
    await user(key, g, year, area, 'approved'); await run(d, 'INSERT INTO profiles (user_id,nickname,job,about) VALUES (?,?,?,?)', ids[key]!, name, job, about); await photo(key, pic, key === 'riko' ? 'pending' : 'approved');
  }
  await user('wait', 'm', 1998, '千葉県', 'pending'); await run(d, "INSERT INTO profiles (user_id,nickname,job,about) VALUES (?,'そうた','会社員','')", ids.wait!);
  const k = 'age/' + randomId(); await d.files.put(k, await d.keys.sealBytes(k, unb64(pics.masked)), 72 * 3600); await run(d, "INSERT INTO age_checks (id,user_id,doc_type,file_key,submitted_at) VALUES (?,?,'運転免許証',?,?)", k.slice(4), ids.wait!, k, t0 - 3 * HOUR);
  await run(d, 'UPDATE users SET birth_year=1991 WHERE id=?', ids.wait!); // 見本の書類に合わせる

  const at = async <T>(ago: number, fn: () => Promise<T>) => { d.now = () => t0 - ago; try { return await fn(); } finally { d.now = real; } };
  const likes = async (a: string, b: string) => { const c = await visibleCard(d, ids[a]!, ids[b]!), r = await like(d, (await userById(d, ids[a]!))!, c!); return 'matchId' in r ? r.matchId : null; };
  const pair = (ago: number, a: string, b: string) => at(ago, async () => { await likes(a, b); return (await likes(b, a))!; });
  const talk = async (id: string, list: [ago: number, who: string, text: string][]) => { for (const [ago, who, text] of list) await at(ago, () => send(d, ids[who]!, id, text)); };
  const old = await pair(16 * DAY, 'misaki', 'ryo'); await talk(old, [[15 * DAY, 'ryo', 'はじめまして。よろしくお願いします。']]); await at(9 * DAY, () => housekeeping(d));
  const kept = await pair(12 * DAY, 'misaki', 'hiro'); await talk(kept, [[11 * DAY, 'hiro', '火曜の夜ならあいています。'], [8 * DAY, 'misaki', '今日はありがとうございました。おいしかったです。']]);
  await at(7 * DAY, async () => { await met(d, ids.misaki!, kept); await met(d, ids.hiro!, kept); }); await talk(kept, [[2 * DAY, 'hiro', 'この前はありがとう。また来てください。']]);
  const soon = await pair(7 * DAY - 15 * HOUR, 'misaki', 'shinji'); await talk(soon, [[5 * DAY, 'shinji', 'はじめまして。山は好きですか?'], [4 * DAY, 'misaki', '低い山なら好きです。']]);
  const main = await pair(4 * DAY + 15 * HOUR, 'misaki', 'kenta');
  await talk(main, [[4 * DAY + 3 * HOUR, 'kenta', 'はじめまして。喫茶店、ぼくも好きです。'], [4 * DAY + 2 * HOUR, 'misaki', 'うれしいです。最近は上野をまわっています。'], [3 * HOUR, 'misaki', '明日の夜はどうですか?'], [2 * HOUR, 'kenta', 'いいですね。上野でどうですか?'], [HOUR, 'misaki', 'はい、駅で会いましょう。LINEも送っておきますね。']]);
  await pair(22 * HOUR, 'misaki', 'daiki'); const k2 = await pair(30 * HOUR, 'yui', 'kenta'); await talk(k2, [[20 * HOUR, 'yui', 'はじめまして。']]);
  await at(5 * HOUR, () => likes('takuya', 'misaki')); await at(4 * HOUR, () => likes('aya', 'kenta'));
  const bad = await pair(2 * DAY, 'natsu', 'takuya'); await talk(bad, [[40 * HOUR, 'takuya', 'いま会社の近くにいますか?'], [39 * HOUR, 'natsu', '場所は言いたくないです。'], [38 * HOUR, 'takuya', '近くまで来ています。返事をください。']]);
  await at(30 * HOUR, () => report(d, ids.natsu!, { id: ids.takuya!, name: 'たくや' }, bad, 'しつこい、こわい、失礼', '断っても続くので困っています。'));
  const sessions: Record<string, string> = {}; for (const a of ['misaki', 'kenta']) sessions[a] = await startSession(d, ids[a]!);
  return { sessions, main };
}
