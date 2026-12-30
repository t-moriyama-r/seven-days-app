# 公開の手順

会員を迎えるまでにそろえるものと、Cloudflareに置く手順、アプリを入れ替える手順、前の形に戻す手順です。まだどこにも公開していません。

値は書かず、設定の名前だけを書いています。`<ドメイン>` のようなかっこの中は自分の値に置きかえます。この文書にもissueにも、鍵、名前、アドレス、電話番号は書きません。

公開したあとの毎日の確認と、困ったときの動き方は [operations.md](operations.md) にあります。

## 公開の前にそろえるもの

すべてに印が付くまで、会員を入れません。

| 済んだ | そろえるもの | 済んだと言えるとき | issue |
|---|---|---|---|
| ☐ | アプリの名前 | `src/core/config.ts` の `serviceName` と `mailFromName` に入れた | [#21](https://github.com/t-moriyama-r/seven-days-app/issues/21) |
| ☐ | 料金 | 無料で始めると決めた。料金を取るなら、支払いの画面と表示ができるまで公開しない | [#22](https://github.com/t-moriyama-r/seven-days-app/issues/22) |
| ☐ | 運営者名、住所の見せ方、連絡先 | `/terms` と `/privacy` に「未定」が残っていない。氏名か名称と住所は、本人が知ることのできる状態にするか、聞かれたら遅れずに答える決まり[6] | [#23](https://github.com/t-moriyama-r/seven-days-app/issues/23) |
| ☐ | Cloudflareのアカウント | 運営する本人が作り、2段階の確認を入れた | [#24](https://github.com/t-moriyama-r/seven-days-app/issues/24) |
| ☐ | ドメイン | 買って、Cloudflareで使えるようにした | [#24](https://github.com/t-moriyama-r/seven-days-app/issues/24) |
| ☐ | メール | Resendから使ってよいと返事をもらい、ドメインを登録し、自分あてに届くことを見た | [#25](https://github.com/t-moriyama-r/seven-days-app/issues/25) |
| ☐ | 警察への届出 | 事務所の場所を受け持つ警察署に出した。期限は始める日の前日[1][2][5] | [#26](https://github.com/t-moriyama-r/seven-days-app/issues/26) |
| ☐ | 総務省への届出 | 本社の場所を受け持つ総合通信局に出した。始める前に出す[3][4] | [#27](https://github.com/t-moriyama-r/seven-days-app/issues/27) |
| ☐ | 規約とプライバシーポリシー | 専門家の確認が終わり、直しを入れ、「公開前の下書きです」の表示を `src/routes/public.tsx` から外した | [#28](https://github.com/t-moriyama-r/seven-days-app/issues/28) |
| ☐ | iPhoneの実機 | 登録からチャットまでを触り、見つかった崩れを直した。手順の7のあとに行う | [#29](https://github.com/t-moriyama-r/seven-days-app/issues/29) |
| ☐ | Cloudflare Access | 運営の画面が、決めた人だけに開く。手順の6 | [#24](https://github.com/t-moriyama-r/seven-days-app/issues/24) |
| ☐ | Turnstile | ログインの画面に確認が出る。手順の2と4 | [#24](https://github.com/t-moriyama-r/seven-days-app/issues/24) |
| ☐ | 外の見張り | `/up` が200でなくなったら知らせが来る。手順の9 | [#15](https://github.com/t-moriyama-r/seven-days-app/issues/15) |
| ☐ | 弁護士に確かめること | [operations.md](operations.md) の「弁護士に確かめること」に、すべて答えがある | [#28](https://github.com/t-moriyama-r/seven-days-app/issues/28) |

- マッチと新しいメッセージをメールで知らせるか([#20](https://github.com/t-moriyama-r/seven-days-app/issues/20))は、決まっていなくても公開できます。あとから足すと、メールの数が増えます。[limits.md](limits.md) の目安も直します。
- 警察と総務省への届出は、別のものです。片方を出しても、もう片方の代わりにはなりません。
- 事務所が都外にあるときは、警視庁の案内ではなく、その県の警察の案内を見ます。

## 設定の名前

### 秘密の値として入れるもの

`npx wrangler secret put <名前>` で入れます。コマンドの中に書くと手元の記録に残るので、値は画面で聞かれたときに貼ります。

| 名前 | 何か | 入れないと |
|---|---|---|
| `APP_SECRET` | 暗号化と照合に使う値。32文字以上 | どの画面も開かない |
| `MAIL_KEY` | Resendの鍵 | メールが1通も出ず、だれもログインできない |
| `MAIL_FROM` | 送る元のアドレス | 同じ |
| `OPERATOR_EMAIL` | 通報や年齢確認の知らせを受けるアドレス | **エラーにならないまま、知らせが届かない** |
| `TURNSTILE_SECRET` | Turnstileの秘密の値 | `TURNSTILE_SITE` だけがあると、どの画面も開かない |

`MAIL_FROM` と `OPERATOR_EMAIL` は秘密の値ではありませんが、ここに入れます。`wrangler.jsonc` は公開のリポジトリにあり、アドレスを書くと `npm run check:secrets` も止まるからです。

`APP_SECRET` は入れたあとに読み出せません。なくすと、控えがあっても会話とメールアドレスを読めなくなります([backup.md](backup.md))。入れるときに、パスワード管理のアプリなど別の安全な場所にも残してください。

### `wrangler.jsonc` に書くもの

| 名前 | 何か |
|---|---|
| `database_id` | 作ったデータベースの番号 |
| `kv_namespaces` の `id` | 作った画像の置き場所の番号 |
| `routes` | アプリを開くドメイン。いまは書かれていない |
| `vars` の `ACCESS_TEAM` | Cloudflare Accessのチーム名 |
| `vars` の `ACCESS_AUD` | 運営の画面を守るAccessのアプリの番号(AUD) |
| `vars` の `TURNSTILE_SITE` | Turnstileのサイトキー。`TURNSTILE_SECRET` と必ず一緒に入れる |

Cloudflareの画面から `vars` を変えても、次に `wrangler deploy` をしたときに消えます。変えるときは `wrangler.jsonc` を直します。秘密の値は消えません。

### `src/core/config.ts` に書くもの

| 名前 | 何か |
|---|---|
| `config` の `serviceName`、`mailFromName` | アプリの名前と、メールの差出人の名前 |
| `LEGAL` の `operator`、`address`、`contact` | 運営者名、住所の文、連絡先 |
| `LEGAL` の `startDate`、`court`、`damagesYen`、`dataCountries`、`mailService` | 施行日、裁判所、賠償の上限、データを置く国、メールの会社 |
| `LEGAL` の `closeNoticeDays`、`changeNoticeDays`、`backupDays` | 終了と変更を知らせる日数、控えの日数。いまの値は案 |

`config.ts` も公開のリポジトリにあります。`contact` に本物のアドレスを書くと `npm run check:secrets` が止まります。リポジトリに置くか別の入れ方を作るかを [#23](https://github.com/t-moriyama-r/seven-days-app/issues/23) で決めるまで、運営者の情報は入れないでください。

## どこまで確かめたか

2026年12月30日に、wrangler 4.177.0を使って手元で確かめました。

| コマンド | 確かめたこと |
|---|---|
| `npm ci`、`npm run typecheck`、`npm test`、`npm run test:worker`、`npm run build` | 最後まで通る |
| `npx wrangler deploy --dry-run` | 組み立てられ、使う設定の名前が出る。`routes` と `vars` を足した設定でも通る |
| `npx wrangler deploy scripts/closed.ts --dry-run` | 閉じた画面も組み立てられる |
| `npx wrangler d1 migrations list`、`apply`(`--remote` を `--local` にかえて) | 空のデータベースに、すべての表ができる。もう一度見ると、残りは0になる |
| `npx wrangler d1 execute`(`--local`) | この文書と operations.md の問い合わせが動く |
| `/up`、`/admin`、`/terms` を開く `curl` | 手元に置いたアプリで、下の表のとおりの番号が返る |

**次のものは公開のときに初めて動かします。** 本物のCloudflareにつながないと確かめられないため、手元では `--help` で名前と使い方だけを見ました。

- `wrangler login`、`whoami`、`d1 create`、`kv namespace create`
- `--dry-run` を付けない `wrangler deploy` と、`routes` によるドメインのつなぎ
- `wrangler secret put`、`secret list`
- `--remote` を付けた `wrangler d1` のコマンド、`d1 time-travel info`
- `wrangler deployments list`、`wrangler rollback`、`wrangler tail`
- Cloudflare Access、Turnstile、Resendの画面での操作

思ったとおりに動かなかったら、先に進まず、この文書を直してから続けます。

## 手順

`--remote` を付けないと、`wrangler d1` は手元のデータベースだけを変えます。本番のつもりで動かすときは、付いているかを見ます。

### 1. 手元で確かめて、置き場所を作る

```bash
git switch release && git pull --ff-only
npm ci
npm run typecheck && npm test && npm run test:worker
npx wrangler login
npx wrangler whoami
npx wrangler d1 create seven-days-app
npx wrangler kv namespace create FILES
```

`whoami` に、このアプリのためのアカウントが出ることを見てから、`d1 create` に進みます。

### 2. 設定を書く

作ったときに出た番号とドメインを `wrangler.jsonc` に入れます。Accessのアプリ(手順の6)とTurnstileのサイトは、Cloudflareの画面で先に作り、値を控えます。

```jsonc
"routes": [{ "pattern": "<ドメイン>", "custom_domain": true }],
"vars": { "ACCESS_TEAM": "<名前>", "ACCESS_AUD": "<番号>", "TURNSTILE_SITE": "<サイトキー>" },
```

変更はほかと同じようにPull Requestで `develop` に入れてから `release` に取り込みます。取り込んだあとの手元で、組み立てられるかを見ます。

```bash
npm run build
npx wrangler deploy --dry-run
```

`env.DB` と `env.FILES` の番号が0のままなら、入れ忘れです。

### 3. 閉じた画面を置く

```bash
npx wrangler deploy scripts/closed.ts
```

どのアドレスを開いても「ただいま手入れをしています」と出ます。設定がそろう前のアプリを、だれにも見せないためです。

### 4. 秘密の値を入れる

`APP_SECRET` は、パスワード管理のアプリで作るか、次のコマンドで作ります。

```bash
openssl rand -base64 48
```

作った値を別の安全な場所に残してから、1つずつ入れます。

```bash
npx wrangler secret put APP_SECRET
npx wrangler secret put MAIL_KEY
npx wrangler secret put MAIL_FROM
npx wrangler secret put OPERATOR_EMAIL
npx wrangler secret put TURNSTILE_SECRET
npx wrangler secret list
```

最後のコマンドで、5つの名前がすべて出ることを見ます。値は出ません。

`APP_SECRET` は、会員が登録したあとに入れ直しません。入れ直すと、それまでの会話とメールアドレスを読めなくなります。

### 5. 表を作る

```bash
npx wrangler d1 migrations list seven-days-app --remote
npx wrangler d1 migrations apply seven-days-app --remote
npx wrangler d1 migrations list seven-days-app --remote
```

最後に「No migrations to apply!」と出れば、すべて当たっています。**表は必ずアプリより先に作ります。** 表が古いままアプリだけを新しくすると、定期の片付けが失敗し、`/up` が503を返します。手元で逆の順にして確かめた結果です。

### 6. 入口を守る

Cloudflare Accessのアプリを2つ作ります。どちらも、入れる人は決めたメールアドレスだけにします。

| 守るところ | いつまで |
|---|---|
| `<ドメイン>/admin` と、その下のすべて | ずっと。この番号を `ACCESS_AUD` に入れる |
| `<ドメイン>` の全体 | 試しに動かす間だけ。会員を迎えるときに外す |

アプリの側でもAccessの署名を確かめています。設定がないか、番号が違うと、運営の画面は「ページが見つかりません」になります。

### 7. アプリに入れ替える

```bash
npx wrangler deploy --message "<何を変えたか>"
```

ここから先は運営者と、試すのを頼んだ人だけが開ける状態です。届出が終わるまでは、会員を入れません。

### 8. 動きを確かめる

`curl` の3つはAccessのドメイン全体の守りを外したあとに、もう一度動かします。守りがある間は、どれもAccessの画面に送られます。

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://<ドメイン>/up
curl -sS -o /dev/null -w '%{http_code}\n' https://<ドメイン>/admin
curl -sS https://<ドメイン>/terms | grep -cE '未定|公開前の下書き'
```

| 見ること | 合っているとき |
|---|---|
| `/up` | 置いた直後は503。5分ごとの定期処理が1回終わると200になる |
| `/admin` | 200が返らない。ブラウザーではAccessの画面が出て、決めた人が入ると「はじめ」が開く |
| `/terms` | 0。1以上なら、まだ公開できない。アドレスを `/privacy` にかえて、もう一度見る |
| 運営の「はじめ」 | 「定期の片付けは動いています」と出る。赤い文がない |
| ログイン | Turnstileの確認が出る。確認コードのメールが届く |
| 登録と年齢確認 | 登録を最後まで進めると、`OPERATOR_EMAIL` に知らせが届く。画像を運営の画面で確かめ、結果のメールが届く |
| 通報 | 試した人どうしでマッチして通報し、`OPERATOR_EMAIL` に知らせが届く |
| 運営の「操作の記録」 | いま行った操作が残っている |
| iPhoneの実機 | 写真の選び方と、文字を打つときの画面([#29](https://github.com/t-moriyama-r/seven-days-app/issues/29)) |
| 使用量 | CloudflareとResendの画面で、その日の量が見える |

年齢確認を試すときも、書類の氏名、住所、顔、番号は隠します。

うまくいかないときは、`npx wrangler tail` で記録を見ながら同じ操作をします。記録には会員の情報も会話も出ないように作っています。

### 9. 会員を迎える

1. 上の「公開の前にそろえるもの」に、すべて印が付いていることを見ます。
2. 試した人はマイページから退会します。件数の記録は残るので、次のコマンドで消します。会員を入れたあとは、このコマンドを使いません。

   ```bash
   npx wrangler d1 execute seven-days-app --remote --command="DELETE FROM stats"
   ```

3. Accessの、ドメイン全体の守りだけを外します。`/admin` の守りは残します。
4. ログインしていないブラウザーで、手順の8の `curl` をもう一度動かします。
5. 外の見張りに `https://<ドメイン>/up` を入れます。5分ごとに開き、200でなければ知らせるようにします。
6. その日のうちに、運営の画面を何度か見ます。書類の画像は72時間で消えます。

## 入れ替える(2回目から)

確かめる、表を当てる、アプリを入れ替える、の順に進めます。

```bash
git switch release && git pull --ff-only
npm ci
npm run typecheck && npm test && npm run test:worker
npm run build
npx wrangler deploy --dry-run
npx wrangler d1 migrations list seven-days-app --remote
```

残りの表があれば、先に当てます。1つ目のコマンドで出る印(bookmark)は、データがおかしくなって [backup.md](backup.md) の手順で戻すときに使うので、書き留めておいてください。

```bash
npx wrangler d1 time-travel info seven-days-app
npx wrangler d1 migrations apply seven-days-app --remote
```

そのあと、アプリを入れ替えます。

```bash
npx wrangler deploy --message "<何を変えたか>"
```

- 表を当ててからアプリを入れ替えるまでは、前のアプリが新しい表で動きます。列や表を足すだけの変更なら、そのまま動きます。2026年12月30日に、`0006` から `0008` がない前のアプリを、いまの表で動かして、画面と定期処理が動くことを見ました。
- 列を消す、名前を変える、値の意味を変える変更は、2回に分けます。1回目で使うのをやめたアプリに入れ替え、2回目で列を消します。
- 途中の1つが失敗すると、その1つだけが取り消され、前の分は当たったままになります。アプリは入れ替えずに、原因を直します。
- 終わったら、`/up` が200で、運営の「はじめ」に赤い文がないことを、10分後にもう一度見ます。

## 前の形に戻す

新しいアプリがおかしいときは、前のアプリに戻します。

```bash
npx wrangler deployments list
npx wrangler rollback <戻したいアプリの番号>
```

**戻るのはアプリだけです。表、会員のデータ、画像は戻りません。** 前のアプリは新しい表のまま動きます。

| 起きていること | すること |
|---|---|
| 画面や動きがおかしい。表は変えていないか、足しただけ | `rollback` で戻す |
| 表の列を消したか、名前を変えていて、前のアプリでは動かない | 戻さない。直したアプリを作って入れ替える。時間がかかるなら `scripts/closed.ts` で閉じる |
| データがおかしくなった、消えた | `scripts/closed.ts` で閉じ、[backup.md](backup.md) の手順で戻す。あとから入ったデータは失われる |
| 他人の情報が見えている | すぐに `scripts/closed.ts` で閉じ、[operations.md](operations.md) の「情報がもれたとき」に進む |

- 一覧には閉じた画面を置いた回も並びます。`--message` に書いた文と日時で見分けます。
- 戻したあとは `/up` と運営の「はじめ」を見ます。
- 戻しただけでは次に入れ替えたときに同じことが起きます。`develop` でも直してから、次の入れ替えに進みます。

閉じている間は期限の過ぎたものを消す定期処理も止まり、30日たった会話や、退会した人の情報を消すのが遅れます。長く閉じるときは `npx wrangler deploy scripts/closed.ts --var CLEAN:1` で、片付けだけを動かしてください。

## 出典

2026年12月30日に確かめました。写しの日付は、読んだ資料が保存された日です。

| 番号 | 資料 | 写しの日付 |
|---|---|---|
| 1 | [警視庁: 事業を始めるとき必要な書類等](https://www.keishicho.metro.tokyo.lg.jp/tetsuzuki/other/internet_iseisyokai/kaishi.html)「開始の前日までに届出してください」 | 2026-12-27 |
| 2 | [警視庁: 各種手続き](https://www.keishicho.metro.tokyo.lg.jp/tetsuzuki/other/internet_iseisyokai/steps.html)(出す先は、事務所を受け持つ警察署) | 表示なし |
| 3 | [電気通信事業法](https://laws.e-gov.go.jp/law/359AC0000000086) 第16条第1項(事業を営もうとする者の届出) | 2026-10-27 |
| 4 | [総務省: 国内の法人、個人の手続き](https://www.soumu.go.jp/menu_seisaku/ictseisaku/denkitsushin_suishin/tetsuzuki/kokunaihoujin.html) | 2026-12-29 |
| 5 | [インターネット異性紹介事業を利用して児童を誘引する行為の規制等に関する法律](https://laws.e-gov.go.jp/law/415AC0000000083) 第7条第1項(始める前の届出) | 2026-10-27 |
| 6 | [個人情報の保護に関する法律](https://laws.e-gov.go.jp/law/415AC0000000057) 第32条第1項 | 2026-10-26 |
