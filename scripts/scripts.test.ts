import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const SCRIPTS_DIR = import.meta.dir;
const REPO_ROOT = path.resolve(SCRIPTS_DIR, "..");
const SCRIPT_NAMES = [
  "start-daemon.sh",
  "stop-daemon.sh",
  "telegram-fallback.sh",
] as const;
const ALL_SCRIPT_NAMES = [...SCRIPT_NAMES, "setup.sh"] as const;

const PERSIAN_ARABIC_PATTERN = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const FORBIDDEN_SECRET_PATTERN = /bridge\.env|TELEGRAM_BOT_TOKEN/i;
const FORBIDDEN_BOT_TOKEN_PATTERN = /[0-9]{8,12}:[A-Za-z0-9_-]{30,}/;
const FORBIDDEN_BOT_URL_PATTERN = /https:\/\/api\.telegram\.org\/bot/i;
const FORBIDDEN_ENV_VALUE_READ_PATTERN =
  /\b(?:source|eval|cat|head|tail|sed|awk|tee|less|more)\b[^\n]*(?:bridge\.env|env_file)|(?:^|[;&|]\s*)\.\s+[^\n]*(?:bridge\.env|env_file)/im;
const FORBIDDEN_TMP_PATTERN = /(^|[^A-Za-z0-9_])\/tmp(\/|$|[^A-Za-z0-9_])/;

describe("hybrid bash scripts", () => {
  for (const name of SCRIPT_NAMES) {
    const scriptPath = path.join(SCRIPTS_DIR, name);

    it(`${name} exists with strict LF endings, bash shebang, zero secrets, and zero /tmp`, () => {
      expect(fs.existsSync(scriptPath)).toBe(true);
      const rawBytes = fs.readFileSync(scriptPath);
      expect(rawBytes.includes(0x0d)).toBe(false);

      const text = rawBytes.toString("utf8");
      expect(text.startsWith("#!/usr/bin/env bash\n")).toBe(true);
      expect(text).toContain("set -euo pipefail");
      expect(text.endsWith("\n")).toBe(true);
      expect(FORBIDDEN_SECRET_PATTERN.test(text)).toBe(false);
      expect(FORBIDDEN_TMP_PATTERN.test(text)).toBe(false);
      expect(PERSIAN_ARABIC_PATTERN.test(text)).toBe(false);
    });
  }

  it("aligns state filenames and lock contracts across scripts", () => {
    const startText = fs.readFileSync(path.join(SCRIPTS_DIR, "start-daemon.sh"), "utf8");
    const stopText = fs.readFileSync(path.join(SCRIPTS_DIR, "stop-daemon.sh"), "utf8");
    const hookText = fs.readFileSync(
      path.join(SCRIPTS_DIR, "telegram-fallback.sh"),
      "utf8",
    );

    expect(startText).toContain("poller.lock");
    expect(startText).toContain("daemon_heartbeat.txt");
    expect(startText).toContain("daemon.log");
    expect(startText).toContain("1048576");
    expect(startText).toContain("setsid nohup flock -n");
    expect(startText).toContain("200>&-");
    expect(startText).toContain("src/cli/daemon.ts");

    expect(stopText).toContain("daemon.pid");
    expect(stopText).toContain("-TERM");
    expect(stopText).toContain("-KILL");

    expect(hookText).toContain('source "$HATCH_HOOK_RUNTIME"');
    expect(hookText).toContain("hook.lock");
    expect(hookText).toContain("poller.lock");
    expect(hookText).toContain("bridge-config.json");
    expect(hookText).toContain("daemon_heartbeat.txt");
    expect(hookText).toContain("daemon_fail_count.txt");
    expect(hookText).toContain("daemon_wake_at.txt");
    expect(hookText).toContain("expected_chat_id.txt");
    expect(hookText).toContain("src/cli/poll.ts");
    expect(hookText).toContain("200>&-");
  });

  it("enforces sequentialWake claim gate, orphan-claim cleanup, 10# arithmetic, FD 200 hygiene, and daemon_alert preservation", () => {
    const hookText = fs.readFileSync(
      path.join(SCRIPTS_DIR, "telegram-fallback.sh"),
      "utf8",
    );

    const configReadIdx = hookText.indexOf(
      'sequential_wake="$(read_config_bool "sequentialWake" "true")"',
    );
    const gateStartIdx = hookText.indexOf('if [[ "$sequential_wake" == "true" ]]; then');
    const inboxScanIdx = hookText.indexOf("mapfile -t update_ids < <(");

    expect(configReadIdx).toBeGreaterThan(-1);
    expect(gateStartIdx).toBeGreaterThan(configReadIdx);
    expect(inboxScanIdx).toBeGreaterThan(gateStartIdx);

    const gateSection = hookText.slice(gateStartIdx, inboxScanIdx);

    // Safe numeric scan of $CLAIMS/*.json without leaking FD 200
    expect(gateSection).toContain("exec 200>&-");
    expect(gateSection).toContain("shopt -s nullglob");
    expect(gateSection).toContain('for f in "$CLAIMS"/*.json; do');
    expect(gateSection).toContain('base="${f##*/}"');
    expect(gateSection).toContain('base="${base%.json}"');
    expect(gateSection).toContain('if [[ "$base" =~ ^(0|[1-9][0-9]*)$ ]]; then');

    // Orphan-claim cleanup checks missing inbox file before deleting claim
    const orphanCheckIdx = gateSection.indexOf('if [[ ! -f "$INBOX/${claim_id}.json" ]]; then');
    const orphanDeleteIdx = gateSection.indexOf('rm -f "$claim_file"');
    expect(orphanCheckIdx).toBeGreaterThan(-1);
    expect(orphanDeleteIdx).toBeGreaterThan(orphanCheckIdx);

    // Active-claim check uses jq type guards, 10# arithmetic safety, and FD 200 closure
    expect(gateSection).toContain("active_claim=0");
    expect(gateSection).toContain("(.expires_at | type) == \"number\"");
    expect(gateSection).toContain("2>/dev/null 200>&- || echo 0");
    expect(gateSection).toContain('[[ "$expires_at" =~ ^[0-9]+$ ]] || expires_at=0');
    expect(gateSection).toContain("if (( 10#$expires_at > 10#$now )); then");
    expect(gateSection).toContain("active_claim=1");
    expect(gateSection).toContain("break");

    // Active-claim gate preserves daemon_alert before returning silent in-flight message
    const activeGateIdx = gateSection.indexOf("if (( active_claim == 1 )); then");
    const daemonAlertIdx = gateSection.indexOf("if (( daemon_alert == 1 )); then");
    const daemonWakeIdx = gateSection.indexOf(
      'wake "telegram bridge daemon repeatedly down"',
    );
    const silentInFlightIdx = gateSection.indexOf(
      'silent "another worker claim is in flight" \'{}\'',
    );

    expect(activeGateIdx).toBeGreaterThan(-1);
    expect(daemonAlertIdx).toBeGreaterThan(activeGateIdx);
    expect(daemonWakeIdx).toBeGreaterThan(daemonAlertIdx);
    expect(silentInFlightIdx).toBeGreaterThan(daemonWakeIdx);

    // Existing Phase 4 supervision and dead-letter contracts remain intact
    expect(hookText).toContain("if (( fail_count >= 2 )); then");
    expect(hookText).toContain("if (( attempts > 3 )); then");

    // Phase 6e configurable claimTtlSeconds replaces hardcoded 300s lease
    const claimTtlReadIdx = hookText.indexOf(
      'claim_ttl_sec="$(read_config_int "claimTtlSeconds" "300")"',
    );
    const claimExpiresIdx = hookText.indexOf(
      "expires_at=$((10#$now + 10#$claim_ttl_sec))",
    );
    expect(claimTtlReadIdx).toBeGreaterThan(-1);
    expect(claimExpiresIdx).toBeGreaterThan(claimTtlReadIdx);
    expect(hookText).not.toContain("expires_at=$((10#$now + 300))");
  });

  it("setup.sh exists with strict LF endings, bash shebang, non-leaking secret checks, zero /tmp, and required contract", () => {
    const setupPath = path.join(SCRIPTS_DIR, "setup.sh");
    expect(fs.existsSync(setupPath)).toBe(true);
    const rawBytes = fs.readFileSync(setupPath);
    expect(rawBytes.includes(0x0d)).toBe(false);

    const text = rawBytes.toString("utf8");
    expect(text.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(text).toContain("set -euo pipefail");
    expect(text.endsWith("\n")).toBe(true);
    expect(FORBIDDEN_TMP_PATTERN.test(text)).toBe(false);
    expect(PERSIAN_ARABIC_PATTERN.test(text)).toBe(false);
    expect(FORBIDDEN_BOT_TOKEN_PATTERN.test(text)).toBe(false);
    expect(FORBIDDEN_BOT_URL_PATTERN.test(text)).toBe(false);
    expect(FORBIDDEN_ENV_VALUE_READ_PATTERN.test(text)).toBe(false);

    // Non-leaking key-name-only env checks and chmod 600 hardening
    expect(text).toContain('chmod 600 "${env_file}"');
    expect(text).toContain("grep -qE");

    // Required CLI flags
    for (const flag of [
      "--install-to",
      "--hook-script-dest",
      "--skip-tests",
      "--mark-prompt-synced",
      "--help",
    ]) {
      expect(text).toContain(flag);
    }

    // Required atomic prompt sync state directory creation and output keys
    expect(text).toContain('mkdir -p "${state_dir}"');
    expect(text).toContain("WORKER_PROMPT_SYNCED=true");

    // Required machine-readable summary keys
    for (const key of [
      "SETUP_STATUS=ok",
      "TARGET_DIR=",
      "BRIDGE_ROOT=",
      "HOOK_SCRIPT_DEST=",
      "HOOK_SCRIPT_UPDATED=",
      "BRIDGE_ENV_PRESENT=",
      "BRIDGE_ENV_VALID=",
      "TOOLS_LOCAL_PRESENT=",
      "WORKER_PROMPT_PATH=",
      "WORKER_PROMPT_SHA256=",
      "WORKER_PROMPT_RECORDED_SHA256=",
      "WORKER_PROMPT_CHANGED=",
    ]) {
      expect(text).toContain(key);
    }

    // Safe hook backup and per-file bash -n check
    expect(text).toContain("cmp -s");
    expect(text).toContain('install -m 755 "${hook_src}" "${HOOK_SCRIPT_DEST}"');
    expect(text).toContain(".bak.");
    expect(text).toContain('bash -n "${sh_file}"');

    // Prevent setgid shared-mount ownership errors and enforce rollback backup safety
    expect(text).not.toContain("cp -RPp");
    expect(text).not.toContain("cp -Pp");
    expect(text).not.toContain("cp -p");
    expect(text).not.toContain("--preserve=ownership");
    expect(text).toContain("cp -R -P");
    expect(text).toContain(".upgrade-backup.");
  });

  it("prompts/worker-prompt.md exists with strict LF endings, zero /tmp, zero secrets, and required sections", () => {
    const promptPath = path.join(REPO_ROOT, "prompts", "worker-prompt.md");
    expect(fs.existsSync(promptPath)).toBe(true);
    const rawBytes = fs.readFileSync(promptPath);
    expect(rawBytes.includes(0x0d)).toBe(false);

    const text = rawBytes.toString("utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(FORBIDDEN_TMP_PATTERN.test(text)).toBe(false);
    expect(PERSIAN_ARABIC_PATTERN.test(text)).toBe(false);
    expect(FORBIDDEN_BOT_TOKEN_PATTERN.test(text)).toBe(false);
    expect(FORBIDDEN_BOT_URL_PATTERN.test(text)).toBe(false);

    for (const marker of [
      "state/inbox/<update_id>.json",
      "reply.ts",
      "--react-only",
      "--embed",
      "--file",
      "TOOLS.md",
      "TOOLS.local.md",
      "state/scratch/<update_id>/",
      "timing.jsonl",
      "bridge.env",
    ]) {
      expect(text).toContain(marker);
    }

    for (const canonicalMarker of [
      "reply_to",
      "telegram_only",
      "telegram+main",
      "TG #",
      "MEMORY:",
      "<telegram_side_chat_id>",
      "<main_chat_id>",
      "Do NOT try to restart the daemon yourself",
      "![](tg://photo?id=<id>",
      "TOOLS.local.md",
      "state/scratch/",
      "BRIDGE_REPLY_EOF",
    ]) {
      expect(text).toContain(canonicalMarker);
    }

    for (const forbiddenLegacy of [
      "Image not found",
      "separate test bot",
      "CONTRACT.md",
    ]) {
      expect(text).not.toContain(forbiddenLegacy);
    }
  });

  it("passes bash -n syntax validation when bash is available in PATH", () => {
    const bashBinary = Bun.which("bash");
    if (bashBinary === null) {
      return;
    }
    for (const name of ALL_SCRIPT_NAMES) {
      const scriptPath = path.join(SCRIPTS_DIR, name);
      const result = Bun.spawnSync([bashBinary, "-n", scriptPath], {
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(result.exitCode).toBe(0);
    }
  });
});
