#!/usr/bin/env bash
set -euo pipefail

if ! command -v bun >/dev/null 2>&1 && [[ -d "$HOME/.bun/bin" ]]; then
  export PATH="$HOME/.bun/bin:$PATH"
fi

TS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRIDGE="$(cd "$TS_DIR/.." && pwd)"
STATE="$BRIDGE/state"

mkdir -p "$STATE/inbox" "$STATE/claims" "$STATE/dead"

if ! flock -n "$STATE/poller.lock" true; then
  exit 0
fi

if [[ -f "$STATE/daemon.log" ]]; then
  log_size="$(stat -c%s "$STATE/daemon.log" 2>/dev/null || { wc -c < "$STATE/daemon.log"; } 2>/dev/null | tr -d '[:space:]' || echo 0)"
  if [[ "$log_size" =~ ^[0-9]+$ ]] && (( 10#$log_size > 1048576 )); then
    mv -f "$STATE/daemon.log" "$STATE/daemon.log.1"
  fi
fi

setsid nohup flock -n "$STATE/poller.lock" bash -c '
  set -euo pipefail
  tmp="$1.tmp.$$"
  date +%s > "$tmp" && mv -f "$tmp" "$1"
  exec bun run "$2/src/cli/daemon.ts"
' _ "$STATE/daemon_heartbeat.txt" "$TS_DIR" >> "$STATE/daemon.log" 2>&1 </dev/null 200>&- &

exit 0
