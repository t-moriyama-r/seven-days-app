import { LIMITS } from './config.ts';
import { one, st } from './db.ts';
import type { Deps } from './deps.ts';
import { norm, type Kind, type Word } from './moderation.ts';
// 運営が画面から足す、送る前に止める言葉。正規表現は使わず、そのままの文字として比べる。どんな言葉を足したかは、公開のリポジトリには書かない

/** ふつうの会話の例文。1つでも止まる言葉は足せない。もとからある判定でも止まらないことを、テストで確かめる */
export const NORMAL: readonly string[] = [
  'はじめまして。よろしくお願いします。', 'マッチありがとうございます!', 'プロフィールを見て、話してみたいと思いました。', 'こんばんは。今日もお仕事おつかれさまでした。', 'おはようございます。いい天気ですね。', '返事が遅くなってごめんなさい。',
  '今週の土曜日か日曜日は空いていますか?', '平日の夜なら19時ごろから大丈夫です。', '明日の午後、駅の改札の前で会いませんか。', '場所は新宿か池袋が近くて助かります。', '待ち合わせの時間を30分遅くしてもいいですか?', '予約しておきますね。', '電車が遅れているので、少し待っていてください。', '着いたら連絡します。', '今日は楽しかったです。また会いたいです。', '気をつけて帰ってくださいね。', '来月の予定が決まったら教えます。',
  'LINEを交換しませんか?', '電話で少し話すのはどうですか。', '写真の場所はどこですか?', '写真を送ってくれてありがとう。',
  'どんなお仕事をしていますか?', '会社員で、営業の仕事をしています。', '看護師なので夜勤があります。', '学校の先生をしています。', '大学生のころは京都に住んでいました。', '高校の友達と今でも仲がいいです。', '転職したばかりで忙しいです。', '副業でデザインをしています。', '給料日の前なので、今月は節約しています。',
  'お昼ごはんを一緒に食べませんか。', '辛いカレーとラーメンが好きです。', 'お酒は飲みますか? 私はビールを少しだけ。', 'コーヒーがおいしい喫茶店を見つけました。', '料理は苦手だけど、パンを焼くのは好きです。', '割り勘にしましょう。', 'ここは私が払いますね。', 'ランチは1000円くらいのお店がいいです。', 'お金の使い方は大事ですよね。', '投資信託を少しだけ持っています。',
  '休みの日は何をしていますか?', '映画と音楽が好きです。', '最近読んだ本がおもしろかったです。', '旅行で沖縄に行ってきました。', '温泉に行くのが楽しみです。', '友だちとサッカーを見に行きます。', 'ゲームとアニメの話ができるとうれしいです。', '週に2回ジムに行っています。', '犬と猫を飼っています。', 'ライブのチケットが2枚あります。', '美術館と水族館ならどちらがいいですか?', 'クリスマスのイルミネーションを見たいです。', '誕生日プレゼントを選んでいます。',
  '何歳ですか? 私は29歳です。', '年齢が近くて安心しました。', '姉には3歳の子どもがいます。', '弟は高校生で、部活をがんばっています。', '両親は千葉に住んでいます。', '結婚については、ゆっくり考えたいです。', '真剣な交際を考えています。', '今は彼氏も彼女もいません。',
  '体調が悪いので、今日は早く寝ます。', '仕事で大変なことがあって落ち込んでいました。', '無理しないでくださいね。', '会うのが少し不安なので、人の多いところがいいです。', 'すみません、今回はお断りします。', 'もう連絡しないでください。', '正直に言ってくれてありがとう。',
];
/** 1行だけを読む。足したものは、次の送信からすぐに使われる */
export const words = async (d: Deps): Promise<Word[]> => JSON.parse((await one<{ list: string }>(d, 'SELECT list FROM word_list'))!.list) as Word[];
/** その言葉で止まる、ふつうの会話の例文 */
export const stopsNormal = (word: string) => NORMAL.filter((x) => norm(x).includes(word));
/** 足せない理由。足せるなら null */
export function badWord(word: string, list: readonly Word[]): string | null {
  const n = [...word].length, same = list.find(([w]) => word.includes(w));
  if (n < 2 || (n === 2 && !/\p{Script=Han}/u.test(word))) return '短すぎて、ふつうの会話も止まります。もっと長い言葉にしてください。';
  if (n > LIMITS.wordLength) return `長すぎます。${LIMITS.wordLength}文字までにしてください。`;
  if (stopsNormal(word).length) return 'ふつうの会話の例文が止まるので、足せません。もっと長い言葉にしてください。';
  if (same) return `もう「${same[0]}」で止まるので、足す必要はありません。`;
  return list.length >= LIMITS.words ? `足せるのは${LIMITS.words}個までです。使わないものを消してください。` : null;
}
const HAS = 'EXISTS (SELECT 1 FROM json_each(word_list.list) WHERE value->>0=?1)';
/** 足す。同時に押しても1つだけ入る。操作の記録も同じまとまりで書く。返す値は、足せたか */
export async function addWord(d: Deps, word: string, kind: Kind, actor: string): Promise<boolean> {
  const due = `NOT ${HAS} AND json_array_length(list)<?3`, p = [word, d.now(), LIMITS.words] as const;
  return (await d.db.batch([st(d, `INSERT INTO audit_log (actor,action,target,at) SELECT ?4,'word_add',?1,?2 FROM word_list WHERE ${due}`, ...p, actor), st(d, `UPDATE word_list SET list=json_insert(list,'$[#]',json_array(?1,?4,?2)) WHERE ${due}`, ...p, kind)]))[1]!.meta.changes === 1;
}
/** 消す。返す値は、消せたか */
export async function removeWord(d: Deps, word: string, actor: string): Promise<boolean> {
  return (await d.db.batch([st(d, `INSERT INTO audit_log (actor,action,target,at) SELECT ?3,'word_remove',?1,?2 FROM word_list WHERE ${HAS}`, word, d.now(), actor), st(d, `UPDATE word_list SET list=(SELECT json_group_array(json(value)) FROM json_each(word_list.list) WHERE value->>0<>?1) WHERE ${HAS}`, word)]))[1]!.meta.changes === 1;
}
