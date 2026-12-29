# 控えと、戻し方

データを前の時点に戻すときの手順です。戻すと、控えのあとに退会した人や、終わったマッチも復活します。消し直してから開けます。

まだどこにも公開していないので、本番では動かしていません。手元では `npm run test:restore` で、控えを取るところから片付けが終わるところまでを確かめています。

## 控えになるもの

| もの | 控え | 戻せる範囲 |
|---|---|---|
| データベース(D1) | [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)。設定しなくても、いつも動いている | 無料枠は7日前まで。有料の契約は30日前まで |
| まちがえて消したデータベース | [消してから7日以内なら、取り消しを頼める](https://developers.cloudflare.com/changelog/post/2026-10-23-undelete-seven-day-window/) | 中身がいつの時点に戻るかは、資料に書かれていない |
| 画像(KV) | ない。Time Travel はデータベースだけを戻す | 戻せない。本人に送り直してもらう |
| `APP_SECRET` | ない。[入れたあとは、画面でもコマンドでも読めない](https://developers.cloudflare.com/workers/configuration/secrets/) | 戻せない。入れるときに、別の安全な場所にも残す |

- `APP_SECRET` をなくすと、控えがあっても、メールアドレスと会話を読めず、だれもログインできません。
- 消したデータも、控えには最長7日残ります。有料の契約にすると30日に延びて、設計の「7日分」と合わなくなります。契約を変える前に、設計を見直します。
- ふだんは、ファイルの控えを作りません。作っている間は[ほかの読み書きが止まり](https://developers.cloudflare.com/d1/best-practices/import-export-data/)、個人の情報が手元に残るからです。

## 戻す手順

先に、戻す時刻を決めます。壊れる直前にします。前に戻すほど、新しい登録とメッセージが多く失われます。下では `2027-02-10T03:00:00Z` としています。

ファイルはすべて `.tmp/` に置きます。ここはリポジトリに入りません。

### 1. 閉じる

```bash
npm ci && npm run build && mkdir -p .tmp
npx wrangler deploy scripts/closed.ts
```

どの画面も「ただいま手入れをしています」になり、定期の片付けも止まります。動いていた片付けが終わるまで、5分待ちます。

### 2. いまのデータを取っておく

```bash
npx wrangler d1 export seven-days-app --remote --output=.tmp/now.sql
```

控えのあとに退会した人、ブロック、運営による停止を、戻したあとに当て直すために使います。壊れているデータでも、必ず取ります。

取れないときは、戻したあとに開けません。だれが退会したのかを確かめる方法がないので、先に進まず、どうするかを決めます。

### 3. 戻す

```bash
npx wrangler d1 time-travel restore seven-days-app --timestamp=2027-02-10T03:00:00Z
npx wrangler d1 migrations apply seven-days-app --remote
```

- いまのデータの上に戻します。別の場所に写すことはできません。
- 取り消すための印(bookmark)が画面に出るので、書き留めます。まちがえたときは `--bookmark=<印>` で、戻す前に戻れます。
- 表の形も前に戻ります。2つ目のコマンドで、いまの形にそろえます。

### 4. 復活したものを消し直す文を作る

```bash
npx wrangler d1 export seven-days-app --remote --output=.tmp/back.sql
npx wrangler kv key list --binding=FILES --remote > .tmp/keys.json
node scripts/restore.mjs fix .tmp/now.sql .tmp/back.sql .tmp/keys.json > .tmp/fix.sql
```

種類ごとの件数が画面に出ます。

| 種類 | すること |
|---|---|
| 退会した人 | もう一度退会にする。首都圏の外で待つことにした人の、登録の途中の行も同じ |
| 退会した時刻 | 残す30日を、本当に退会した時から数える |
| 運営が止めた人、登録を断る人、ブロック、一度マッチした2人 | 当て直す |
| 控えのあとのマッチ | 残り時間を変えずに入れ直す。会話は戻らない |
| 途中で終わったマッチ | 終わったときの時刻で、また終わりにする |
| 2人とも「会った」を押したマッチ | 時計を外し直す |
| 通報、運営の記録、首都圏の外で待つ人 | いまのデータに合わせる |
| ログイン | 全員やり直しにする |
| 画像がない写真、画像がない年齢確認 | 行を片付けて、送り直してもらう |
| どこからも使われない画像 | 消す |

件数が多すぎる種類は、壊れたデータを写そうとしているかもしれません。`.tmp/fix.sql` は種類ごとに見出しが付いているので、おかしい種類だけを消してから次に進みます。画像の一覧が空のまま進むと、すべての写真の行が消えます。`.tmp/keys.json` に中身があることも確かめます。

### 5. 当て直して、片付ける

```bash
npx wrangler d1 execute seven-days-app --remote --file=.tmp/fix.sql
npx wrangler deploy scripts/closed.ts --var CLEAN:1
```

2つ目のコマンドで、閉じたまま、5分ごとの片付けだけが動きます。期限の過ぎたマッチと、退会した人の情報は、ここで消えます。1回に退会にするのは10人、消す画像は20枚、年齢確認は5件までです。

5分より長く待ってから、4の3つのコマンドをもう一度動かします。0件でない種類があれば、`fix.sql` を当て直して、また待ちます。画像の一覧は、[消してから変わるまで60秒以上かかることがあります](https://developers.cloudflare.com/kv/concepts/how-kv-works/)。4で見出しごと消した種類は、0件にならなくてかまいません。

最後に、期限の過ぎたマッチが残っていないことを確かめます。0なら終わりです。

```bash
npx wrangler d1 execute seven-days-app --remote --command="SELECT COUNT(*) AS n FROM matches WHERE ended_at IS NULL AND expires_at <= unixepoch() * 1000"
```

### 6. 開ける

```bash
npx wrangler deploy
rm -r .tmp
```

`.tmp/` には個人の情報が入っているので、必ず消します。

## 戻しても、元どおりにならないもの

- 控えのあとに登録した人は、もう一度登録します。ブロックと「二度と出さない」決まりは、登録し直しても続きます。
- 控えのあとのメッセージ、いいね、プロフィールの変更は失われます。控えのあとに登録した人とのマッチも失われますが、登録し直せば、また相手に出ます。
- 控えのあとに年齢確認が終わった人は、画像を消しているので、送り直しになります。その案内のメールが届きます。
- 残り24時間のお知らせが、もう一度届くことがあります。
- 月ごとの件数が、少しずれることがあります。

## ファイルの控えから、別のデータベースに戻す

表の形を大きく変える前などに `d1 export` で取ったファイルは、別のデータベースに戻せます。1つの文は[100KBまで](https://developers.cloudflare.com/d1/platform/limits/)なので、会話を添えた通報があると、そのままでは読み込めません。`pack` で分けてから入れます。

```bash
npx wrangler d1 create seven-days-app-2
node scripts/restore.mjs pack .tmp/saved.sql > .tmp/packed.sql
npx wrangler d1 execute seven-days-app-2 --remote --file=.tmp/packed.sql
npx wrangler d1 export seven-days-app-2 --remote --output=.tmp/back.sql
node scripts/restore.mjs count .tmp/saved.sql .tmp/back.sql
```

すべての表が「同じ」になれば、件数が合っています。本番をこちらに切り替えるときは、1と2を先に済ませます。`wrangler.jsonc` の `database_name` と `database_id` を書きかえたら、表の形をそろえるところから先を、新しい名前で進めます。

取ったファイルは、7日以内に消します。
