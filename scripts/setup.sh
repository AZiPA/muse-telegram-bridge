#!/usr/bin/env bash
set -euo pipefail

# Idempotent local installer and upgrader for Muse Telegram Bridge (ts/).
# Strict LF line endings, allowlisted staging sync, zero system temp directories.

print_usage() {
  cat <<'EOF'
Usage: scripts/setup.sh [OPTIONS]

Install, upgrade, or verify Muse Telegram Bridge (ts/) safely and idempotently.

Options:
  --install-to <target_dir>     Sync allowlisted release files into <target_dir>
                                (e.g. ~/workspace/telegram-bridge/ts). Safe when
                                <target_dir> equals the source directory (in-place).
  --hook-script-dest <path>     Destination for installed hook script
                                (default: ~/hooks/scripts/telegram-fallback.sh).
  --skip-tests                  Skip running 'bun test' during verification gate.
  --mark-prompt-synced          Standalone atomic action: record SHA-256 of
                                prompts/worker-prompt.md into ../state/worker-prompt.sha256.
  -h, --help                    Show this help message and exit.
EOF
}

log_info() {
  printf '[setup] %s\n' "$*" >&2
}

log_err() {
  printf '[setup] ERROR: %s\n' "$*" >&2
}

require_flag_value() {
  local flag="$1"
  local argc="$2"
  local val="${3:-}"
  if (( argc < 2 )) || [[ -z "${val}" || "${val}" == --* ]]; then
    log_err "Flag ${flag} requires a non-empty value."
    exit 2
  fi
}

compute_sha256() {
  local file_path="$1"
  local sha_line sha_hex
  sha_line="$(sha256sum "${file_path}")"
  sha_hex="${sha_line%%[[:space:]]*}"
  sha_hex="${sha_hex,,}"
  if [[ ! "${sha_hex}" =~ ^[0-9a-f]{64}$ ]]; then
    log_err "Failed to compute valid SHA-256 for ${file_path}"
    exit 1
  fi
  printf '%s\n' "${sha_hex}"
}

check_scripts_syntax() {
  local scripts_dir="$1"
  local sh_files=()
  local sh_file
  shopt -s nullglob
  sh_files=("${scripts_dir}/"*.sh)
  shopt -u nullglob
  if (( ${#sh_files[@]} == 0 )); then
    log_err "No shell scripts found in ${scripts_dir}"
    exit 1
  fi
  for sh_file in "${sh_files[@]}"; do
    if ! bash -n "${sh_file}"; then
      log_err "Bash syntax check failed: ${sh_file}"
      exit 1
    fi
  done
}

PROMPT_SYNC_TMP_FILE=""

run_mark_prompt_synced() {
  if ! command -v sha256sum >/dev/null 2>&1; then
    log_err "Missing required tool: sha256sum"
    exit 1
  fi

  local script_repo_dir bridge_root prompt_file prompt_sha256 state_dir hash_file
  script_repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
  bridge_root="$(dirname "${script_repo_dir}")"
  prompt_file="${script_repo_dir}/prompts/worker-prompt.md"

  if [[ ! -f "${prompt_file}" ]]; then
    log_err "Worker prompt not found: ${prompt_file}"
    exit 1
  fi

  prompt_sha256="$(compute_sha256 "${prompt_file}")"

  state_dir="${bridge_root}/state"
  mkdir -p "${state_dir}"
  hash_file="${state_dir}/worker-prompt.sha256"
  PROMPT_SYNC_TMP_FILE="${hash_file}.tmp.$$.${RANDOM}"
  trap 'if [[ -n "${PROMPT_SYNC_TMP_FILE:-}" ]]; then rm -f "${PROMPT_SYNC_TMP_FILE}"; fi' EXIT
  printf '%s\n' "${prompt_sha256}" > "${PROMPT_SYNC_TMP_FILE}"
  mv -f "${PROMPT_SYNC_TMP_FILE}" "${hash_file}"
  PROMPT_SYNC_TMP_FILE=""
  trap - EXIT

  printf 'WORKER_PROMPT_SYNCED=true\n'
  printf 'WORKER_PROMPT_SHA256=%s\n' "${prompt_sha256}"
  exit 0
}

INSTALL_TO=""
HOOK_SCRIPT_DEST="${HOME}/hooks/scripts/telegram-fallback.sh"
HOOK_SCRIPT_DEST_SET="false"
SKIP_TESTS="false"
MARK_PROMPT_SYNCED="false"

while (( $# > 0 )); do
  case "$1" in
    --install-to)
      require_flag_value "--install-to" "$#" "${2:-}"
      INSTALL_TO="$2"
      shift 2
      ;;
    --install-to=*)
      INSTALL_TO="${1#*=}"
      if [[ -z "${INSTALL_TO}" || "${INSTALL_TO}" == --* ]]; then
        log_err "Flag --install-to requires a non-empty value."
        exit 2
      fi
      shift
      ;;
    --hook-script-dest)
      require_flag_value "--hook-script-dest" "$#" "${2:-}"
      HOOK_SCRIPT_DEST="$2"
      HOOK_SCRIPT_DEST_SET="true"
      shift 2
      ;;
    --hook-script-dest=*)
      HOOK_SCRIPT_DEST="${1#*=}"
      if [[ -z "${HOOK_SCRIPT_DEST}" || "${HOOK_SCRIPT_DEST}" == --* ]]; then
        log_err "Flag --hook-script-dest requires a non-empty value."
        exit 2
      fi
      HOOK_SCRIPT_DEST_SET="true"
      shift
      ;;
    --skip-tests)
      SKIP_TESTS="true"
      shift
      ;;
    --mark-prompt-synced)
      MARK_PROMPT_SYNCED="true"
      shift
      ;;
    -h|--help)
      print_usage
      exit 0
      ;;
    *)
      log_err "Unknown argument: $1 (run with --help for usage)"
      exit 2
      ;;
  esac
done

if [[ "${MARK_PROMPT_SYNCED}" == "true" ]]; then
  if [[ -n "${INSTALL_TO}" || "${HOOK_SCRIPT_DEST_SET}" == "true" || "${SKIP_TESTS}" == "true" ]]; then
    log_err "--mark-prompt-synced is a standalone action and cannot be combined with install flags."
    exit 2
  fi
  run_mark_prompt_synced
fi

# 1. Defensive tool check (git and curl are intentionally not required).
if ! command -v bun >/dev/null 2>&1 && [[ -d "${HOME}/.bun/bin" ]]; then
  export PATH="${HOME}/.bun/bin:${PATH}"
fi

REQUIRED_TOOLS=(bash bun jq flock sha256sum tar)
missing_tools=()
for tool_name in "${REQUIRED_TOOLS[@]}"; do
  if ! command -v "${tool_name}" >/dev/null 2>&1; then
    missing_tools+=("${tool_name}")
  fi
done
if (( ${#missing_tools[@]} > 0 )); then
  log_err "Missing required tool(s): ${missing_tools[*]}"
  exit 1
fi

# 2. Resolve SOURCE_DIR and run pre-flight validation before modifying TARGET_DIR.
SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"

REQUIRED_SOURCE_DIRS=(src scripts prompts)
for req_dir in "${REQUIRED_SOURCE_DIRS[@]}"; do
  if [[ ! -d "${SOURCE_DIR}/${req_dir}" ]]; then
    log_err "Pre-flight failed: missing directory ${SOURCE_DIR}/${req_dir}"
    exit 1
  fi
done

REQUIRED_SOURCE_FILES=(
  prompts/worker-prompt.md
  package.json
  bun.lock
  tsconfig.json
  TOOLS.md
  scripts/telegram-fallback.sh
)
for req_file in "${REQUIRED_SOURCE_FILES[@]}"; do
  if [[ ! -f "${SOURCE_DIR}/${req_file}" ]]; then
    log_err "Pre-flight failed: missing file ${SOURCE_DIR}/${req_file}"
    exit 1
  fi
done

check_scripts_syntax "${SOURCE_DIR}/scripts"

# 3. Resolve TARGET_DIR and BRIDGE_ROOT.
if [[ -n "${INSTALL_TO}" ]]; then
  if [[ "${INSTALL_TO}" == "/" ]]; then
    log_err "--install-to must not be /"
    exit 1
  fi
  mkdir -p "${INSTALL_TO}"
  TARGET_DIR="$(cd "${INSTALL_TO}" && pwd -P)"
else
  TARGET_DIR="${SOURCE_DIR}"
fi

if [[ "${TARGET_DIR}" == "/" ]]; then
  log_err "Resolved target directory must not be /"
  exit 1
fi

if [[ "${TARGET_DIR}" != "${SOURCE_DIR}" ]]; then
  if [[ "${SOURCE_DIR}" == "${TARGET_DIR}/"* ]]; then
    log_err "Source directory (${SOURCE_DIR}) must not be nested inside target directory (${TARGET_DIR})."
    exit 1
  fi
  if [[ "${TARGET_DIR}" == "${SOURCE_DIR}/"* ]]; then
    log_err "Target directory (${TARGET_DIR}) must not be nested inside source directory (${SOURCE_DIR})."
    exit 1
  fi
fi

BRIDGE_ROOT="$(dirname "${TARGET_DIR}")"

# 4. Stop running daemon safely (upgrade-safe, best-effort).
stop_script="${TARGET_DIR}/scripts/stop-daemon.sh"
if [[ -x "${stop_script}" ]]; then
  log_info "Stopping running bridge daemon (if any)..."
  "${stop_script}" || true
elif [[ -r "${stop_script}" ]]; then
  log_info "Stopping running bridge daemon (if any)..."
  bash "${stop_script}" || true
fi

# 5. Allowlisted sync (only when TARGET_DIR != SOURCE_DIR).
ALLOWLIST_DIRS=(
  src
  scripts
  prompts
)
ALLOWLIST_FILES=(
  package.json
  bun.lock
  tsconfig.json
  README.md
  TOOLS.md
  LICENSE
  bridge.env.example
  .editorconfig
  .gitattributes
  .gitignore
)

BACKUP_DIR=""
ROLLBACK_ACTIVE="false"
BACKED_UP_DIRS=()
BACKED_UP_FILES=()
COPIED_DIRS=()
COPIED_FILES=()

restore_on_failure() {
  local exit_code="$?"
  trap - EXIT
  if [[ "${ROLLBACK_ACTIVE}" != "true" || -z "${BACKUP_DIR}" || ! -d "${BACKUP_DIR}" ]]; then
    exit "${exit_code}"
  fi
  ROLLBACK_ACTIVE="false"
  log_err "Sync or verification failed (exit ${exit_code}); rolling back ${TARGET_DIR} from ${BACKUP_DIR}..."
  set +e
  local rollback_ok="true"
  local item
  if (( ${#COPIED_DIRS[@]} > 0 )); then
    for item in "${COPIED_DIRS[@]}"; do
      if [[ -e "${TARGET_DIR}/${item}" || -L "${TARGET_DIR}/${item}" ]]; then
        rm -rf "${TARGET_DIR}/${item}" || rollback_ok="false"
      fi
    done
  fi
  if (( ${#COPIED_FILES[@]} > 0 )); then
    for item in "${COPIED_FILES[@]}"; do
      if [[ -e "${TARGET_DIR}/${item}" || -L "${TARGET_DIR}/${item}" ]]; then
        rm -f "${TARGET_DIR}/${item}" || rollback_ok="false"
      fi
    done
  fi
  if (( ${#BACKED_UP_DIRS[@]} > 0 )); then
    for item in "${BACKED_UP_DIRS[@]}"; do
      if [[ -e "${BACKUP_DIR}/${item}" || -L "${BACKUP_DIR}/${item}" ]]; then
        rm -rf "${TARGET_DIR}/${item}" || rollback_ok="false"
        mv "${BACKUP_DIR}/${item}" "${TARGET_DIR}/${item}" || rollback_ok="false"
      fi
    done
  fi
  if (( ${#BACKED_UP_FILES[@]} > 0 )); then
    for item in "${BACKED_UP_FILES[@]}"; do
      if [[ -e "${BACKUP_DIR}/${item}" || -L "${BACKUP_DIR}/${item}" ]]; then
        rm -f "${TARGET_DIR}/${item}" || rollback_ok="false"
        mv "${BACKUP_DIR}/${item}" "${TARGET_DIR}/${item}" || rollback_ok="false"
      fi
    done
  fi
  if [[ "${rollback_ok}" == "true" ]]; then
    rm -rf "${BACKUP_DIR}" || true
    log_err "Rollback complete: restored previous ${TARGET_DIR} state."
  else
    log_err "Rollback encountered errors; inspect backup directory ${BACKUP_DIR} manually."
  fi
  if (( exit_code == 0 )); then
    exit_code=1
  fi
  exit "${exit_code}"
}

if [[ "${TARGET_DIR}" != "${SOURCE_DIR}" ]]; then
  log_info "Syncing allowlisted files from ${SOURCE_DIR} to ${TARGET_DIR}..."
  BACKUP_DIR="${BRIDGE_ROOT}/.upgrade-backup.$$"
  if [[ -e "${BACKUP_DIR}" || -L "${BACKUP_DIR}" ]]; then
    BACKUP_DIR="${BACKUP_DIR}.${RANDOM}"
  fi
  mkdir "${BACKUP_DIR}"
  ROLLBACK_ACTIVE="true"
  trap 'restore_on_failure' EXIT

  for dir_name in "${ALLOWLIST_DIRS[@]}"; do
    if [[ -e "${TARGET_DIR}/${dir_name}" || -L "${TARGET_DIR}/${dir_name}" ]]; then
      mv "${TARGET_DIR}/${dir_name}" "${BACKUP_DIR}/${dir_name}"
      BACKED_UP_DIRS+=("${dir_name}")
    fi
  done
  for file_name in "${ALLOWLIST_FILES[@]}"; do
    if [[ -e "${TARGET_DIR}/${file_name}" || -L "${TARGET_DIR}/${file_name}" ]]; then
      mv "${TARGET_DIR}/${file_name}" "${BACKUP_DIR}/${file_name}"
      BACKED_UP_FILES+=("${file_name}")
    fi
  done

  for dir_name in "${ALLOWLIST_DIRS[@]}"; do
    COPIED_DIRS+=("${dir_name}")
    cp -R -P "${SOURCE_DIR}/${dir_name}" "${TARGET_DIR}/${dir_name}"
  done
  for file_name in "${ALLOWLIST_FILES[@]}"; do
    if [[ -f "${SOURCE_DIR}/${file_name}" ]]; then
      COPIED_FILES+=("${file_name}")
      cp -P "${SOURCE_DIR}/${file_name}" "${TARGET_DIR}/${file_name}"
    fi
  done
else
  log_info "Running in-place inside ${TARGET_DIR} (no files deleted)."
fi

# 6. Full verification gate inside TARGET_DIR (before touching installed hook script).
shopt -s nullglob
target_sh_files=("${TARGET_DIR}/scripts/"*.sh)
shopt -u nullglob
if (( ${#target_sh_files[@]} == 0 )); then
  log_err "No shell scripts found in ${TARGET_DIR}/scripts"
  exit 1
fi
chmod +x "${target_sh_files[@]}"
check_scripts_syntax "${TARGET_DIR}/scripts"

log_info "Installing dependencies with frozen lockfile..."
(cd "${TARGET_DIR}" && bun install --frozen-lockfile)

log_info "Running TypeScript typecheck..."
(cd "${TARGET_DIR}" && bun run typecheck)

if [[ "${SKIP_TESTS}" != "true" ]]; then
  log_info "Running test suite..."
  (cd "${TARGET_DIR}" && bun test)
else
  log_info "Skipping test suite (--skip-tests)."
fi

if [[ "${ROLLBACK_ACTIVE}" == "true" ]]; then
  ROLLBACK_ACTIVE="false"
  trap - EXIT
  if [[ -n "${BACKUP_DIR}" && -d "${BACKUP_DIR}" ]]; then
    rm -rf "${BACKUP_DIR}"
  fi
  BACKUP_DIR=""
fi

# 7. Safe hook script sync.
hook_src="${TARGET_DIR}/scripts/telegram-fallback.sh"
mkdir -p "$(dirname "${HOOK_SCRIPT_DEST}")"
HOOK_SCRIPT_UPDATED="false"
if [[ ! -e "${HOOK_SCRIPT_DEST}" && ! -L "${HOOK_SCRIPT_DEST}" ]]; then
  install -m 755 "${hook_src}" "${HOOK_SCRIPT_DEST}"
  HOOK_SCRIPT_UPDATED="true"
  log_info "Installed hook script at ${HOOK_SCRIPT_DEST}"
elif [[ -e "${HOOK_SCRIPT_DEST}" ]] && cmp -s "${hook_src}" "${HOOK_SCRIPT_DEST}"; then
  HOOK_SCRIPT_UPDATED="false"
  log_info "Hook script is unchanged at ${HOOK_SCRIPT_DEST}"
else
  backup_path="${HOOK_SCRIPT_DEST}.bak.$(date -u +%Y%m%dT%H%M%SZ)"
  if [[ -e "${backup_path}" || -L "${backup_path}" ]]; then
    backup_path="${backup_path}.$$"
  fi
  if [[ -e "${HOOK_SCRIPT_DEST}" ]]; then
    cp -P "${HOOK_SCRIPT_DEST}" "${backup_path}"
    log_info "Backed up existing hook script to ${backup_path}"
  else
    rm -f "${HOOK_SCRIPT_DEST}"
  fi
  install -m 755 "${hook_src}" "${HOOK_SCRIPT_DEST}"
  HOOK_SCRIPT_UPDATED="true"
  log_info "Updated hook script at ${HOOK_SCRIPT_DEST}"
fi

# 8. Non-leaking bridge.env key-name check & TOOLS.local.md detection.
env_file="${BRIDGE_ROOT}/bridge.env"
BRIDGE_ENV_PRESENT="false"
BRIDGE_ENV_VALID="false"
if [[ -f "${env_file}" ]]; then
  chmod 600 "${env_file}"
  BRIDGE_ENV_PRESENT="true"
  utf8_bom=$'\xef\xbb\xbf'
  if LC_ALL=C grep -qE "^(${utf8_bom})?[[:space:]]*TELEGRAM_BOT_TOKEN[[:space:]]*=[[:space:]]*[\"']?[^[:space:]\"']+" "${env_file}" 2>/dev/null \
    && LC_ALL=C grep -qE "^(${utf8_bom})?[[:space:]]*ALLOWED_TELEGRAM_USER_ID[[:space:]]*=[[:space:]]*[\"']?[^[:space:]\"']+" "${env_file}" 2>/dev/null; then
    BRIDGE_ENV_VALID="true"
  fi
fi

TOOLS_LOCAL_PRESENT="false"
if [[ -f "${BRIDGE_ROOT}/TOOLS.local.md" ]]; then
  TOOLS_LOCAL_PRESENT="true"
fi

# 9. Crash-safe worker prompt change detection (read-only; never writes hash here).
WORKER_PROMPT_PATH="${TARGET_DIR}/prompts/worker-prompt.md"
WORKER_PROMPT_SHA256="$(compute_sha256 "${WORKER_PROMPT_PATH}")"
recorded_hash_file="${BRIDGE_ROOT}/state/worker-prompt.sha256"
WORKER_PROMPT_RECORDED_SHA256="none"
if [[ -f "${recorded_hash_file}" ]]; then
  raw_recorded="$({ tr -d '[:space:]' < "${recorded_hash_file}"; } 2>/dev/null || true)"
  if [[ "${raw_recorded}" =~ ^[0-9a-fA-F]{64}$ ]]; then
    WORKER_PROMPT_RECORDED_SHA256="${raw_recorded,,}"
  fi
fi

if [[ "${WORKER_PROMPT_RECORDED_SHA256}" == "none" || "${WORKER_PROMPT_RECORDED_SHA256}" != "${WORKER_PROMPT_SHA256}" ]]; then
  WORKER_PROMPT_CHANGED="true"
else
  WORKER_PROMPT_CHANGED="false"
fi

# 10. Machine-readable summary output.
printf 'SETUP_STATUS=ok\n'
printf 'TARGET_DIR=%s\n' "${TARGET_DIR}"
printf 'BRIDGE_ROOT=%s\n' "${BRIDGE_ROOT}"
printf 'HOOK_SCRIPT_DEST=%s\n' "${HOOK_SCRIPT_DEST}"
printf 'HOOK_SCRIPT_UPDATED=%s\n' "${HOOK_SCRIPT_UPDATED}"
printf 'BRIDGE_ENV_PRESENT=%s\n' "${BRIDGE_ENV_PRESENT}"
printf 'BRIDGE_ENV_VALID=%s\n' "${BRIDGE_ENV_VALID}"
printf 'TOOLS_LOCAL_PRESENT=%s\n' "${TOOLS_LOCAL_PRESENT}"
printf 'WORKER_PROMPT_PATH=%s\n' "${WORKER_PROMPT_PATH}"
printf 'WORKER_PROMPT_SHA256=%s\n' "${WORKER_PROMPT_SHA256}"
printf 'WORKER_PROMPT_RECORDED_SHA256=%s\n' "${WORKER_PROMPT_RECORDED_SHA256}"
printf 'WORKER_PROMPT_CHANGED=%s\n' "${WORKER_PROMPT_CHANGED}"
