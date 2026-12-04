import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ensureDirSync,
  logError,
  nowIsoUtc,
  nowUnixSeconds,
  redactSecrets,
  resolveBridgeRoot,
  resolveStatePaths,
  writeFileAtomic,
} from "./index";

describe("core utilities", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-core-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("writes and overwrites files atomically without leaving temp files", () => {
    const targetFile = path.join(tempDir, "nested", "state", "data.json");

    writeFileAtomic(targetFile, '{"step":1}\n');
    expect(fs.readFileSync(targetFile, "utf8")).toBe('{"step":1}\n');

    writeFileAtomic(targetFile, new TextEncoder().encode('{"step":2}\n'));
    expect(fs.readFileSync(targetFile, "utf8")).toBe('{"step":2}\n');

    const siblings = fs.readdirSync(path.dirname(targetFile));
    expect(siblings).toEqual(["data.json"]);
  });

  it("creates nested directories idempotently via ensureDirSync", () => {
    const nestedDir = path.join(tempDir, "a", "b", "c");
    ensureDirSync(nestedDir);
    ensureDirSync(nestedDir);
    expect(fs.statSync(nestedDir).isDirectory()).toBe(true);
  });

  it("redacts exact tokens, bot token patterns, and Telegram Bot API URLs", () => {
    const token = "123456789:AAH_test-Token+1.2";
    const sample = [
      `Failed fetching https://api.telegram.org/bot${token}/getUpdates`,
      `file url https://api.telegram.org/file/bot987654:XYZ_abc-9/a.jpg`,
      `standalone bot555111:AbCdEf_123-456`,
      `raw token ${token}`,
      "safe text stays visible",
    ].join(" | ");

    const redacted = redactSecrets(sample, token);
    expect(redacted).not.toContain(token);
    expect(redacted).not.toContain("api.telegram.org/bot");
    expect(redacted).not.toContain("api.telegram.org/file/bot");
    expect(redacted).not.toContain("bot555111:AbCdEf_123-456");
    expect(redacted).not.toContain("987654:XYZ_abc-9");
    expect(redacted).toContain("safe text stays visible");

    const downloadUrl =
      "Download failed: https://api.telegram.org/file/bot123456:ABC_def-789/photos/file_1.jpg (500)";
    const redactedWithoutToken = redactSecrets(downloadUrl);
    expect(redactedWithoutToken).not.toContain("123456:ABC_def-789");
    expect(redactedWithoutToken).not.toContain("api.telegram.org/file/bot");
    expect(redactedWithoutToken).toContain("[REDACTED_TELEGRAM_URL]");
    expect(redactedWithoutToken).toContain("(500)");

    const redactedWithDifferentToken = redactSecrets(
      downloadUrl,
      "999999:OTHER_SECRET_TOKEN",
    );
    expect(redactedWithDifferentToken).not.toContain("123456:ABC_def-789");
    expect(redactedWithDifferentToken).toContain("[REDACTED_TELEGRAM_URL]");

    const relativeDownloadPath =
      "GET /file/bot123456:ABC_def-789/photos/file_1.jpg failed";
    const redactedRelative = redactSecrets(relativeDownloadPath);
    expect(redactedRelative).not.toContain("123456:ABC_def-789");
    expect(redactedRelative).toContain("/file/bot[REDACTED]/photos/file_1.jpg");
  });

  it("writes redacted error diagnostics to stderr only", () => {
    const token = "111222:SecretToken_999";
    const stderrChunks: string[] = [];
    const stdoutChunks: string[] = [];
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });
    const stdoutSpy = spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk));
      return true;
    });

    try {
      logError(
        "test",
        `Request failed for https://api.telegram.org/bot${token}/getMe`,
        new Error(`Unauthorized with ${token}`),
        token,
      );
    } finally {
      stderrSpy.mockRestore();
      stdoutSpy.mockRestore();
    }

    expect(stdoutChunks).toHaveLength(0);
    expect(stderrChunks).toHaveLength(1);
    const output = stderrChunks[0] ?? "";
    expect(output).toContain("[test]");
    expect(output).not.toContain(token);
    expect(output).not.toContain("api.telegram.org/bot");
  });

  it("resolves parent bridge root and state paths without referencing /tmp", () => {
    const virtualBridgeRoot = path.resolve(
      path.sep,
      "home",
      "muse-fixture",
      "workspace",
      "telegram-bridge",
    );
    const fakeTsDir = path.join(virtualBridgeRoot, "ts");
    const resolvedRoot = resolveBridgeRoot(fakeTsDir);
    expect(resolvedRoot).toBe(virtualBridgeRoot);

    const defaultRoot = resolveBridgeRoot();
    expect(defaultRoot).toBe(path.resolve(import.meta.dir, "..", "..", ".."));
    expect(resolveBridgeRoot(import.meta.dir)).toBe(defaultRoot);
    expect(resolveBridgeRoot(path.resolve(import.meta.dir, "..", "cli"))).toBe(
      defaultRoot,
    );
    expect(resolveBridgeRoot(path.resolve(import.meta.dir, "..", ".."))).toBe(
      defaultRoot,
    );
    expect(resolveBridgeRoot(path.join(fakeTsDir, "src", "cli"))).toBe(
      virtualBridgeRoot,
    );
    expect(resolveBridgeRoot(path.join(fakeTsDir, "src", "core"))).toBe(
      virtualBridgeRoot,
    );

    const realTsDir = path.join(tempDir, "deployed", "ts");
    const realCliDir = path.join(realTsDir, "src", "cli");
    ensureDirSync(realCliDir);
    writeFileAtomic(path.join(realTsDir, "package.json"), "{}\n");
    expect(resolveBridgeRoot(realTsDir)).toBe(path.join(tempDir, "deployed"));
    expect(resolveBridgeRoot(realCliDir)).toBe(path.join(tempDir, "deployed"));

    const paths = resolveStatePaths(resolvedRoot);
    expect(paths.bridgeEnv).toBe(path.join(resolvedRoot, "bridge.env"));
    expect(paths.stateDir).toBe(path.join(resolvedRoot, "state"));
    expect(paths.inboxDir).toBe(path.join(resolvedRoot, "state", "inbox"));
    expect(paths.claimsDir).toBe(path.join(resolvedRoot, "state", "claims"));
    expect(paths.deadDir).toBe(path.join(resolvedRoot, "state", "dead"));
    expect(paths.sentArchiveDir).toBe(
      path.join(resolvedRoot, "state", "sent-archive"),
    );
    expect(paths.mediaDir).toBe(path.join(resolvedRoot, "state", "media"));
    expect(paths.sentMediaDir).toBe(
      path.join(resolvedRoot, "state", "sent-media"),
    );
    expect(paths.configOverridesFile).toBe(
      path.join(resolvedRoot, "state", "config-overrides.json"),
    );
    expect(paths.configSnapshotFile).toBe(
      path.join(resolvedRoot, "state", "bridge-config.json"),
    );
    expect(paths.expectedChatFile).toBe(
      path.join(resolvedRoot, "state", "expected_chat_id.txt"),
    );
    expect(paths.daemonHeartbeatFile).toBe(
      path.join(resolvedRoot, "state", "daemon_heartbeat.txt"),
    );
    expect(paths.daemonWakeFile).toBe(
      path.join(resolvedRoot, "state", "daemon_wake_at.txt"),
    );
    expect(paths.lastUpdateFile).toBe(
      path.join(resolvedRoot, "state", "last_update_at.txt"),
    );
    expect(paths.botInfoCacheFile).toBe(
      path.join(resolvedRoot, "state", "bot_info.json"),
    );

    for (const value of Object.values(paths)) {
      const normalized = value.replaceAll("\\", "/");
      const relative = path.relative(resolvedRoot, value);
      expect(normalized.startsWith("/tmp")).toBe(false);
      expect(normalized).not.toContain("/tmp");
      expect(relative.startsWith("..")).toBe(false);
      expect(path.isAbsolute(relative)).toBe(false);
    }
  });

  it("returns valid UTC ISO strings and Unix epoch seconds", () => {
    const iso = nowIsoUtc();
    const unix = nowUnixSeconds();
    expect(iso.endsWith("Z")).toBe(true);
    expect(Number.isNaN(Date.parse(iso))).toBe(false);
    expect(Number.isInteger(unix)).toBe(true);
    expect(unix).toBeGreaterThan(1_700_000_000);
  });
});
