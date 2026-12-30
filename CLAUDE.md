# このリポジトリで作業するAIへの決まり

- GitHub Copilotを、点検、issueの割り当て、GitHub Actionsで使わない。
- 設計は [docs/design.md](docs/design.md) にある。
- pushの前に、`npm run typecheck`、`npm test`、`npm run test:worker`、`npm run check:secrets` を通す。
- 公開リポジトリなので、鍵と個人の情報を書かない。
- `develop` への取り込みは、Pull Requestを通す。
