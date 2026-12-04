import { afterEach, describe, expect, it } from "bun:test";
import { DEFAULT_RUNTIME_CONFIG } from "../../config/defaults";
import { loadConfigOverrides, resolveRuntimeConfig } from "../../config/load-runtime";
import { saveConfigOverride } from "../../config/save-runtime";
import { CONFIG_KEYS } from "../../config/schema";
import { translateMessage } from "../../i18n/translate";
import { bridgeRouterFeature } from "../bridge-router";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgeConfigFeature } from "./index";

describe("bridgeConfigFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("lists every config key with localized modified tags for overrides", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeConfigFeature,
    ]);

    saveConfigOverride(harness.paths, "pollTimeoutSeconds", 40);
    await harness.bot.handleUpdate(createTextUpdate("/bridge config list"));

    const listEn = harness.sent[0]?.text ?? "";
    expect(listEn).toContain(translateMessage("en", "cmd.config.listHeader"));
    for (const key of CONFIG_KEYS) {
      expect(listEn).toContain(`${key} = `);
    }
    expect(listEn).toContain(
      `pollTimeoutSeconds = 40 (${translateMessage("en", "cmd.config.modifiedTag")})`,
    );
    expect(listEn).not.toContain(
      `maxChunkLength = 4096 (${translateMessage("en", "cmd.config.modifiedTag")})`,
    );

    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge config list"));
    const listFa = harness.sent[1]?.text ?? "";
    expect(listFa).toContain(
      `pollTimeoutSeconds = 40 (${translateMessage("fa", "cmd.config.modifiedTag")})`,
    );
  });

  it("gets individual keys with current value, default, and schema bounds, and rejects unknown keys", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeConfigFeature,
    ]);

    saveConfigOverride(harness.paths, "pollTimeoutSeconds", 35);
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge config get pollTimeoutSeconds"),
    );
    await harness.bot.handleUpdate(createTextUpdate("/bridge config get locale"));
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge config get fallbackEnabled"),
    );
    await harness.bot.handleUpdate(createTextUpdate("/bridge config get nope"));

    expect(harness.sent[0]?.text).toBe(
      translateMessage("en", "cmd.config.getReply", {
        key: "pollTimeoutSeconds",
        value: "35",
        defaultValue: String(DEFAULT_RUNTIME_CONFIG.pollTimeoutSeconds),
        allowed: translateMessage("en", "cmd.config.typeInteger", { min: 5, max: 50 }),
      }),
    );
    expect(harness.sent[1]?.text).toContain("allowed: en | fa");
    expect(harness.sent[2]?.text).toContain(
      translateMessage("en", "cmd.config.typeBoolean"),
    );
    expect(harness.sent[3]?.text).toBe(
      translateMessage("en", "error.unknownConfigKey", { key: "nope" }),
    );
  });

  it("sets values with bounds/lockout checks, instant locale switch, and daemon stop ordering", async () => {
    const events: string[] = [];
    const harness = createFeatureTestHarness({
      mode: "daemon",
      onSendMessage: () => events.push("reply"),
      onDaemonStop: () => events.push("requestDaemonStop"),
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeConfigFeature,
    ]);

    // Bounds error
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge config set pollTimeoutSeconds 999"),
    );
    expect(harness.sent[0]?.text).toContain("pollTimeoutSeconds");
    expect(
      resolveRuntimeConfig(harness.paths.configOverridesFile).pollTimeoutSeconds,
    ).toBe(DEFAULT_RUNTIME_CONFIG.pollTimeoutSeconds);

    // Valid integer update
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge config set pollTimeoutSeconds 30"),
    );
    expect(
      resolveRuntimeConfig(harness.paths.configOverridesFile).pollTimeoutSeconds,
    ).toBe(30);
    expect(harness.sent[1]?.text).toBe(
      translateMessage("en", "cmd.config.setSuccess", {
        key: "pollTimeoutSeconds",
        value: "30",
      }),
    );

    // Instant locale switch
    await harness.bot.handleUpdate(createTextUpdate("/bridge config set locale fa"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).locale).toBe("fa");
    expect(harness.sent[2]?.text).toBe(
      translateMessage("fa", "cmd.config.setSuccess", { key: "locale", value: "fa" }),
    );

    // Lockout guard when disabling daemonDesired while fallbackEnabled is false
    saveConfigOverride(harness.paths, "fallbackEnabled", false);
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge config set daemonDesired false"),
    );
    expect(harness.sent[3]?.text).toBe(translateMessage("fa", "error.lockout"));
    expect(harness.getDaemonStopCalls()).toBe(0);

    // Force disables daemonDesired -> replies first, then calls requestDaemonStop
    events.length = 0;
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge config set daemonDesired false --force"),
    );
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).daemonDesired).toBe(
      false,
    );
    expect(events).toEqual(["reply", "requestDaemonStop"]);
    expect(harness.sent[4]?.text).toContain(
      translateMessage("fa", "error.lockoutForced"),
    );
  });

  it("resets single keys and resets all overrides in default locale", async () => {
    const harness = createFeatureTestHarness({ mode: "fallback" });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeConfigFeature,
    ]);

    saveConfigOverride(harness.paths, "locale", "fa");
    saveConfigOverride(harness.paths, "pollTimeoutSeconds", 45);

    await harness.bot.handleUpdate(
      createTextUpdate("/bridge config reset pollTimeoutSeconds"),
    );
    expect(
      resolveRuntimeConfig(harness.paths.configOverridesFile).pollTimeoutSeconds,
    ).toBe(DEFAULT_RUNTIME_CONFIG.pollTimeoutSeconds);
    expect(harness.sent[0]?.text).toBe(
      translateMessage("fa", "cmd.config.resetKeySuccess", {
        key: "pollTimeoutSeconds",
        value: String(DEFAULT_RUNTIME_CONFIG.pollTimeoutSeconds),
      }),
    );

    // Resetting locale switches reply back to default "en" immediately
    await harness.bot.handleUpdate(createTextUpdate("/bridge config reset locale"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).locale).toBe("en");
    expect(harness.sent[1]?.text).toBe(
      translateMessage("en", "cmd.config.resetKeySuccess", {
        key: "locale",
        value: "en",
      }),
    );

    // Reset all from fa locale replies in default "en"
    saveConfigOverride(harness.paths, "locale", "fa");
    saveConfigOverride(harness.paths, "maxChunkLength", 1024);
    await harness.bot.handleUpdate(createTextUpdate("/bridge config reset all"));
    expect(loadConfigOverrides(harness.paths.configOverridesFile)).toEqual({});
    expect(harness.sent[2]?.text).toBe(
      translateMessage("en", "cmd.config.resetAllSuccess"),
    );

    // Invalid sub-action
    await harness.bot.handleUpdate(createTextUpdate("/bridge config bogus"));
    expect(harness.sent[3]?.text).toBe(
      translateMessage("en", "error.invalidArgs", {
        usage: translateMessage("en", "cmd.config.usage"),
      }),
    );
  });
});
