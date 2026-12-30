/** 規約の番号ごとの、変わったところ。規約かプライバシーポリシーの中身を変えたら、下に1行足す。足すと、全員が次に開いたときに同意し直す */
const CHANGES = ['メッセージは、送る前に、禁止の内容がないかを機械で確かめます。', '利用を止めたときは、その理由を、運営者の操作の記録に1年残します。'];
/** いまの規約の番号 */
export const TERMS = CHANGES.length;
export const changesSince = (agreed: number) => CHANGES.slice(agreed);
