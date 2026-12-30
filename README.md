# seven-days-app

マッチから7日たつと、マッチも会話も消えるマッチングアプリの試作です。名前は仮です。

2人とも「会った」を押すと、時計が止まってチャットが残ります。一度マッチした相手は、二度と出てきません。

## いまの状態

- Cloudflareと同じ環境で、登録からマッチが消えるまでをテストしています。まだどこにも公開していません。
- 画面の中だけで動く試作版もあります。
- 利用規約とプライバシーポリシーは下書きです。専門家の確認はまだ受けていません。

## 動かし方

Node.js 22が必要です。

```bash
npm ci
npm test
npm run test:worker
npm run test:browser
npm run dev
```

`npm run test:browser` は、アプリを本物のChromeで開き、登録からチャットが残るまでを通します。幅320、375、430の画面で、はみ出し、押すところの大きさ、読み上げを確かめます。通信が切れたときと、断られたときの画面も開きます。画面の画像は `.tmp/shots/` に残ります。Chromeが見つからないときは、`CHROME_PATH` に実行ファイルの場所を入れてください。

`npm run dev` は、手元のパソコンだけでアプリを動かします。確認コードのメールは送られず、コマンドの画面に出ます。

`npm test` は、架空の会員5,000人とマッチ2万件を入れて、画面ごとに読む行の数も測ります。`SCALE=4 npm test` とすると、4倍の人数で測れます。

試作版は、`npm run build:demo` のあとに `dist-demo/index.html` をブラウザーで開くと動きます。登場する人はすべて架空です。時計を進めて、マッチが消えるところを試せます。

## 中身

| 場所 | 役割 |
|---|---|
| `src/core/` | ログイン、年齢確認、暗号化など、7日の決まりに関わらない部分 |
| `src/week/` | 7日で消える決まり。時間の値は `rules.ts` にある |
| `src/worker.ts`、`src/platform.ts` | Cloudflareとのつなぎ。Cookie、画像の保存、メール、運営の確認 |
| `src/routes/` | 画面。`public.tsx`、`member.tsx`、`admin.tsx`。運営の画面のうち、本人からの頼みごとと、新しい登録の切り替えは `requests.tsx` |
| `migrations/` | データベースの表 |
| `demo/` | ブラウザーの中だけで動かす試作版 |
| `scripts/` | 組み立て、検査、手元で動かす道具。`restore.mjs` と `closed.ts` は、控えから戻すときに使う |
| `test/` | 時計を進めて確かめるテストと、Chromeで開いて確かめるテスト。番号は [設計](docs/design.md) と対応する |

公開するまでの手順と、入れ替え方、戻し方は [docs/launch.md](docs/launch.md) に、毎日の確認と、情報がもれたときや警察から照会が来たときの手順は [docs/operations.md](docs/operations.md) にあります。

会員が何人になると無料枠が足りなくなるかは [docs/limits.md](docs/limits.md) に、データの控えと戻し方は [docs/backup.md](docs/backup.md) にあります。`npm run test:restore` で、手元で最後まで確かめられます。

登録できる地域は `src/core/config.ts` の `OPEN_AREAS` で決めています。広げる前に、[docs/operations.md](docs/operations.md) の「届け出たことが変わったとき」を見ます。広げたら、運営の画面の「待っている人」から、開くのを待っていた人にメールで知らせます。規約とプライバシーポリシーに出す運営者名、連絡先、施行日は、同じファイルの `LEGAL` に入れます。本文は `src/views/legal.tsx` にあります。会員を止めるときに選ぶ理由と、本人に届く文は `src/core/stop.ts` にあります。

送る前に止める言葉のもとの判定は `src/core/moderation.ts` にあります。新しい言い方は、コードを直さずに、運営の画面の「止める言葉」から足します。公開のリポジトリなので、足した言葉や、判定をすり抜ける言い方を、コード、テスト、文書に書かないでください。ふつうの会話の例文は `src/core/words.ts` にあります。

利用規約かプライバシーポリシーの中身を変えたら、`src/core/terms.ts` に変わったところを1行足します。足すと、会員が次に開いたときに同意の画面が出ます。

## ブランチ

変更は `develop` に向けたPull Requestで取り込みます。`release` は公開用です。

## ライセンス

まだ決めていません。
