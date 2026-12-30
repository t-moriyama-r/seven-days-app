// 連絡先の交換は止めない。18歳未満、お金と引きかえの話、勧誘だけを送る前に止める
export const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\u200b-\u200f\u2060\ufeff・.。、,_\-ー~〜*]/g, '');
/** 送る文からは「ー」も取り除いて比べるので、型の側からも取る */
const re = (r: RegExp) => new RegExp(r.source.replace(/ー/g, ''), r.flags);
const MONEY = /(援助交際|援交|円光(?!寺)|パパ活|ママ活|割り切り(?!が|の早)|わりきり(?!が)|割切り(?!が)|ホ別|ゴム有|諭吉|サポ希望|お手当(?!がつく)|有償で会)/;
const SALES = re(/(仮想通貨|暗号資産|fx|バイナリー|投資|副業|ネットワークビジネス|権利収入|不労所得).{0,20}(紹介し|教えます|教えてあげ|稼げ|儲かる|儲かり|案内し|セミナー|グループに|招待)|(必ず|絶対).{0,6}(儲かる|儲かり|稼げる|稼げます)/);
const YOUNG = '(?:高校生|中学生|小学生|未成年|高校?[1-3]年生?|中学?[1-3]年生?|高[1-3]|中[1-3]|(?<![0-9])1[3-7](?:歳|才|さい)|(?<![a-z0-9])(?:jk|jc|js)(?![a-z0-9]))';
/** 本人が18歳未満だと言うか、18歳未満の相手をさがす文。家族や飼い犬の話は止めない */
const MINOR = new RegExp(`^(?:(?:私|わたし|僕|ぼく|俺|自分)は?)?(?:まだ|いま|今)?${YOUNG}$|(?<!(?:子|子ども|子供|息子|娘|長女|長男|次女|次男|弟|妹|姪|甥|っ子|双子|生徒|友だち|友達|さん|くん|ちゃん|犬|猫)(?:は|が|も|が二人とも|は二人とも)?(?:まだ|もう|いま|今)?)${YOUNG}(?:です(?!か)|だけど|だよ|だが|だから|なんだ|なんです|なの|やけど|やで)|${YOUNG}(?:の子|の女の子|の男の子|くらい|ぐらい)?(?:と|に|で|を)?(?:会いた|会え|会お|会って|遊びた|遊べ|遊ぼ|紹介して|募集|探して)|(?:高校生|中学生|小学生|未成年|jk|jc)が好き`);
const CONTACT = /(https?:\/\/|www\.|@[a-z0-9_]{3,}|[a-z0-9._%+]{2,}@[a-z0-9]{2,}|0[5-9]0\d{8}|line(id)?[::]|カカオ|telegram|テレグラム|インスタ[::]|instagram)/;
/** 止める内容の種類。規約の第5条で、送る前に確かめると知らせているのは、この3つだけ */
export const KINDS = ['18歳未満に関わる内容', 'お金と引きかえに会う話', '投資や副業の紹介、営業'] as const;
export type Kind = (typeof KINDS)[number];
/** 運営が画面から足した言葉。文字は norm でそろえてある */
export type Word = [word: string, kind: Kind, at: number];
/** 会員に出す文。どの言葉で止まったかは書かない */
const refuse = (kind: Kind) => `${kind}は送れません。`;
const added = (s: string, words: readonly Word[]) => { const hit = words.find(([w]) => s.includes(w)); return hit ? refuse(hit[1]) : null; };
export function checkMessage(text: string, words: readonly Word[] = []): string | null {
  const s = norm(text);
  if (MINOR.test(s)) return refuse(KINDS[0]);
  if (MONEY.test(s)) return refuse(KINDS[1]);
  if (SALES.test(s)) return refuse(KINDS[2]);
  return added(s, words);
}
/** もとからある判定は1行ずつ、足した言葉はチャットと同じように全体で確かめる */
export const checkProfile = (text: string, words: readonly Word[]): string | null =>
  text.split('\n').map((x) => checkMessage(x)).find(Boolean) ?? added(norm(text), words) ?? (CONTACT.test(text.normalize('NFKC').toLowerCase().replace(/[\s-]/g, '')) ? '連絡先やURLはプロフィールに書けません。マッチした相手とのチャットで伝えてください。' : null);
