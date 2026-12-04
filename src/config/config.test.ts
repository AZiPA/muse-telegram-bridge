import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveStatePaths } from "../core/paths";
import {
  CONFIG_KEYS,
  DEFAULT_RUNTIME_CONFIG,
  loadBridgeEnv,
  loadConfigOverrides,
  parseConfigInput,
  resetAllConfig,
  resetConfigKey,
  resolveRuntimeConfig,
  saveConfigOverride,
  validateConfigValue,
} from "./index";

describe("bridge.env loader", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-env-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("parses quoted values, ignores comments, and defaults ALLOWED_CHAT_ID", () => {
    const envPath = path.join(tempDir, "bridge.env");
    fs.writeFileSync(
      envPath,
      [
        "# Bridge secrets",
        "",
        'TELEGRAM_BOT_TOKEN="123456:ABC-DEF_xyz"',
        "ALLOWED_TELEGRAM_USER_ID='987654321'",
      ].join("\r\n"),
      "utf8",
    );

    const env = loadBridgeEnv(envPath);
    expect(env).toEqual({
      botToken: "123456:ABC-DEF_xyz",
      allowedUserId: 987654321,
      allowedChatId: 987654321,
    });
  });

  it("parses explicit negative ALLOWED_CHAT_ID", () => {
    const envPath = path.join(tempDir, "bridge.env");
    fs.writeFileSync(
      envPath,
      [
        "TELEGRAM_BOT_TOKEN=123456:TOKEN",
        "ALLOWED_TELEGRAM_USER_ID=42",
        "ALLOWED_CHAT_ID=-1001234567890",
      ].join("\n"),
      "utf8",
    );

    expect(loadBridgeEnv(envPath)).toEqual({
      botToken: "123456:TOKEN",
      allowedUserId: 42,
      allowedChatId: -1001234567890,
    });
  });

  it("returns null on missing file or invalid values and never reads process.env", () => {
    const prevToken = process.env.TELEGRAM_BOT_TOKEN;
    const prevUser = process.env.ALLOWED_TELEGRAM_USER_ID;
    process.env.TELEGRAM_BOT_TOKEN = "999999:PROCESS_ENV_TOKEN";
    process.env.ALLOWED_TELEGRAM_USER_ID = "12345";

    try {
      expect(loadBridgeEnv(path.join(tempDir, "missing.env"))).toBeNull();

      const badUserPath = path.join(tempDir, "bad-user.env");
      fs.writeFileSync(
        badUserPath,
        "TELEGRAM_BOT_TOKEN=123:abc\nALLOWED_TELEGRAM_USER_ID=12.5\n",
        "utf8",
      );
      expect(loadBridgeEnv(badUserPath)).toBeNull();

      const badChatPath = path.join(tempDir, "bad-chat.env");
      fs.writeFileSync(
        badChatPath,
        "TELEGRAM_BOT_TOKEN=123:abc\nALLOWED_TELEGRAM_USER_ID=12\nALLOWED_CHAT_ID=abc\n",
        "utf8",
      );
      expect(loadBridgeEnv(badChatPath)).toBeNull();

      const emptyTokenPath = path.join(tempDir, "empty-token.env");
      fs.writeFileSync(
        emptyTokenPath,
        "TELEGRAM_BOT_TOKEN=\nALLOWED_TELEGRAM_USER_ID=12\n",
        "utf8",
      );
      expect(loadBridgeEnv(emptyTokenPath)).toBeNull();
    } finally {
      if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = prevToken;
      if (prevUser === undefined) delete process.env.ALLOWED_TELEGRAM_USER_ID;
      else process.env.ALLOWED_TELEGRAM_USER_ID = prevUser;
    }
  });
});

describe("runtime config schema, persistence, and lockout guard", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-config-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("resolves defaults when overrides file does not exist", () => {
    const paths = resolveStatePaths(tempDir);
    expect(loadConfigOverrides(paths.configOverridesFile)).toEqual({});
    expect(resolveRuntimeConfig(paths.configOverridesFile)).toEqual(
      DEFAULT_RUNTIME_CONFIG,
    );
  });

  it("parses Telegram inputs and enforces strict bounds", () => {
    expect(parseConfigInput("locale", " FA ")).toEqual({ ok: true, value: "fa" });
    expect(parseConfigInput("locale", "de").ok).toBe(false);

    for (const truthy of ["true", "TRUE", "on", "ON", "1"]) {
      expect(parseConfigInput("fallbackEnabled", truthy)).toEqual({
        ok: true,
        value: true,
      });
    }
    for (const falsy of ["false", "off", "0"]) {
      expect(parseConfigInput("daemonDesired", falsy)).toEqual({
        ok: true,
        value: false,
      });
    }
    expect(parseConfigInput("fallbackEnabled", "yes").ok).toBe(false);

    expect(parseConfigInput("pollTimeoutSeconds", "5")).toEqual({ ok: true, value: 5 });
    expect(parseConfigInput("pollTimeoutSeconds", "50")).toEqual({ ok: true, value: 50 });
    expect(parseConfigInput("pollTimeoutSeconds", "4").ok).toBe(false);
    expect(parseConfigInput("pollTimeoutSeconds", "51").ok).toBe(false);
    expect(parseConfigInput("pollTimeoutSeconds", "25.5").ok).toBe(false);
    expect(parseConfigInput("pollTimeoutSeconds", "25s").ok).toBe(false);

    expect(validateConfigValue("oneShotTimeoutSeconds", 3).ok).toBe(true);
    expect(validateConfigValue("oneShotTimeoutSeconds", 11).ok).toBe(true);
    expect(validateConfigValue("oneShotTimeoutSeconds", 12).ok).toBe(false);
    expect(validateConfigValue("daemonWakeCooldownSeconds", 59).ok).toBe(false);
    expect(validateConfigValue("daemonWakeCooldownSeconds", 3600).ok).toBe(true);
    expect(validateConfigValue("daemonStaleHeartbeatSeconds", 29).ok).toBe(false);
    expect(validateConfigValue("daemonStaleHeartbeatSeconds", 600).ok).toBe(true);
    expect(validateConfigValue("idleResetDays", 0).ok).toBe(false);
    expect(validateConfigValue("idleResetDays", 14).ok).toBe(true);
    expect(validateConfigValue("maxChunkLength", 255).ok).toBe(false);
    expect(validateConfigValue("maxChunkLength", 4096).ok).toBe(true);

    expect(DEFAULT_RUNTIME_CONFIG.typingEnabled).toBe(true);
    expect(DEFAULT_RUNTIME_CONFIG.typingMaxSeconds).toBe(300);
    expect(DEFAULT_RUNTIME_CONFIG.replyToMaxChars).toBe(1500);

    expect(parseConfigInput("typingEnabled", "off")).toEqual({ ok: true, value: false });
    expect(parseConfigInput("typingEnabled", "on")).toEqual({ ok: true, value: true });
    expect(parseConfigInput("typingEnabled", "maybe").ok).toBe(false);

    expect(parseConfigInput("typingMaxSeconds", "10")).toEqual({ ok: true, value: 10 });
    expect(parseConfigInput("typingMaxSeconds", "900")).toEqual({ ok: true, value: 900 });
    expect(validateConfigValue("typingMaxSeconds", 9).ok).toBe(false);
    expect(validateConfigValue("typingMaxSeconds", 901).ok).toBe(false);

    expect(parseConfigInput("replyToMaxChars", "100")).toEqual({ ok: true, value: 100 });
    expect(parseConfigInput("replyToMaxChars", "4096")).toEqual({ ok: true, value: 4096 });
    expect(validateConfigValue("replyToMaxChars", 99).ok).toBe(false);
    expect(validateConfigValue("replyToMaxChars", 4097).ok).toBe(false);

    // Phase 6a keys: defaults, string parsing, and bounds
    expect(DEFAULT_RUNTIME_CONFIG.richMessagesEnabled).toBe(true);
    expect(DEFAULT_RUNTIME_CONFIG.richMessageMaxChars).toBe(32768);
    expect(DEFAULT_RUNTIME_CONFIG.mdButtonEnabled).toBe(true);
    expect(DEFAULT_RUNTIME_CONFIG.mdButtonMinChars).toBe(300);
    expect(DEFAULT_RUNTIME_CONFIG.sentArchiveMaxEntries).toBe(200);
    expect(DEFAULT_RUNTIME_CONFIG.sequentialWake).toBe(true);

    expect(parseConfigInput("richMessagesEnabled", "off")).toEqual({ ok: true, value: false });
    expect(parseConfigInput("richMessagesEnabled", "on")).toEqual({ ok: true, value: true });
    expect(parseConfigInput("richMessagesEnabled", "nope").ok).toBe(false);

    expect(parseConfigInput("richMessageMaxChars", "4096")).toEqual({ ok: true, value: 4096 });
    expect(parseConfigInput("richMessageMaxChars", "32768")).toEqual({ ok: true, value: 32768 });
    expect(validateConfigValue("richMessageMaxChars", 4095).ok).toBe(false);
    expect(validateConfigValue("richMessageMaxChars", 32769).ok).toBe(false);
    expect(parseConfigInput("richMessageMaxChars", "4095").ok).toBe(false);
    expect(parseConfigInput("richMessageMaxChars", "32769").ok).toBe(false);

    expect(parseConfigInput("mdButtonEnabled", "0")).toEqual({ ok: true, value: false });
    expect(parseConfigInput("mdButtonEnabled", "1")).toEqual({ ok: true, value: true });
    expect(parseConfigInput("mdButtonEnabled", "enabled").ok).toBe(false);

    expect(parseConfigInput("mdButtonMinChars", "0")).toEqual({ ok: true, value: 0 });
    expect(parseConfigInput("mdButtonMinChars", "32768")).toEqual({ ok: true, value: 32768 });
    expect(validateConfigValue("mdButtonMinChars", -1).ok).toBe(false);
    expect(validateConfigValue("mdButtonMinChars", 32769).ok).toBe(false);
    expect(parseConfigInput("mdButtonMinChars", "-1").ok).toBe(false);

    expect(parseConfigInput("sentArchiveMaxEntries", "20")).toEqual({ ok: true, value: 20 });
    expect(parseConfigInput("sentArchiveMaxEntries", "2000")).toEqual({ ok: true, value: 2000 });
    expect(validateConfigValue("sentArchiveMaxEntries", 19).ok).toBe(false);
    expect(validateConfigValue("sentArchiveMaxEntries", 2001).ok).toBe(false);
    expect(parseConfigInput("sentArchiveMaxEntries", "19").ok).toBe(false);

    expect(parseConfigInput("sequentialWake", "false")).toEqual({ ok: true, value: false });
    expect(parseConfigInput("sequentialWake", "true")).toEqual({ ok: true, value: true });
    expect(parseConfigInput("sequentialWake", "serial").ok).toBe(false);

    // Phase 6e key: claimTtlSeconds default, bounds (120..900), and strict integer parsing
    expect(CONFIG_KEYS).toHaveLength(26);
    expect(CONFIG_KEYS).toContain("claimTtlSeconds");
    expect(DEFAULT_RUNTIME_CONFIG.claimTtlSeconds).toBe(300);
    expect(parseConfigInput("claimTtlSeconds", "120")).toEqual({ ok: true, value: 120 });
    expect(parseConfigInput("claimTtlSeconds", "900")).toEqual({ ok: true, value: 900 });
    expect(validateConfigValue("claimTtlSeconds", 119).ok).toBe(false);
    expect(validateConfigValue("claimTtlSeconds", 901).ok).toBe(false);
    expect(parseConfigInput("claimTtlSeconds", "119").ok).toBe(false);
    expect(parseConfigInput("claimTtlSeconds", "901").ok).toBe(false);
    expect(parseConfigInput("claimTtlSeconds", "300.5").ok).toBe(false);
    expect(parseConfigInput("claimTtlSeconds", "300s").ok).toBe(false);

    // Phase 7a keys: defaults, string parsing, and strict bounds
    expect(DEFAULT_RUNTIME_CONFIG.mediaEnabled).toBe(true);
    expect(DEFAULT_RUNTIME_CONFIG.mediaMaxDownloadMb).toBe(20);
    expect(DEFAULT_RUNTIME_CONFIG.mediaRetentionHours).toBe(48);
    expect(DEFAULT_RUNTIME_CONFIG.mediaMaxStorageMb).toBe(500);
    expect(DEFAULT_RUNTIME_CONFIG.mediaMaxEntries).toBe(200);
    expect(DEFAULT_RUNTIME_CONFIG.mediaGroupWindowMs).toBe(1200);
    expect(DEFAULT_RUNTIME_CONFIG.fileButtonEnabled).toBe(true);

    expect(parseConfigInput("mediaEnabled", "off")).toEqual({ ok: true, value: false });
    expect(parseConfigInput("mediaEnabled", "on")).toEqual({ ok: true, value: true });
    expect(parseConfigInput("mediaEnabled", "yes").ok).toBe(false);

    expect(parseConfigInput("mediaMaxDownloadMb", "1")).toEqual({ ok: true, value: 1 });
    expect(parseConfigInput("mediaMaxDownloadMb", "20")).toEqual({ ok: true, value: 20 });
    expect(validateConfigValue("mediaMaxDownloadMb", 0).ok).toBe(false);
    expect(validateConfigValue("mediaMaxDownloadMb", 21).ok).toBe(false);
    expect(parseConfigInput("mediaMaxDownloadMb", "21").ok).toBe(false);
    expect(parseConfigInput("mediaMaxDownloadMb", "10.5").ok).toBe(false);

    expect(parseConfigInput("mediaRetentionHours", "1")).toEqual({ ok: true, value: 1 });
    expect(parseConfigInput("mediaRetentionHours", "720")).toEqual({ ok: true, value: 720 });
    expect(validateConfigValue("mediaRetentionHours", 0).ok).toBe(false);
    expect(validateConfigValue("mediaRetentionHours", 721).ok).toBe(false);

    expect(parseConfigInput("mediaMaxStorageMb", "50")).toEqual({ ok: true, value: 50 });
    expect(parseConfigInput("mediaMaxStorageMb", "10240")).toEqual({
      ok: true,
      value: 10240,
    });
    expect(validateConfigValue("mediaMaxStorageMb", 49).ok).toBe(false);
    expect(validateConfigValue("mediaMaxStorageMb", 10241).ok).toBe(false);

    expect(parseConfigInput("mediaMaxEntries", "10")).toEqual({ ok: true, value: 10 });
    expect(parseConfigInput("mediaMaxEntries", "2000")).toEqual({ ok: true, value: 2000 });
    expect(validateConfigValue("mediaMaxEntries", 9).ok).toBe(false);
    expect(validateConfigValue("mediaMaxEntries", 2001).ok).toBe(false);

    expect(parseConfigInput("mediaGroupWindowMs", "200")).toEqual({ ok: true, value: 200 });
    expect(parseConfigInput("mediaGroupWindowMs", "5000")).toEqual({
      ok: true,
      value: 5000,
    });
    expect(validateConfigValue("mediaGroupWindowMs", 199).ok).toBe(false);
    expect(validateConfigValue("mediaGroupWindowMs", 5001).ok).toBe(false);

    expect(parseConfigInput("fileButtonEnabled", "0")).toEqual({ ok: true, value: false });
    expect(parseConfigInput("fileButtonEnabled", "1")).toEqual({ ok: true, value: true });
    expect(parseConfigInput("fileButtonEnabled", "auto").ok).toBe(false);
  });

  it("persists all 7 Phase 7a media config keys in sparse overrides and bridge-config.json snapshot", () => {
    const paths = resolveStatePaths(tempDir);

    expect(saveConfigOverride(paths, "mediaEnabled", false).ok).toBe(true);
    expect(saveConfigOverride(paths, "mediaMaxDownloadMb", 12).ok).toBe(true);
    expect(saveConfigOverride(paths, "mediaRetentionHours", 72).ok).toBe(true);
    expect(saveConfigOverride(paths, "mediaMaxStorageMb", 1024).ok).toBe(true);
    expect(saveConfigOverride(paths, "mediaMaxEntries", 350).ok).toBe(true);
    expect(saveConfigOverride(paths, "mediaGroupWindowMs", 2500).ok).toBe(true);
    expect(saveConfigOverride(paths, "fileButtonEnabled", false).ok).toBe(true);

    const overridesJson = JSON.parse(
      fs.readFileSync(paths.configOverridesFile, "utf8"),
    );
    const snapshotJson = JSON.parse(
      fs.readFileSync(paths.configSnapshotFile, "utf8"),
    );
    expect(overridesJson).toEqual({
      mediaEnabled: false,
      mediaMaxDownloadMb: 12,
      mediaRetentionHours: 72,
      mediaMaxStorageMb: 1024,
      mediaMaxEntries: 350,
      mediaGroupWindowMs: 2500,
      fileButtonEnabled: false,
    });
    expect(snapshotJson).toEqual({
      ...DEFAULT_RUNTIME_CONFIG,
      mediaEnabled: false,
      mediaMaxDownloadMb: 12,
      mediaRetentionHours: 72,
      mediaMaxStorageMb: 1024,
      mediaMaxEntries: 350,
      mediaGroupWindowMs: 2500,
      fileButtonEnabled: false,
    });

    expect(resetConfigKey(paths, "mediaMaxDownloadMb").ok).toBe(true);
    expect(
      JSON.parse(fs.readFileSync(paths.configSnapshotFile, "utf8")).mediaMaxDownloadMb,
    ).toBe(20);
  });

  it("persists claimTtlSeconds override and materializes it in bridge-config.json snapshot", () => {
    const paths = resolveStatePaths(tempDir);

    expect(saveConfigOverride(paths, "claimTtlSeconds", 450).ok).toBe(true);
    const overridesJson = JSON.parse(
      fs.readFileSync(paths.configOverridesFile, "utf8"),
    );
    const snapshotJson = JSON.parse(
      fs.readFileSync(paths.configSnapshotFile, "utf8"),
    );
    expect(overridesJson).toEqual({ claimTtlSeconds: 450 });
    expect(snapshotJson).toEqual({
      ...DEFAULT_RUNTIME_CONFIG,
      claimTtlSeconds: 450,
    });
    expect(snapshotJson.claimTtlSeconds).toBe(450);

    expect(resetConfigKey(paths, "claimTtlSeconds").ok).toBe(true);
    expect(
      JSON.parse(fs.readFileSync(paths.configSnapshotFile, "utf8")).claimTtlSeconds,
    ).toBe(300);
  });

  it("includes all 6 Phase 6a keys in bridge-config.json snapshot and sparse overrides", () => {
    const paths = resolveStatePaths(tempDir);

    expect(saveConfigOverride(paths, "richMessagesEnabled", false).ok).toBe(true);
    expect(saveConfigOverride(paths, "richMessageMaxChars", 16384).ok).toBe(true);
    expect(saveConfigOverride(paths, "mdButtonEnabled", false).ok).toBe(true);
    expect(saveConfigOverride(paths, "mdButtonMinChars", 0).ok).toBe(true);
    expect(saveConfigOverride(paths, "sentArchiveMaxEntries", 500).ok).toBe(true);
    expect(saveConfigOverride(paths, "sequentialWake", false).ok).toBe(true);

    const overridesJson = JSON.parse(
      fs.readFileSync(paths.configOverridesFile, "utf8"),
    );
    const snapshotJson = JSON.parse(
      fs.readFileSync(paths.configSnapshotFile, "utf8"),
    );
    expect(overridesJson).toEqual({
      richMessagesEnabled: false,
      richMessageMaxChars: 16384,
      mdButtonEnabled: false,
      mdButtonMinChars: 0,
      sentArchiveMaxEntries: 500,
      sequentialWake: false,
    });
    expect(snapshotJson).toEqual({
      ...DEFAULT_RUNTIME_CONFIG,
      richMessagesEnabled: false,
      richMessageMaxChars: 16384,
      mdButtonEnabled: false,
      mdButtonMinChars: 0,
      sentArchiveMaxEntries: 500,
      sequentialWake: false,
    });
    expect(snapshotJson.sequentialWake).toBe(false);
  });

  it("stores sparse overrides and full materialized bridge-config.json snapshot", () => {
    const paths = resolveStatePaths(tempDir);

    const saved = saveConfigOverride(paths, "pollTimeoutSeconds", 40);
    expect(saved.ok).toBe(true);

    const overridesJson = JSON.parse(
      fs.readFileSync(paths.configOverridesFile, "utf8"),
    );
    const snapshotJson = JSON.parse(
      fs.readFileSync(paths.configSnapshotFile, "utf8"),
    );
    expect(overridesJson).toEqual({ pollTimeoutSeconds: 40 });
    expect(snapshotJson).toEqual({
      ...DEFAULT_RUNTIME_CONFIG,
      pollTimeoutSeconds: 40,
    });

    const reverted = saveConfigOverride(
      paths,
      "pollTimeoutSeconds",
      DEFAULT_RUNTIME_CONFIG.pollTimeoutSeconds,
    );
    expect(reverted.ok).toBe(true);
    expect(
      JSON.parse(fs.readFileSync(paths.configOverridesFile, "utf8")),
    ).toEqual({});
    expect(
      JSON.parse(fs.readFileSync(paths.configSnapshotFile, "utf8")),
    ).toEqual(DEFAULT_RUNTIME_CONFIG);
  });

  it("recovers cleanly from corrupt JSON and invalid entries while warning stderr", () => {
    const paths = resolveStatePaths(tempDir);
    fs.mkdirSync(paths.stateDir, { recursive: true });
    const warnings: string[] = [];
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      warnings.push(String(chunk));
      return true;
    });

    try {
      fs.writeFileSync(paths.configOverridesFile, "{not valid json", "utf8");
      expect(resolveRuntimeConfig(paths.configOverridesFile)).toEqual(
        DEFAULT_RUNTIME_CONFIG,
      );
      expect(warnings.length).toBeGreaterThan(0);

      fs.writeFileSync(
        paths.configOverridesFile,
        JSON.stringify({
          locale: "fa",
          pollTimeoutSeconds: 999,
          unknownKey: true,
        }),
        "utf8",
      );
      expect(loadConfigOverrides(paths.configOverridesFile)).toEqual({
        locale: "fa",
      });
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it("blocks lockout unless force is enabled, and supports key/all resets", () => {
    const paths = resolveStatePaths(tempDir);

    expect(saveConfigOverride(paths, "fallbackEnabled", false).ok).toBe(true);

    const blocked = saveConfigOverride(paths, "daemonDesired", false);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error).toBe("lockout_blocked");
    }
    expect(resolveRuntimeConfig(paths.configOverridesFile).daemonDesired).toBe(true);

    const forced = saveConfigOverride(paths, "daemonDesired", false, { force: true });
    expect(forced.ok).toBe(true);
    expect(resolveRuntimeConfig(paths.configOverridesFile)).toEqual({
      ...DEFAULT_RUNTIME_CONFIG,
      fallbackEnabled: false,
      daemonDesired: false,
    });

    const resetUnrelatedBlocked = resetConfigKey(paths, "locale");
    expect(resetUnrelatedBlocked.ok).toBe(false);
    if (!resetUnrelatedBlocked.ok) {
      expect(resetUnrelatedBlocked.error).toBe("lockout_blocked");
    }

    const resetFallback = resetConfigKey(paths, "fallbackEnabled");
    expect(resetFallback.ok).toBe(true);
    expect(resolveRuntimeConfig(paths.configOverridesFile).fallbackEnabled).toBe(true);
    expect(resolveRuntimeConfig(paths.configOverridesFile).daemonDesired).toBe(false);

    const allReset = resetAllConfig(paths);
    expect(allReset).toEqual(DEFAULT_RUNTIME_CONFIG);
    expect(
      JSON.parse(fs.readFileSync(paths.configOverridesFile, "utf8")),
    ).toEqual({});
    expect(
      JSON.parse(fs.readFileSync(paths.configSnapshotFile, "utf8")),
    ).toEqual(DEFAULT_RUNTIME_CONFIG);
  });
});
