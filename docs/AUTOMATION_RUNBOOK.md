# 自動化ランブック（旅行記事生成・X投稿）

最終更新: 2026-12-20（DSH 日次記事執筆に変更）

## 全体像
```
content/topics.json（旅行テーマ）
  └─ DSH Content Writer（毎日 10:00 JST・launchd）→ 調査 → content/generated/articles.json (review)
        └─ 人がレビューして published 化 → デプロイ（手動）
              └─ pnpm jobs:social-draft → promotions/queue.json (needs_review)
                    └─ pnpm social:approve --id ... --actor ...   ← 人手ゲート
                          └─ pnpm social:publish （SOCIAL_PUBLISH_ENABLED=true + Webhook）
```

## スイッチ（既定はすべてOFF）
| 変数 | 効果 |
|---|---|
| `CONTENT_AUTO_PUBLISH_ENABLED` | 記事の自動公開。実LLM・スコア85以上・出典verifiedのみ |
| `SOCIAL_PUBLISH_ENABLED` | Webhookへの投稿送信 |
| `SOCIAL_PAID_PARTNERSHIP_SUPPORTED` | Xの開示設定を保証できる場合のみtrue |
| `AFFILIATE_LINKS_ENABLED` | 将来の成果リンク配信（未実装） |

## 記事の生成
日次の記事下書きは **DSH Content Writer** が担当する（下の「DSH Content Writer」参照）。
`pnpm jobs:article-draft` はローカル検証用に残しているが、GitHub Actions の日次実行からは外した。

```bash
# 旧: キー未設定ならモック（公開されません）。日次運用では使わない
pnpm jobs:article-draft

# 実LLM（OpenRouter）
OPENROUTER_API_KEY=... OPENROUTER_MODEL=... pnpm jobs:article-draft
```
- 生成物: `content/generated/articles.json`（`review` は非公開）
- 監査ログ: `var/ai/audit.jsonl`（Git管理外）
- モック生成の下書きは記事ではないため、コミットに含めない（`tests/unit/generated-records.test.ts` で検査）
- トピックは `content/topics.json` に追加する（カテゴリは旅行カテゴリのみ）

## 記事の公開
1. main の差分で本文・出典・数値・営業時間の表現を確認する。
2. `state` を `published`、`article.status` を `published` にし、`reviewedAt`/`publishedAt` を設定。
3. ビルドが通り、CI が成功することを確認してデプロイする（デプロイは手動）。

## X投稿
```bash
pnpm jobs:social-draft                 # 下書き生成（PR表記付き）
pnpm social:approve --id promo-xxxx --actor "担当者名"   # 人手承認
pnpm social:publish                    # Webhook設定 + SOCIAL_PUBLISH_ENABLED=true のときのみ
```
- 承認待ちは `var/promotions/queue.json`（または `pnpm social:approve` の一覧）で確認できる。管理画面は静的配信のため公開していない。
- 同一内容は `contentHash` で二重送信を防止する。
- Paid Partnership開示を保証できない間は、PR投稿は**手動投稿**に回す。

### Buffer 公式API（下書き作成のみ）

`scripts/buffer-draft.ts` が Buffer の GraphQL API（`https://api.buffer.com`）で**下書き**を作る。
予約・即時投稿は実装していない（公開は人間が Buffer 上で行う）。

```bash
pnpm social:buffer-draft                  # approved のみ
pnpm social:buffer-draft --include-review # needs_review も下書き化（Buffer上で確認して公開）
```

- 必要env（`.env.local`、Git管理外）: `BUFFER_ACCESS_TOKEN` / `BUFFER_ORGANIZATION_ID` / `BUFFER_X_CHANNEL_ID`
- 接続先: アカウント `soccer_620` / org `69610e0dcef02c18dd40cea0` / X `bts_95_y`（channel `6af703b962b70b94b019f763`）
- 事前チェック（`src/lib/social/buffer.ts`）: 280文字・PR表記・**localhost等の非公開URLを拒否**
- 同一本文の下書きがあれば作成しない。作成した post id は queue の `externalPostId` に記録する
- 注意: ここまでが「下書き作成」

### 予約投稿（1日1本・JST 20:00）

```bash
pnpm social:schedule                          # 未予約の1件を、空いている翌日以降の枠に予約
pnpm social:schedule --dry-run                # 枠の確認だけ
SOCIAL_SCHEDULE_PER_RUN=5 pnpm social:schedule # まとめて枠を埋める
```

- 既存の予約枠（Buffer上の `dueAt`）と重ならない日を自動で選ぶ
- 記事URLは `NEXT_PUBLIC_SITE_URL` を使う（未設定だと localhost になる）

### 毎日の自動運用（launchd）

`com.sougakuhikaku.social-auto` が毎日 09:00 JST に `scripts/social-auto.sh` を実行する。

1. `pnpm jobs:social-draft` … 新しい公開記事があればX下書きを作る（`SOCIAL_DRAFTS_PER_DAY`、既定2）
2. `pnpm social:schedule` … 未予約の下書きを1本だけ空き枠に予約（`SOCIAL_SCHEDULE_PER_RUN`、既定1）

- ログ: `var/logs/social-auto-YYYY-MM-DD.log`
- 手動実行: `bash scripts/social-auto.sh`
- 停止: `launchctl unload ~/Library/LaunchAgents/com.sougakuhikaku.social-auto.plist`
- 記事は公開後 `publishedArticles` に載った時点で下書き対象になる（未公開記事は投稿されない）

### 投稿文の方針

- 構成: フック → 本文 → URL → ハッシュタグ（**ツイート本文にPR表記は付けない**）
- 開示は記事側で行う（記事ページの `DisclosureNote` と `/disclosure`）。2026-11-15 の本人判断による
- 書き出しの作り方（Claude との相談で整理した考え方）
  1. 読者の迷いを1つに絞る（記事の要約ではなく「どこで手が止まるか」から書く）
  2. 常識を1つ裏返す（「写真で選ぶ」「全部回る」を否定し、記事で裏づけられる範囲に留める）
  3. 判断の順番を提示する（何を選ぶかより、何から決めるか）
  4. 読んだ後に何を決められるかを1行で想像させる
  5. 記事固有の具体物（地名・条件）を1つ入れる。差し替えても通じる文は弱い
- 型が固定化すると同じ投稿に見えるので、数投稿ごとに切り口を入れ替える
- 記事ごとの文面は `content/social-hooks.json` に手書きする（無い記事はテンプレートにフォールバック）
- 構成の詳細: 数値・体験談は足さない
- 280文字に収める。数値・体験談・順位は足さない（記事のタイトル・要約・URLだけを使う）
- カテゴリ別タグ（`#ソウル` `#韓国ホテル` など）＋ `#韓国旅行`
- PR表記は必須。Xの Paid Partnership 開示は Buffer API にフィールドが無く設定できないため、必要な場合は Buffer UI で確認する

## コンテンツBot（GitHub Actions・毎日06:00 JST）

`Content Bot (social & report)` が毎朝、X投稿の下書き・鮮度監査・日次レポートを実行する。
**記事の下書き生成は 2026-12-20 にこのワークフローから外した**（DSH Content Writer へ移行）。

- 旧 `Generate AI drafts` ステップは `OPENROUTER_API_KEY` 未設定時に `provider: "mock"` の
  記事を生成し、main に11本マージしていた。モックは表示確認用の骨組みで記事ではないため停止した。
- 旧ステップが生成していた記事は未公開の review 下書きのみだったため、公開ページへの影響はない。
- 自動公開はしない（`CONTENT_AUTO_PUBLISH_ENABLED=false`）。公開は人がレビューして `published` に変える。
- 手動実行: `gh workflow run content-bot.yml --ref main`
- このワークフローは main へコミットしない（`contents: read`）。記事下書きのコミットは DSH ジョブが行う。

## launchd（外部ボリュームのまま動かす）

リポジトリは外部ボリューム `/Volumes/MOVESPEED` にある。指定時刻にボリュームが
マウントされていないと、`WorkingDirectory` を持たないジョブは起動できず
`EX_CONFIG(78)` で失敗する（2026-12-01に両ジョブで実測）。

そこで **launchd → 内蔵ディスク上のスタブ → DSH 同梱 Node → リポジトリ** の4段構えにした。

```
launchd（plist は WorkingDirectory を持たない）
  └─ $HOME/Library/Application Support/sougakuhikaku/run.sh   ← 内蔵ディスク。ボリュームを最大30分（DSH）/10分（social）待つ
       └─ .../runner.js（DSH 同梱 Electron を ELECTRON_RUN_AS_NODE=1 で起動）
            └─ $REPO/scripts/launchd-run.sh <job>              ← 当日1回だけ実行（マーカーで二重実行を防ぐ）
                 ├─ social-auto     … 09:00 毎日 + WatchPaths（DRY_RUN=1）
                 └─ content-writer  … 10:00・20:00 毎日 + ログイン時（DSH headless）
```

- **TCC 対策**: launchd 直下の `/bin/bash` は外部ボリューム上のスクリプトを
  `Operation not permitted` で開けない（2026-12-20 実測）。DSH の Electron を親プロセスにすると
  子プロセス（bash / git / pnpm）までアクセスできるため、stub は `runner.js` を DSH 同梱 Node で起動する。
  スタブを直接 bash 実行する旧方式に戻すと、この環境では動かない。
- `scripts/install-launchd.sh` が内蔵ディスクに `run.sh` と `runner.js` を生成する。
- DSH のアプリパスは既定で `/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness`。
  異なる場合は `DSH_APP_BIN=/path/to/... bash scripts/install-launchd.sh` で上書きできる。
- **DSH ジョブは `WatchPaths` を使わない**。FSEvents は再帰的で、`/Volumes` を監視しても
  ボリューム配下のファイル変更（ジョブ自身のログやビルド成果物）で何度も起動してしまう
  （2026-12-20 実測: 10分間で runs が6回に増えた）。代わりに
  `RunAtLoad`（ログイン時）と 10:00 / 20:00 の定時、そして stub の最大30分待機で取りこぼしに備える。
  当日すでに成功していればマーカーで即終了する。
- `social-auto` は従来の `WatchPaths`（`/Volumes`）を残している（`DRY_RUN=1`）。
  こちらもマーカーで当日1回に制限される。
- 当日すでに実行済みなら `var/logs/.launchd-<job>-YYYY-MM-DD.done` で止める。失敗時はマーカーを作らず次回再試行。
- ログ: `~/Library/Logs/sougakuhikaku/<job>.log`（内蔵ディスク。ボリューム未マウントでも残る）

### 導入・確認

```bash
bash scripts/install-launchd.sh --dry-run   # 書き込まれる内容の確認（変更なし）
bash scripts/install-launchd.sh             # 導入（~/Library に書き込む）
bash scripts/install-launchd.sh --uninstall # 撤去

DRY_RUN=1 FORCE=1 bash scripts/launchd-run.sh social-auto   # 公開投稿なしの動作確認
FORCE=1 bash scripts/launchd-run.sh social-auto             # 本番相当（Bufferへ予約する）
```

- `FORCE=1` は「今日は実行済み」を無視する。`DRY_RUN=1` は Buffer への書き込みをせず予約枠の確認だけ。
- 状態確認: `launchctl print gui/$(id -u)/com.sougakuhikaku.social-auto | grep -E 'state|runs|last exit'`
- 記事側の状態確認: `launchctl print gui/$(id -u)/com.sougakuhikaku.dsh-content-writer | grep -E 'state|runs|last exit'`
- 注意: X投稿の再開は本人承認のゲート。導入しても、承認するまで `DRY_RUN` で運用するか、ジョブを止めておく。
- 注意: 外部AI（DSH `content-writer` プロファイル）は `ZAI_API_KEY` が必要。未設定だと exit 1 で止まる。

## 鮮度監査
```bash
pnpm jobs:audit   # var/reports/content-audit.json
```
- 出典の再確認・長期間未更新の記事・古い下書きを検出する。
- 検出結果を元に記事を更新し、`updatedAt` と出典の `checkedAt` を更新する。

## レポート
```bash
pnpm jobs:report          # 日次（var/reports/daily-YYYY-MM-DD.md）
pnpm jobs:weekly-report   # 週次
```
- 成果CSV（`var/asp/conversions.csv`）が無い場合は「未取り込み」と表示し、0円とは書かない。
- 通貨が異なる成果は合算しない。

## 障害時
1. 該当スイッチを `false` にする。
2. `promotions/queue.json` の該当投稿を `paused` にする。
3. 誤った記事は `content/generated/articles.json` から削除して再ビルド。
4. 原因・影響・再発防止を `docs/PROGRESS.md` に記録する。

## DSH Content Writer（毎日・調査つき記事執筆）

launchd が毎日 10:00 JST に `scripts/dsh-content-writer.sh` を起動し、
DSH headless プロファイル `content-writer`（zai / glm-5.3-flash）が
`scripts/content-writer-prompt.md` の手順で記事を1本生成して main にコミット・push する。

- 手動実行: `bash scripts/dsh-content-writer.sh`（ログは `var/logs/`）
- スケジュール: `~/Library/LaunchAgents/com.sougakuhikaku.dsh-content-writer.plist`
  - 停止: `launchctl bootout gui/501/com.sougakuhikaku.dsh-content-writer`
  - 開始: `launchctl bootstrap gui/501 ~/Library/LaunchAgents/com.sougakuhikaku.dsh-content-writer.plist`
- トピック: `content/user-requests.md` のリクエストを最優先、なければ `content/topics.json` の `queued`。
  キューが5件未満なら、Search Console の機会クエリ・薄い記事・宿泊/体験/買い物の不足テーマから補充する。
- 記事は `review` 状態で保存（自動公開なし）。公開は `docs/CONTENT_REVIEW_QUEUE.md` の人手ゲートで行う。
- 1回の実行で1本。失敗時は終了コードを返し、当日の再実行マーカーを作らない（`scripts/dsh-content-writer.sh`）。
- 画像: 既存 `public/images/` を優先し、追加する場合はライセンス確認済みのフリー素材のみ（出典は `docs/CREDITS.md`）。
- ブラウザ調査に使ったタブはエージェントが終了時に閉じる。
- 認証情報: `ZAI_API_KEY` は環境変数 → launchctl → `~/.dsh/.credentials.yaml` の refs の順に解決。Gitにはコミットしない。
