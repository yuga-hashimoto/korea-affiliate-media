#!/bin/bash
# sougakuhikaku.com X投稿の自動運用（記事公開 → 下書き生成 → Buffer予約）
# 呼び出し: launchd → scripts/launchd-run.sh social-auto
# 失敗しても既存の予約は消さない（追加・予約のみを行う）
set -u

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$REPO/var/logs"
RUN_LOG="$LOG_DIR/social-auto-$(date +%Y-%m-%d).log"
mkdir -p "$LOG_DIR"

# 1日の投稿数と1回の実行で予約する本数（控えめに1本）
export SOCIAL_DRAFTS_PER_DAY="${SOCIAL_DRAFTS_PER_DAY:-2}"
export SOCIAL_SCHEDULE_PER_RUN="${SOCIAL_SCHEDULE_PER_RUN:-1}"

{
  echo "=== social-auto: $(date '+%Y-%m-%d %H:%M:%S %Z') ==="
  cd "$REPO" || exit 1

  if [ "${DRY_RUN:-0}" = "1" ]; then
    # 動作確認用: 外部（Buffer/X）へ書き込む操作は行わない
    echo "[dry-run] jobs:social-draft はスキップします"
    pnpm social:schedule -- --dry-run
  else
    # 1) 新しい公開記事があれば下書きを作る（既存はslugで重複排除）
    pnpm jobs:social-draft

    # 2) 未予約の下書きを1本だけ翌日以降に予約する
    pnpm social:schedule
  fi

  echo "=== exit code: $? / $(date '+%Y-%m-%d %H:%M:%S %Z') ==="
} >> "$RUN_LOG" 2>&1

# 90日より古い実行ログを削除
find "$LOG_DIR" -name "social-auto-*.log" -mtime +90 -delete
