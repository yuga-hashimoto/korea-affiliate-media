# ADR-0006: 毎日の記事執筆を DSH Content Writer へ移行

- 日付: 2026-12-20
- 状態: 採用
- 関連: ADR-0003, `scripts/dsh-content-writer.sh`, `scripts/install-launchd.sh`, `docs/AUTOMATION_RUNBOOK.md`

## 背景
2026-12-20 の点検で、記事の自動生成が「毎日ちゃんと動いている」とは言えない状態だった。

- GitHub Actions の `Content Bot (AI drafting)` は毎日成功していたが、`OPENROUTER_API_KEY` が
  未設定のため `provider: "mock"` の記事を生成していた。モックは約500字の汎用テンプレートで、
  記事として使える内容ではなく、11本が main にマージされていた。
- `content/topics.json` のトピックを使い切った 2026-12-04 以降、日次ジョブは
  「新しいトピックがありません」で正常終了し、記事は1本も増えていなかった。
- ローカルの DSH Content Writer は週2回（月・木）の設定で、最後に記事を書いたのは 2026-11-11 だった。
  launchd ジョブは外部ボリューム（`/Volumes/MOVESPEED`）のスクリプトを `/bin/bash` で開く段階で
  TCC に `Operation not permitted` で拒否され、起動していなかった。
- さらに `scripts/install-launchd.sh` はジョブ名（`content-writer` と `dsh-content-writer`）の
  対応が取れておらず、DSH 側の plist を更新できない状態だった。

## 判断
1. **日次の記事執筆は DSH Content Writer を正とする。** 毎日 10:00 JST に1本、原則は
   `content/generated/articles.json` への新規 `review` 下書き。キューが尽きた場合は
   トピックを補充するか、既存記事の改善を1本行う。
2. **GitHub Actions から記事のモック生成ステップを外す。** `content-bot.yml` は
   X下書き・鮮度監査・日次レポートだけを回す。`pnpm jobs:article-draft` はローカル検証用に残すが、
   `provider: "mock"` のレコードをコミットしないことを unit test で検査する。
3. **launchd の実行経路を TCC 対応にする。** 内蔵ディスク上の stub が、DSH 同梱の Electron
   （`ELECTRON_RUN_AS_NODE=1`）で `runner.js` を起動し、その子プロセスとしてリポジトリ側の
   `launchd-run.sh` を実行する。bash 直実行では外部ボリュームを読めない。
4. **記事の公開ゲートは変えない。** DSH が作るのは `review` まで。`published` 化とデプロイは
   人のレビュー後に行う。モック下書きは記事ではないため削除し、同じトピックを DSH が書き直す。
5. **日次を支えるトピックを用意する。** 未使用テーマを14件追加し、キューが5件未満なら
   Search Console の機会クエリ・薄い記事・収益カテゴリの不足から補充するようプロンプトで指示する。
6. **失敗を成功扱いにしない。** `dsh-content-writer.sh` は DSH の終了コードを返し、
   失敗時は当日の再実行マーカーを作らない（`launchd-run.sh` の既存ルール）。

## 検討した代替案
- **GitHub Actions で DSH CLI を動かす**: クラウドで毎日動き、Mac の電源に依存しない。ただし
  `ZAI_API_KEY` を GitHub Secrets に追加する必要があり、ブラウザ調査を含む agent 実行の
  タイムアウト・コスト・権限管理が別途必要になるため、今回は見送った。
- **リポジトリを内蔵ディスクへ移す/ミラーを作る**: TCC を避けられるが、作業場所が二重になり
  同期事故のリスクがある。今回は既存の外部ボリューム構成を保ったまま DSH の Electron を
  親プロセスにする方法を採った。
- **DSH のネイティブ Automation（schedule）を使う**: 現在の desktop プロファイルには
  schedule プラグインが含まれず（web プロファイルにはある）、ユーザーの常用 GUI では
  そのまま使えなかった。将来 desktop にも入ったら再検討する。
- **モック下書きを残して DSH と併用する**: モックがトピックを消費し、品質の低い下書きが
  レビューキューを汚すため却下した。

## 影響
- 記事の下書きは、Mac が起動していてユーザーがログインしている日に1本増える。
  launchd は 10:00 / 20:00 の定時とログイン時（`RunAtLoad`）に起動し、ボリューム未マウント時は
  stub が最大30分待つ。`WatchPaths` は使わない（FSEvents がボリューム配下の書き込みを拾い、
  ジョブが何度も起動したため）。
- 日次実行には ZAI API の利用料が発生する（1日1本）。
- 既存の未公開モック下書き11本は削除し、その分のトピック（11件）は再び queued に戻った。
  レビューキューには実際の DSH 下書きだけが入る。
- GitHub Actions の日次ワークフローは記事を生成しなくなるため、記事の増加は
  ローカル DSH ジョブに依存する。

## ロールバック
- スケジュールを止める: `launchctl bootout gui/$(id -u)/com.sougakuhikaku.dsh-content-writer`
- 旧方式（GH Actions の記事生成）に戻す場合は `content-bot.yml` に
  `Generate AI drafts` ステップを戻し、`OPENROUTER_API_KEY` を設定する。
  ただしモックのコミットは `tests/unit/generated-records.test.ts` で拒否されるため、
  実LLMの設定が必須になる。
