#!/bin/bash
# launchd ジョブを「外部ボリューム未マウントでも落ちない形」で導入する。
#
#   使い方:
#     bash scripts/install-launchd.sh --dry-run   # 何が書き込まれるか確認（変更なし）
#     bash scripts/install-launchd.sh             # 導入（~/Library へ書き込み）
#     bash scripts/install-launchd.sh --uninstall # 撤去
#
# 仕組み:
#   launchd → 内蔵ディスク上のスタブ（$HOME/Library/Application Support/sougakuhikaku/run.sh）
#          → ボリュームのマウントを最大10分待つ
#          → $REPO/scripts/launchd-run.sh <job>（当日1回だけ実行）
set -u

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VOLUME="$(echo "$REPO" | awk -F/ '{print "/"$2"/"$3}')"
STUB_DIR="$HOME/Library/Application Support/sougakuhikaku"
STUB="$STUB_DIR/run.sh"
LOG_DIR="$HOME/Library/Logs/sougakuhikaku"
AGENT_DIR="$HOME/Library/LaunchAgents"
JOBS="social-auto dsh-content-writer"
PATH_VALUE="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$HOME/.local/bin"

MODE="install"
KICKSTART=""
for arg in "$@"; do
  case "$arg" in
    --dry-run) MODE="dry-run" ;;
    --uninstall) MODE="uninstall" ;;
    --kickstart) KICKSTART="1" ;;
    *) echo "unknown arg: $arg" >&2; exit 2 ;;
  esac
done

label_of() {
  case "$1" in
    social-auto) echo "com.sougakuhikaku.social-auto" ;;
    content-writer) echo "com.sougakuhikaku.dsh-content-writer" ;;
  esac
}

stub_body() {
  cat <<'STUB'
#!/bin/bash
# 自動生成: korea-affiliate-media/scripts/install-launchd.sh（直接編集しない）
# 外部ボリュームがマウントされるのを待ってから、リポジトリ側の本体に処理を渡す。
set -u
REPO="__REPO__"
JOB="${1:-}"
WAIT_SECONDS="${WAIT_SECONDS:-600}"
waited=0
while [ ! -d "$REPO" ] && [ "$waited" -lt "$WAIT_SECONDS" ]; do
  sleep 20
  waited=$((waited + 20))
done
[ -d "$REPO" ] || exit 0
exec /bin/bash "$REPO/scripts/launchd-run.sh" "$JOB"
STUB
}

render_plist() {
  local job="$1" template="$2" label="$3"
  local out="$AGENT_DIR/$label.plist"
  sed -e "s|__STUB__|$STUB|g" \
      -e "s|__PATH__|$PATH_VALUE|g" \
      -e "s|__VOLUME__|$VOLUME|g" \
      -e "s|__LOG__|$LOG_DIR/$job.log|g" \
      "$template" > "$out"
  echo "$out"
}

if [ "$MODE" = "uninstall" ]; then
  for job in $JOBS; do
    label="$(label_of "$job")"
    launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
    rm -f "$AGENT_DIR/$label.plist"
    echo "removed: $AGENT_DIR/$label.plist"
  done
  rm -f "$STUB"
  echo "removed: $STUB"
  exit 0
fi

if [ "$MODE" = "dry-run" ]; then
  echo "REPO   = $REPO"
  echo "VOLUME = $VOLUME"
  echo "STUB   = $STUB"
  echo "LOGS   = $LOG_DIR"
  echo
  echo "--- stub ---"
  stub_body | sed "s|__REPO__|$REPO|g"
  echo
  for job in $JOBS; do
    label="$(label_of "$job")"
    echo "--- $AGENT_DIR/$label.plist ---"
    sed -e "s|__STUB__|$STUB|g" \
        -e "s|__PATH__|$PATH_VALUE|g" \
        -e "s|__VOLUME__|$VOLUME|g" \
        -e "s|__LOG__|$LOG_DIR/$job.log|g" \
        "$REPO/launchd/$label.plist.in"
    echo
  done
  echo "（--dry-run のため何も書き込んでいません）"
  exit 0
fi

mkdir -p "$STUB_DIR" "$LOG_DIR" "$AGENT_DIR"
stub_body | sed "s|__REPO__|$REPO|g" > "$STUB"
chmod 755 "$STUB"
echo "wrote: $STUB"

for job in $JOBS; do
  label="$(label_of "$job")"
  # 既存ジョブを止めてから入れ直す（旧plistの WorkingDirectory 依存を消す）
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  file="$(render_plist "$job" "$REPO/launchd/$label.plist.in" "$label")"
  if ! plutil -lint "$file" >/dev/null; then
    echo "plist が不正です: $file" >&2
    exit 1
  fi
  launchctl bootstrap "gui/$(id -u)" "$file"
  launchctl enable "gui/$(id -u)/$label" 2>/dev/null || true
  echo "loaded: $label"
done

echo
echo "確認: launchctl print gui/$(id -u)/com.sougakuhikaku.social-auto | grep -E 'state|runs|last exit'"
echo "手動テスト（公開投稿なし）: DRY_RUN=1 FORCE=1 bash scripts/launchd-run.sh social-auto"
if [ -n "$KICKSTART" ]; then
  echo "kickstart は行いません（公開投稿を避けるため）。必要なら手動で上記を実行してください。"
fi
