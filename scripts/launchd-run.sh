#!/bin/bash
# launchd から呼ばれる実行本体（リポジトリ側）。
# 内蔵ディスク上のスタブ（install-launchd.sh が生成）がボリュームのマウントを待ち、
# このスクリプトへ処理を渡す。ここでは「今日すでに走ったか」を判定して二重実行を防ぐ。
set -u

JOB="${1:-}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$HOME/Library/Logs/sougakuhikaku"
LOG="$LOG_DIR/${JOB:-unknown}.log"
mkdir -p "$LOG_DIR" "$REPO/var/logs" 2>/dev/null || true

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$HOME/.local/bin"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] $*" | tee -a "$LOG" >/dev/null; }

if [ -z "$JOB" ]; then
  log "jobが指定されていません"
  exit 0
fi

# 今日が対象曜日か（0=日 1=月 ... 6=土）。FORCE=1 で上書き。
weekday=$(date +%w)
case "$JOB" in
  social-auto) allowed="0 1 2 3 4 5 6" ;;
  # DSH Content Writer は毎日1本。以前は月・木のみだった（2026-12-20変更）。
  content-writer) allowed="0 1 2 3 4 5 6" ;;
  *) allowed="0 1 2 3 4 5 6" ;;
esac
if [ "${FORCE:-0}" != "1" ] && ! echo " $allowed " | grep -q " $weekday "; then
  log "$JOB は今日(曜日$weekday)の対象外。何もしません"
  exit 0
fi

marker="$REPO/var/logs/.launchd-$JOB-$(date +%Y-%m-%d).done"
if [ -f "$marker" ] && [ "${FORCE:-0}" != "1" ]; then
  log "$JOB は今日すでに実行済み（$marker）。二重実行しません"
  exit 0
fi

cd "$REPO" || { log "cd に失敗: $REPO"; exit 0; }
log "開始 job=$JOB dry_run=${DRY_RUN:-0}"

rc=1
case "$JOB" in
  social-auto)
    DRY_RUN="${DRY_RUN:-0}" /bin/bash scripts/social-auto.sh
    rc=$?
    ;;
  content-writer)
    /bin/bash scripts/dsh-content-writer.sh
    rc=$?
    ;;
  *)
    log "未知のジョブ: $JOB"
    exit 0
    ;;
esac

log "終了 job=$JOB exit=$rc"
# 成功時だけマーカーを置く（失敗したら次の機会に再試行できる）
if [ "$rc" -eq 0 ]; then
  date '+%Y-%m-%dT%H:%M:%S%z' > "$marker"
fi
exit 0
