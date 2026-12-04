#!/usr/bin/env bash
set -euo pipefail

TS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRIDGE="$(cd "$TS_DIR/.." && pwd)"
STATE="$BRIDGE/state"
PID_FILE="$STATE/daemon.pid"

if [[ ! -f "$PID_FILE" ]]; then
  exit 0
fi

pid="$({ tr -d '[:space:]' < "$PID_FILE"; } 2>/dev/null || true)"
if [[ ! "$pid" =~ ^[0-9]+$ ]] || (( 10#$pid <= 0 )); then
  rm -f "$PID_FILE"
  exit 0
fi

if ! kill -0 "$pid" 2>/dev/null; then
  rm -f "$PID_FILE"
  exit 0
fi

kill -TERM "$pid" 2>/dev/null || true

for _ in $(seq 1 15); do
  if ! kill -0 "$pid" 2>/dev/null; then
    break
  fi
  sleep 0.2
done

if kill -0 "$pid" 2>/dev/null; then
  kill -KILL "$pid" 2>/dev/null || true
  sleep 0.1
fi

if ! kill -0 "$pid" 2>/dev/null && [[ -f "$PID_FILE" ]]; then
  current_pid="$({ tr -d '[:space:]' < "$PID_FILE"; } 2>/dev/null || true)"
  if [[ "$current_pid" == "$pid" ]]; then
    rm -f "$PID_FILE"
  fi
fi

exit 0
