import { afterEach, describe, expect, it } from "bun:test";
import { resolveRuntimeConfig } from "../../config/load-runtime";
import { saveConfigOverride } from "../../config/save-runtime";
import { translateMessage } from "../../i18n/translate";
import { bridgeRouterFeature } from "../bridge-router";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgeLangFeature } from "./index";

describe("bridgeLangFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("switches between en and fa and replies immediately in the newly selected locale", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeLangFeature]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge lang fa"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).locale).toBe("fa");
    expect(harness.sent[0]?.text).toBe(
      translateMessage("fa", "cmd.lang.updated", { locale: "fa" }),
    );

    await harness.bot.handleUpdate(createTextUpdate("/bridge lang EN"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).locale).toBe("en");
    expect(harness.sent[1]?.text).toBe(
      translateMessage("en", "cmd.lang.updated", { locale: "en" }),
    );
  });

  it("rejects unsupported locales and invalid argument counts without modifying config", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeLangFeature]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge lang de"));
    await harness.bot.handleUpdate(createTextUpdate("/bridge lang"));
    await harness.bot.handleUpdate(createTextUpdate("/bridge lang fa extra"));

    const expectedUsage = translateMessage("en", "error.invalidArgs", {
      usage: translateMessage("en", "cmd.lang.usage"),
    });
    expect(harness.sent[0]?.text).toBe(expectedUsage);
    expect(harness.sent[1]?.text).toBe(expectedUsage);
    expect(harness.sent[2]?.text).toBe(expectedUsage);
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).locale).toBe("en");
  });

  it("replies with lockout error in the current locale without modifying config when locked out", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeLangFeature]);

    expect(saveConfigOverride(harness.paths, "fallbackEnabled", false).ok).toBe(true);
    expect(
      saveConfigOverride(harness.paths, "daemonDesired", false, { force: true }).ok,
    ).toBe(true);

    await harness.bot.handleUpdate(createTextUpdate("/bridge lang fa"));

    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).locale).toBe("en");
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "error.lockout"));
  });
});
