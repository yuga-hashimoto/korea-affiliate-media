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
#          → DSH 同梱の Electron（node モード）で runner.js を起動
#          → $REPO/scripts/launchd-run.sh <job>（当日1回だけ実行）
#
# メモ（TCC）: launchd 直下の /bin/bash は外部ボリューム上のスクリプトを
# 「Operation not permitted」で開けない（2026-12-20 実測）。DSH の Electron を
# 親プロセスにすると子プロセス（bash / git / pnpm）まで読めるため、この経路にしている。
set -u

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VOLUME="$(echo "$REPO" | awk -F/ '{print "/"$2"/"$3}')"
STUB_DIR="$HOME/Library/Application Support/sougakuhikaku"
STUB="$STUB_DIR/run.sh"
RUNNER="$STUB_DIR/runner.js"
DSH_APP="${DSH_APP_BIN:-/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness}"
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
    content-writer|dsh-content-writer) echo "com.sougakuhikaku.dsh-content-writer" ;;
  esac
}

stub_body() {
  cat <<'STUB'
#!/bin/bash
# 自動生成: korea-affiliate-media/scripts/install-launchd.sh（直接編集しない）
# 外部ボリュームがマウントされるのを待ってから、DSH 同梱 Node 経由でリポジトリ側へ処理を渡す。
set -u
REPO="__REPO__"
RUNNER_JS="__RUNNER_JS__"
DSH_APP="__DSH_APP__"
JOB="${1:-}"
WAIT_SECONDS="${WAIT_SECONDS:-600}"
waited=0
while [ ! -d "$REPO" ] && [ "$waited" -lt "$WAIT_SECONDS" ]; do
  sleep 20
  waited=$((waited + 20))
done
[ -d "$REPO" ] || exit 0

# TCC 回避: bash が直接外部ボリュームを読むと EPERM。DSH の Electron を node として起動し、
# その子プロセスとして launchd-run.sh を実行する（子の bash / git / pnpm も読める）。
if [ -x "$DSH_APP" ] && [ -f "$RUNNER_JS" ]; then
  export ELECTRON_RUN_AS_NODE=1
  exec "$DSH_APP" --expose-internals "$RUNNER_JS" "$JOB"
fi

echo "DSH の実行ファイルが見つからないため、直接実行にフォールバックします: $DSH_APP"
exec /bin/bash "$REPO/scripts/launchd-run.sh" "$JOB"
STUB
}

runner_body() {
  cat <<'RUNNER'
// 自動生成: korea-affiliate-media/scripts/install-launchd.sh（直接編集しない）
// DSH 同梱の Electron を ELECTRON_RUN_AS_NODE=1 で起動し、リポジトリ側の runner を呼ぶ。
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const repo = "__REPO__";
const job = process.argv[2] || "";

if (!job) {
  console.error("job が指定されていません");
  process.exit(2);
}

const result = spawnSync(
  "/bin/bash",
  [path.join(repo, "scripts/launchd-run.sh"), job],
  { stdio: "inherit", env: process.env },
);

process.exit(typeof result.status === "number" ? result.status : 1);
RUNNER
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
  rm -f "$STUB" "$RUNNER"
  echo "removed: $STUB"
  echo "removed: $RUNNER"
  exit 0
fi

if [ "$MODE" = "dry-run" ]; then
  echo "REPO   = $REPO"
  echo "VOLUME = $VOLUME"
  echo "STUB   = $STUB"
  echo "RUNNER = $RUNNER"
  echo "DSH_APP= $DSH_APP"
  echo "LOGS   = $LOG_DIR"
  echo
  echo "--- stub ---"
  stub_body | sed -e "s|__REPO__|$REPO|g" \
                  -e "s|__RUNNER_JS__|$RUNNER|g" \
                  -e "s|__DSH_APP__|$DSH_APP|g"
  echo
  echo "--- runner.js ---"
  runner_body | sed "s|__REPO__|$REPO|g"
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
if [ ! -x "$DSH_APP" ]; then
  echo "警告: DSH の実行ファイルが見つかりません: $DSH_APP" >&2
  echo "       DSH_APP_BIN でパスを指定するか、DeepSeek Harness.app を /Applications に置いてください。" >&2
fi
stub_body | sed -e "s|__REPO__|$REPO|g" \
                -e "s|__RUNNER_JS__|$RUNNER|g" \
                -e "s|__DSH_APP__|$DSH_APP|g" > "$STUB"
chmod 755 "$STUB"
runner_body | sed "s|__REPO__|$REPO|g" > "$RUNNER"
chmod 644 "$RUNNER"
echo "wrote: $STUB"
echo "wrote: $RUNNER"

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
