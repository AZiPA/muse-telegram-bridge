#!/usr/bin/env bash
set -euo pipefail

source "$HATCH_HOOK_RUNTIME"

if ! command -v bun >/dev/null 2>&1 && [[ -d "$HOME/.bun/bin" ]]; then
  export PATH="$HOME/.bun/bin:$PATH"
fi

BRIDGE="$HOME/workspace/telegram-bridge"
TS_DIR="$BRIDGE/ts"
STATE="$BRIDGE/state"
INBOX="$STATE/inbox"
CLAIMS="$STATE/claims"
DEAD="$STATE/dead"
CONFIG_FILE="$STATE/bridge-config.json"
FAIL_COUNT_FILE="$STATE/daemon_fail_count.txt"
WAKE_AT_FILE="$STATE/daemon_wake_at.txt"
HEARTBEAT_FILE="$STATE/daemon_heartbeat.txt"
EXPECTED_CHAT_FILE="$STATE/expected_chat_id.txt"

mkdir -p "$INBOX" "$CLAIMS" "$DEAD"

exec 200>"$STATE/hook.lock"
if ! flock -n 200; then
  silent "another poll is already running" '{}'
  exit 0
fi

write_state_atomic() {
  local target="$1"
  local content="$2"
  local tmp_file="${target}.tmp.$$"
  printf '%s\n' "$content" > "$tmp_file"
  mv -f "$tmp_file" "$target"
}

read_uint_file() {
  local file="$1"
  local default_val="$2"
  if [[ ! -f "$file" ]]; then
    printf '%s\n' "$default_val"
    return
  fi
  local raw
  raw="$({ tr -d '[:space:]' < "$file"; } 2>/dev/null || true)"
  if [[ "$raw" =~ ^[0-9]+$ ]]; then
    printf '%s\n' "$raw"
  else
    printf '%s\n' "$default_val"
  fi
}

read_config_bool() {
  local key="$1"
  local default_val="$2"
  if [[ ! -f "$CONFIG_FILE" ]]; then
    printf '%s\n' "$default_val"
    return
  fi
  local value
  value="$(jq -r --arg k "$key" --argjson d "$default_val" 'if (type == "object") and ((.[$k] | type) == "boolean") then .[$k] else $d end' "$CONFIG_FILE" 2>/dev/null || printf '%s' "$default_val")"
  if [[ "$value" == "true" || "$value" == "false" ]]; then
    printf '%s\n' "$value"
  else
    printf '%s\n' "$default_val"
  fi
}

read_config_int() {
  local key="$1"
  local default_val="$2"
  if [[ ! -f "$CONFIG_FILE" ]]; then
    printf '%s\n' "$default_val"
    return
  fi
  local value
  value="$(jq -r --arg k "$key" --argjson d "$default_val" 'if (type == "object") and ((.[$k] | type) == "number") then (.[$k] | floor) else $d end' "$CONFIG_FILE" 2>/dev/null || printf '%s' "$default_val")"
  if [[ "$value" =~ ^[0-9]+$ ]]; then
    printf '%s\n' "$value"
  else
    printf '%s\n' "$default_val"
  fi
}

daemon_desired="$(read_config_bool "daemonDesired" "true")"
fallback_enabled="$(read_config_bool "fallbackEnabled" "true")"
stale_sec="$(read_config_int "daemonStaleHeartbeatSeconds" "90")"
cooldown_sec="$(read_config_int "daemonWakeCooldownSeconds" "600")"
sequential_wake="$(read_config_bool "sequentialWake" "true")"
claim_ttl_sec="$(read_config_int "claimTtlSeconds" "300")"

now="$(date +%s)"
daemon_alert=0
fail_count=0

if ! flock -n "$STATE/poller.lock" true; then
  daemon_stale=0
  if [[ -f "$HEARTBEAT_FILE" ]]; then
    hb="$(read_uint_file "$HEARTBEAT_FILE" "$now")"
    if (( 10#$now - 10#$hb > 10#$stale_sec )); then
      daemon_stale=1
      log "daemon heartbeat stale; stopping daemon" '{}'
      "$TS_DIR/scripts/stop-daemon.sh" 200>&- || true
    fi
  fi
  if (( daemon_stale == 0 )); then
    write_state_atomic "$FAIL_COUNT_FILE" "0"
  fi
fi

if flock -n "$STATE/poller.lock" true; then
  if [[ "$daemon_desired" == "true" ]]; then
    prev_fail="$(read_uint_file "$FAIL_COUNT_FILE" "0")"
    fail_count=$((10#$prev_fail + 1))
    write_state_atomic "$FAIL_COUNT_FILE" "$fail_count"
    if (( fail_count >= 2 )); then
      if [[ "$fallback_enabled" == "true" ]]; then
        flock -n "$STATE/poller.lock" timeout 12 bun run "$TS_DIR/src/cli/poll.ts" 2>/dev/null 200>&- || log "fallback poller failed" '{}'
      fi
      daemon_desired="$(read_config_bool "daemonDesired" "true")"
      if [[ "$daemon_desired" == "true" ]]; then
        "$TS_DIR/scripts/start-daemon.sh" 200>&- || true
        last_wake="$(read_uint_file "$WAKE_AT_FILE" "0")"
        if (( 10#$now - 10#$last_wake >= 10#$cooldown_sec )); then
          write_state_atomic "$WAKE_AT_FILE" "$now"
          daemon_alert=1
        fi
      else
        write_state_atomic "$FAIL_COUNT_FILE" "0"
      fi
    else
      "$TS_DIR/scripts/start-daemon.sh" 200>&- || true
    fi
  else
    write_state_atomic "$FAIL_COUNT_FILE" "0"
    if [[ "$fallback_enabled" == "true" ]]; then
      flock -n "$STATE/poller.lock" timeout 12 bun run "$TS_DIR/src/cli/poll.ts" 2>/dev/null 200>&- || log "fallback poller failed" '{}'
    fi
  fi
fi

expected_chat_id=""
if [[ -f "$EXPECTED_CHAT_FILE" ]]; then
  raw_chat="$({ tr -d '[:space:]' < "$EXPECTED_CHAT_FILE"; } 2>/dev/null || true)"
  if [[ "$raw_chat" =~ ^-?[0-9]+$ ]]; then
    expected_chat_id="$raw_chat"
  fi
fi

if [[ "$sequential_wake" == "true" ]]; then
  mapfile -t claim_ids < <(
    exec 200>&-
    shopt -s nullglob
    for f in "$CLAIMS"/*.json; do
      base="${f##*/}"
      base="${base%.json}"
      if [[ "$base" =~ ^(0|[1-9][0-9]*)$ ]]; then
        printf '%s\n' "$base"
      fi
    done | sort -n
  )

  active_claim=0
  if (( ${#claim_ids[@]} > 0 )); then
    for claim_id in "${claim_ids[@]}"; do
      claim_file="$CLAIMS/${claim_id}.json"
      [[ -f "$claim_file" ]] || continue

      if [[ ! -f "$INBOX/${claim_id}.json" ]]; then
        rm -f "$claim_file" 200>&-
        continue
      fi

      expires_at="$(jq -r 'if (type == "object") and ((.expires_at | type) == "number") then (.expires_at | floor) else 0 end' "$claim_file" 2>/dev/null 200>&- || echo 0)"
      [[ "$expires_at" =~ ^[0-9]+$ ]] || expires_at=0
      if (( 10#$expires_at > 10#$now )); then
        active_claim=1
        break
      fi
    done
  fi

  if (( active_claim == 1 )); then
    if (( daemon_alert == 1 )); then
      wake "telegram bridge daemon repeatedly down" "{\"daemon_down\": true, \"failures\": ${fail_count}}"
      exit 0
    fi
    silent "another worker claim is in flight" '{}'
    exit 0
  fi
fi

mapfile -t update_ids < <(
  exec 200>&-
  shopt -s nullglob
  for f in "$INBOX"/*.json; do
    base="${f##*/}"
    base="${base%.json}"
    if [[ "$base" =~ ^(0|[1-9][0-9]*)$ ]]; then
      printf '%s\n' "$base"
    fi
  done | sort -n
)

if (( ${#update_ids[@]} > 0 )); then
  for update_id in "${update_ids[@]}"; do
    inbox_file="$INBOX/${update_id}.json"
    [[ -f "$inbox_file" ]] || continue

    chat_id="$(jq -r 'if (type == "object") and ((.chat_id | type) == "number") then (.chat_id | floor | tostring) else "" end' "$inbox_file" 2>/dev/null || true)"
    if [[ ! "$chat_id" =~ ^-?[0-9]+$ ]]; then
      continue
    fi
    if [[ -n "$expected_chat_id" && "$chat_id" != "$expected_chat_id" ]]; then
      continue
    fi

    claim_file="$CLAIMS/${update_id}.json"
    attempts=0
    if [[ -f "$claim_file" ]]; then
      expires_at="$(jq -r 'if (type == "object") and ((.expires_at | type) == "number") then (.expires_at | floor) else 0 end' "$claim_file" 2>/dev/null || echo 0)"
      [[ "$expires_at" =~ ^[0-9]+$ ]] || expires_at=0
      if (( 10#$expires_at > 10#$now )); then
        continue
      fi
      attempts="$(jq -r 'if (type == "object") and ((.attempts | type) == "number") then (.attempts | floor) else 0 end' "$claim_file" 2>/dev/null || echo 0)"
      [[ "$attempts" =~ ^[0-9]+$ ]] || attempts=0
    fi

    attempts=$((10#$attempts + 1))
    if (( attempts > 3 )); then
      mv -f "$inbox_file" "$DEAD/${update_id}.json"
      rm -f "$claim_file"
      wake "telegram fallback message moved to dead letter" "{\"update_id\": ${update_id}, \"dead_letter\": true}"
      exit 0
    fi

    expires_at=$((10#$now + 10#$claim_ttl_sec))
    claim_json="$(jq -nc --argjson attempts "$attempts" --argjson expires_at "$expires_at" '{attempts: $attempts, expires_at: $expires_at}')"
    write_state_atomic "$claim_file" "$claim_json"
    wake "pending telegram fallback message" "{\"update_id\": ${update_id}, \"chat_id\": ${chat_id}, \"attempts\": ${attempts}}"
    exit 0
  done
fi

if (( daemon_alert == 1 )); then
  wake "telegram bridge daemon repeatedly down" "{\"daemon_down\": true, \"failures\": ${fail_count}}"
  exit 0
fi

silent "no pending telegram fallback messages" '{}'
exit 0
