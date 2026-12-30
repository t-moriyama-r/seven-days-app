import { LIMITS } from './config.ts';
import { one, st } from './db.ts';
import type { Deps } from './deps.ts';
import { KINDS, norm, type Kind, type Word } from './moderation.ts';
// 運営が画面から足す、送る前に止める言葉。正規表現は使わず、そのままの文字として比べる。どんな言葉を足したかは、公開のリポジトリには書かない

/** 連絡先を伝え合う例文。チャットでは止めない決まりなので、止まる言葉は足せない。プロフィールには書けない */
export const CONTACTS: readonly string[] = [
  'LINEを交換しませんか?', 'ラインのIDを教えてもらえますか。', 'QRコードを送りますね。', 'インスタはやっていますか? フォローします。', 'Instagramのアカウントを送ります。', 'カカオトークでも大丈夫です。', '電話番号を教えてください。', '090か080か070で始まる番号から、携帯にかけます。', 'メールアドレスは hello@example.com です。', 'メアドでもいいですか。',
  'https://example.com/ のお店です。', 'www.example.com を見てください。', 'URLを貼りますね。', 'XかTwitterのDMでもいいですよ。', 'Facebookもあります。', 'DiscordかZoomで話しませんか。', 'ビデオ通話もできます。', '連絡先を交換できたらうれしいです。',
];
/** ふつうの会話の例文。1つでも止まる言葉は足せない。もとからある判定でも止まらないことを、テストで確かめる */
export const NORMAL: readonly string[] = [
  ...CONTACTS,
  'はい、了解です。', '了解しました。', 'わかりました。', 'かしこまりました。', 'うん、わかった。', 'いいえ、違います。', 'オッケーです!', 'OKです。', '大丈夫です。', '大丈夫ですよ、気にしないで。', 'そうですね。', 'そうなんですね。', 'そうなんだ、知らなかった。', 'なるほど、たしかに。', 'もちろんです。', 'いいですね!', 'いいよ、そうしよう。', 'ぜひお願いします。', 'ほんとに? 本当ですか?', 'まじで? やばいね。', 'すごいですね!', 'すごく楽しみです。', 'さすがですね。', 'かわいいですね。', 'かっこいいですね。', 'きれいですね。', '素敵です。', 'うれしい! 嬉しいです。', 'たのしかった!', 'よかったです。', '残念ですが、またこんど。', 'ごめんね。', 'すみません、ちょっと遅れます。', 'ちょっと待ってね。', 'たぶん行けると思います。', 'まだ決めていません。', 'どうしよう、迷います。', 'どうしましたか?', '確認しますね。', '相談してもいいですか。', '教えてください。', 'お願いがあります。',
  '返信ありがとう。', '今夜か週末に会えますか。', '会えるのを待ってるね。', '会おう、会いましょう。', 'ご飯か食事に行きましょう。', 'カフェか居酒屋はどうですか。', 'ディナーは焼肉かお寿司がいいです。', 'ワインも好きです。', '趣味は散歩とドライブです。', '出身も地元も横浜です。', '東京か神奈川か埼玉で会えます。', '渋谷の駅前に集合で。', '最寄り駅は何線ですか? 何時にしますか?', '年上も年下も気にしません。', '身長は170cmです。', '職場は土日が休みです。', 'ドラマと漫画が好きです。', '筋トレとカラオケが好きです。', 'ディズニーか海外に行きたいです。', 'スタバで待っています。', '最高です、面白い!', '楽しいです。', '少し寂しいです。', '眠いです。', '今日は暇です。', '寒いですね。', '暑いですね。', '風邪で病院に行きました。', '独身です。恋人はいません。', '既婚の友達がいます。',
  'こんにちは。', 'おはよう!', 'おやすみなさい。', 'おやすみ、また明日。', 'お疲れさまです。', 'お疲れ様でした。', 'ただいま。', 'おかえりなさい。', '行ってきます。', 'いってらっしゃい。', 'ありがとう!', 'ありがとうございました。', 'どういたしまして。', 'こちらこそ、よろしくね。', 'またね。', 'じゃあね、バイバイ。', 'お久しぶりです。', '元気ですか?', 'お誕生日おめでとうございます。', 'あけましておめでとうございます。', 'メリークリスマス!', 'お大事にしてください。',
  'おもしろいwww', 'それは笑うw', '(笑)', '笑ってしまいました。', 'ウケる、爆笑した。', 'あはは、たしかに。', 'ははは', 'ふふふ、内緒です。', 'へへへ', 'えーっと、うーん。', 'えええ、びっくりしました。', '泣きそうです。',
  'はじめまして。よろしくお願いします。', 'マッチありがとうございます!', 'プロフィールを見て、話してみたいと思いました。', 'こんばんは。今日もお仕事おつかれさまでした。', 'おはようございます。いい天気ですね。', '返事が遅くなってごめんなさい。',
  '今週の土曜日か日曜日は空いていますか?', '平日の夜なら19時ごろから大丈夫です。', '明日の午後、駅の改札の前で会いませんか。', '場所は新宿か池袋が近くて助かります。', '待ち合わせの時間を30分遅くしてもいいですか?', '予約しておきますね。', '電車が遅れているので、少し待っていてください。', '着いたら連絡します。', '今日は楽しかったです。また会いたいです。', '気をつけて帰ってくださいね。', '来月の予定が決まったら教えます。',
  '電話で少し話すのはどうですか。', '写真の場所はどこですか?', '写真を送ってくれてありがとう。',
  'どんなお仕事をしていますか?', '会社員で、営業の仕事をしています。', '看護師なので夜勤があります。', '学校の先生をしています。', '大学生のころは京都に住んでいました。', '高校の友達と今でも仲がいいです。', '転職したばかりで忙しいです。', '副業でデザインをしています。', '給料日の前なので、今月は節約しています。',
  'お昼ごはんを一緒に食べませんか。', '辛いカレーとラーメンが好きです。', 'お酒は飲みますか? 私はビールを少しだけ。', 'コーヒーがおいしい喫茶店を見つけました。', '料理は苦手だけど、パンを焼くのは好きです。', '割り勘にしましょう。', 'ここは私が払いますね。', 'ランチは1000円くらいのお店がいいです。', 'お金の使い方は大事ですよね。', '投資信託を少しだけ持っています。',
  '休みの日は何をしていますか?', '映画と音楽が好きです。', '最近読んだ本がおもしろかったです。', '旅行で沖縄に行ってきました。', '温泉に行くのが楽しみです。', '友だちとサッカーを見に行きます。', 'ゲームとアニメの話ができるとうれしいです。', '週に2回ジムに行っています。', '犬と猫を飼っています。', 'ライブのチケットが2枚あります。', '美術館と水族館ならどちらがいいですか?', 'クリスマスのイルミネーションを見たいです。', '誕生日プレゼントを選んでいます。',
  '何歳ですか? 私は29歳です。', '年齢が近くて安心しました。', '姉には3歳の子どもがいます。', '弟は高校生で、部活をがんばっています。', '両親は千葉に住んでいます。', '結婚については、ゆっくり考えたいです。', '真剣な交際を考えています。', '今は彼氏も彼女もいません。',
  '体調が悪いので、今日は早く寝ます。', '仕事で大変なことがあって落ち込んでいました。', '無理しないでくださいね。', '会うのが少し不安なので、人の多いところがいいです。', 'すみません、今回はお断りします。', 'もう連絡しないでください。', '正直に言ってくれてありがとう。',
];
/** 足した言葉の一覧。lost は全体を読めなかったか、bad は中身がこわれていて捨てた数。どちらも、その分の言葉が効いていない */
export interface WordList { list: Word[]; lost: boolean; bad: number }
const isWord = (x: unknown): x is Word => Array.isArray(x) && typeof x[0] === 'string' && x[0] !== '' && norm(x[0]) === x[0] && KINDS.includes(x[1]) && typeof x[2] === 'number';
/** 1行だけを読む。足したものは、次の送信からすぐに使われる。読めなくても送信は止めず、もとからある判定だけで確かめる */
export async function readWords(d: Deps): Promise<WordList> {
  try {
    const all: unknown = JSON.parse((await one<{ list: string }>(d, 'SELECT list FROM word_list'))!.list); if (!Array.isArray(all)) throw new Error('not a list');
    const list = all.filter(isWord); return { list, lost: false, bad: all.length - list.length };
  } catch { console.error('word list failed'); return { list: [], lost: true, bad: 0 }; }
}
export const words = async (d: Deps): Promise<Word[]> => (await readWords(d)).list;
/** 足した言葉が効いていないことを、運営の画面に出す文。ふだんは null */
export const wordsText = ({ lost, bad }: WordList) => (lost || bad ? `${lost ? '足した言葉の一覧を読めません。足した言葉は、どれも' : `足した言葉のうち${bad}個は、中身がこわれているので、`}効いていません。もとからある判定は動いています。直し方は docs/backup.md にあります。` : null);
/** その言葉で止まる、ふつうの会話の例文 */
export const stopsNormal = (word: string) => NORMAL.filter((x) => norm(x).includes(word));
/** 足せない理由。足せるなら null */
export function badWord(word: string, list: readonly Word[]): string | null {
  const n = [...word].length, same = list.find(([w]) => word.includes(w));
  if (n < 2 || (n === 2 && !/\p{Script=Han}/u.test(word))) return '短すぎて、ふつうの会話も止まります。もっと長い言葉にしてください。';
  if (!/\p{L}/u.test(word)) return '記号や数字だけの言葉は足せません。文字を入れてください。';
  if (n > LIMITS.wordLength) return `長すぎます。${LIMITS.wordLength}文字までにしてください。`;
  if (stopsNormal(word).length) return 'ふつうの会話の例文が止まるので、足せません。もっと長い言葉にしてください。';
  if (same) return `もう「${same[0]}」で止まるので、足す必要はありません。`;
  return list.length >= LIMITS.words ? `足せるのは${LIMITS.words}個までです。使わないものを消してください。` : null;
}
/** 一覧として読めるときの中身。こわれているときは NULL になり、足しても消しても何も書き換えない */
const LIST = "CASE WHEN json_valid(list) THEN CASE json_type(list) WHEN 'array' THEN list END END";
/** その言葉がある場所。中のこわれた項目は飛ばす */
const PLACE = `(SELECT fullkey FROM json_each(${LIST}) WHERE CASE type WHEN 'array' THEN value->>0 END=?1 LIMIT 1)`;
/** 足す。同時に押しても1つだけ入る。操作の記録も同じまとまりで書く。返す値は、足せたか */
export async function addWord(d: Deps, word: string, kind: Kind, actor: string): Promise<boolean> {
  const due = `${PLACE} IS NULL AND json_array_length(${LIST})<?3`, p = [word, d.now(), LIMITS.words] as const;
  return (await d.db.batch([st(d, `INSERT INTO audit_log (actor,action,target,at) SELECT ?4,'word_add',?1,?2 FROM word_list WHERE ${due}`, ...p, actor), st(d, `UPDATE word_list SET list=json_insert(list,'$[#]',json_array(?1,?4,?2)) WHERE ${due}`, ...p, kind)]))[1]!.meta.changes === 1;
}
/** 消す。ほかの項目には触らない。返す値は、消せたか */
export async function removeWord(d: Deps, word: string, actor: string): Promise<boolean> {
  return (await d.db.batch([st(d, `INSERT INTO audit_log (actor,action,target,at) SELECT ?3,'word_remove',?1,?2 FROM word_list WHERE ${PLACE} IS NOT NULL`, word, d.now(), actor), st(d, `UPDATE word_list SET list=json_remove(list,${PLACE}) WHERE ${PLACE} IS NOT NULL`, word)]))[1]!.meta.changes === 1;
}
