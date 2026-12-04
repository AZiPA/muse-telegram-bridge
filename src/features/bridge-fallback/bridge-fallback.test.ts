import { afterEach, describe, expect, it } from "bun:test";
import { resolveRuntimeConfig } from "../../config/load-runtime";
import { saveConfigOverride } from "../../config/save-runtime";
import { translateMessage } from "../../i18n/translate";
import { bridgeRouterFeature, formatBridgeRichReply } from "../bridge-router";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgeFallbackFeature } from "./index";

describe("bridgeFallbackFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("toggles fallbackEnabled via on/off/true/false and replies with usage on bad args", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeFallbackFeature,
    ]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge fallback off"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).fallbackEnabled).toBe(
      false,
    );
    expect(harness.sent[0]?.text).toBe(
      translateMessage("en", "cmd.fallback.updated", {
        state: translateMessage("en", "state.disabled"),
      }),
    );

    await harness.bot.handleUpdate(createTextUpdate("/bridge fallback true"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).fallbackEnabled).toBe(
      true,
    );
    expect(harness.sent[1]?.text).toBe(
      translateMessage("en", "cmd.fallback.updated", {
        state: translateMessage("en", "state.enabled"),
      }),
    );

    await harness.bot.handleUpdate(createTextUpdate("/bridge fallback false"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).fallbackEnabled).toBe(
      false,
    );

    await harness.bot.handleUpdate(createTextUpdate("/bridge fallback on"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).fallbackEnabled).toBe(
      true,
    );

    await harness.bot.handleUpdate(createTextUpdate("/bridge fallback maybe"));
    await harness.bot.handleUpdate(createTextUpdate("/bridge fallback"));
    await harness.bot.handleUpdate(createTextUpdate("/bridge fallback off --invalid"));

    const expectedUsage = translateMessage("en", "error.invalidArgs", {
      usage: translateMessage("en", "cmd.fallback.usage"),
    });
    expect(harness.sent[4]?.text).toBe(expectedUsage);
    expect(harness.sent[5]?.text).toBe(expectedUsage);
    expect(harness.sent[6]?.text).toBe(expectedUsage);
  });

  it("enforces lockout guard when daemonDesired is false unless --force is passed", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeFallbackFeature,
    ]);

    saveConfigOverride(harness.paths, "daemonDesired", false);

    await harness.bot.handleUpdate(createTextUpdate("/bridge fallback off"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).fallbackEnabled).toBe(
      true,
    );
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "error.lockout"));

    await harness.bot.handleUpdate(createTextUpdate("/bridge fallback off --force"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).fallbackEnabled).toBe(
      false,
    );
    expect(harness.sent[1]?.text).toBe(
      formatBridgeRichReply(
        `${translateMessage("en", "cmd.fallback.updated", {
          state: translateMessage("en", "state.disabled"),
        })}\n${translateMessage("en", "error.lockoutForced")}`,
      ),
    );
  });
});
