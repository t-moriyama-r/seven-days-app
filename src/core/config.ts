export const HOUR = 3_600_000, DAY = 24 * HOUR;
export const config = { serviceName: 'なのか', mailFromName: 'なのか' }; // 名前は仮。ここだけ直せば変わる
export const LIMITS = {
  likesPerDay: 10, messageLength: 1000, messagesPerPage: 50, evidenceMessages: 300,
  codeMinutes: 10, sessionDays: 14, ageImageHours: 72, ageImageBytes: 600_000, photoBytes: 300_000,
  reportDays: 90, suspendedDays: 90, abandonedDays: 30, personKeyDays: 365, mailsPerRun: 20, mailHours: 24,
};
/** 登録できる地域。広げるときは、ここに足すだけでよい */
export const OPEN_AREAS: readonly string[] = ['東京都', '神奈川県', '埼玉県', '千葉県'];
export const OUTSIDE = 'ほかの地域';
export const OTHER_AREAS = ['北海道', '東北', '北関東', '甲信越・北陸', '東海', '関西', '中国', '四国', '九州・沖縄'] as const;
export const DOC_TYPES = ['運転免許証', 'マイナンバーカード(表面)', 'パスポート', '在留カード', '健康保険の資格確認書'] as const;
export const AGE_REJECT = ['画像が読み取れません', '生年月日が写っていません', '書類の名前か発行元が写っていません', '氏名、住所、顔、番号が隠れていません', '申告した生まれた年と違います'] as const;
export const REPORT = ['18歳未満と思われる', '会ったときに危険な目にあった', 'お金のやり取りを求められた', '勧誘、営業、投資の話', '既婚と思われる、年齢や性別が違う', 'しつこい、こわい、失礼', '写真やプロフィールの内容が不適切', 'そのほか'] as const;
