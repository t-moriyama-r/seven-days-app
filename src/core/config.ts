export const HOUR = 3_600_000, DAY = 24 * HOUR;
export const config = { serviceName: 'なのか', mailFromName: 'なのか' }; // 名前は仮。ここだけ直せば変わる
export const LIMITS = {
  likesPerDay: 10, messageLength: 1000, messagesPerPage: 50, evidenceMessages: 300, noteLength: 1000, words: 200, wordLength: 30, auditDays: 365,
  codeMinutes: 10, sessionDays: 14, ageImageHours: 72, ageImageBytes: 600_000, photoBytes: 300_000,
  reportDays: 90, suspendedDays: 90, abandonedDays: 30, personKeyDays: 365, mailsPerRun: 20, mailHours: 24, cronStopMinutes: 30, fileMisses: 3,
  remindAfterHours: 6, remindEveryHours: 12, ageTellHours: 1, // 運営に知らせる間隔。docs の手順にも書いている
  newsWaitMinutes: 10, newsMailsPerDay: 30, // マッチと新しいメッセージのお知らせ。確認コードと大事なお知らせが止まらないよう、1日の数を決める。メール会社の契約を変えたら増やす
  openMailsPerRun: 5, openMailsPerDay: 30, openMissesPerHour: 2, // 地域が開いた知らせに使う分。会員あてのお知らせと確認コードの分を残すため、少なくしておく。失敗した分は1日の数に入れず、1時間に試す数を別に決める
};
/** 規約とプライバシーポリシーに出す値。決まるまでは null にしておくと、画面に「未定」と出る。日数の3つは案 */
export const LEGAL: { operator: string | null; address: string | null; contact: string | null; startDate: string | null; court: string | null; damagesYen: number | null; dataCountries: string | null; mailService: string; closeNoticeDays: number | null; changeNoticeDays: number | null; backupDays: number | null } = {
  operator: null, // 運営者の名前
  address: null, // 「運営者の住所は」に続く文。住所か「問い合わせいただければ遅れずにお答えします」
  contact: null, // 問い合わせを受けるメールアドレス
  startDate: null, // 施行日。例「2027年4月1日」
  court: null, // 第一審の裁判所
  damagesYen: null, // 軽い過失のときの賠償の上限(円)
  dataCountries: null, // Cloudflare がデータを置く候補の国
  mailService: 'Resend(利用するか確認中)',
  closeNoticeDays: 30, changeNoticeDays: 14, backupDays: 7,
};
/** 登録できる地域。広げるときは、ここに足す。そのあと運営の画面から、待っている人に知らせる */
export const OPEN_AREAS: readonly string[] = ['東京都', '神奈川県', '埼玉県', '千葉県'];
export const OUTSIDE = 'ほかの地域';
/** 首都圏の外の人が選ぶ地域と、そこに入る県 */
export const REGIONS: Record<string, readonly string[]> = {
  北海道: ['北海道'], 東北: ['青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県'], 北関東: ['茨城県', '栃木県', '群馬県'],
  '甲信越・北陸': ['山梨県', '長野県', '新潟県', '富山県', '石川県', '福井県'], 東海: ['岐阜県', '静岡県', '愛知県', '三重県'], 関西: ['滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県'],
  中国: ['鳥取県', '島根県', '岡山県', '広島県', '山口県'], 四国: ['徳島県', '香川県', '愛媛県', '高知県'], '九州・沖縄': ['福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'],
};
/** その地域の全員が登録できるか。一部の県だけが開いた間は、まだ登録できない人が混ざっているので、開いたことにしない */
export const isOpen = (area: string) => OPEN_AREAS.includes(area) || (Object.hasOwn(REGIONS, area) && REGIONS[area]!.every((x) => OPEN_AREAS.includes(x)));
/** まだ開いていない地域。ここだけを、待つ人に選んでもらう */
export const closedAreas = () => Object.keys(REGIONS).filter((x) => !isOpen(x));
export const DOC_TYPES = ['運転免許証', 'マイナンバーカード(表面)', 'パスポート', '在留カード', '健康保険の資格確認書'] as const;
export const AGE_REJECT = ['画像が読み取れません', '生年月日が写っていません', '書類の名前か発行元が写っていません', '氏名、住所、顔、番号が隠れていません', '申告した生まれた年と違います'] as const;
export const REPORT = ['18歳未満と思われる', '会ったときに危険な目にあった', 'お金のやり取りを求められた', '勧誘、営業、投資の話', '既婚と思われる、年齢や性別が違う', 'しつこい、こわい、失礼', '写真やプロフィールの内容が不適切', 'そのほか'] as const;
/** 運営の画面で、ほかより上に出す通報 */
export const URGENT: readonly (typeof REPORT)[number][] = ['18歳未満と思われる', '会ったときに危険な目にあった'];
