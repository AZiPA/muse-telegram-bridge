import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import { resolveRuntimeConfig } from "../../config/load-runtime";
import { saveConfigOverride } from "../../config/save-runtime";
import { writeFileAtomic } from "../../core/fs-atomic";
import { translateMessage } from "../../i18n/translate";
import { bridgeRouterFeature, formatBridgeRichReply } from "../bridge-router";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgeDaemonFeature } from "./index";

describe("bridgeDaemonFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("stops daemon by persisting daemonDesired=false, replying first, then calling requestDaemonStop()", async () => {
    const events: string[] = [];
    const harness = createFeatureTestHarness({
      mode: "daemon",
      onSendMessage: () => events.push("reply"),
      onDaemonStop: () => events.push("requestDaemonStop"),
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeDaemonFeature,
    ]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge daemon stop"));

    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).daemonDesired).toBe(
      false,
    );
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "cmd.daemon.stopped"));
    expect(events).toEqual(["reply", "requestDaemonStop"]);
  });

  it("does not call requestDaemonStop() when stopped from fallback mode", async () => {
    const harness = createFeatureTestHarness({ mode: "fallback" });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeDaemonFeature,
    ]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge daemon stop"));

    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).daemonDesired).toBe(
      false,
    );
    expect(harness.getDaemonStopCalls()).toBe(0);
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "cmd.daemon.stopped"));
  });

  it("enforces lockout guard on stop unless --force is supplied", async () => {
    const events: string[] = [];
    const harness = createFeatureTestHarness({
      mode: "daemon",
      onSendMessage: () => events.push("reply"),
      onDaemonStop: () => events.push("requestDaemonStop"),
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeDaemonFeature,
    ]);

    saveConfigOverride(harness.paths, "fallbackEnabled", false);

    await harness.bot.handleUpdate(createTextUpdate("/bridge daemon stop"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).daemonDesired).toBe(
      true,
    );
    expect(harness.getDaemonStopCalls()).toBe(0);
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "error.lockout"));

    events.length = 0;
    await harness.bot.handleUpdate(createTextUpdate("/bridge daemon stop --force"));
    expect(resolveRuntimeConfig(harness.paths.configOverridesFile).daemonDesired).toBe(
      false,
    );
    expect(events).toEqual(["reply", "requestDaemonStop"]);
    expect(harness.sent[1]?.text).toBe(
      formatBridgeRichReply(
        `${translateMessage("en", "cmd.daemon.stopped")}\n${translateMessage("en", "error.lockoutForced")}`,
      ),
    );
  });

  it("starts daemon, clears wake cooldown file, and differentiates daemon vs fallback status", async () => {
    const fallbackHarness = createFeatureTestHarness({ mode: "fallback" });
    cleanup = fallbackHarness.cleanup;
    installFeatures(fallbackHarness.bot, fallbackHarness.deps, [
      bridgeRouterFeature,
      bridgeDaemonFeature,
    ]);

    saveConfigOverride(fallbackHarness.paths, "daemonDesired", false);
    writeFileAtomic(fallbackHarness.paths.daemonWakeFile, "1750000000\n");
    expect(fs.existsSync(fallbackHarness.paths.daemonWakeFile)).toBe(true);

    await fallbackHarness.bot.handleUpdate(createTextUpdate("/bridge daemon start"));
    expect(
      resolveRuntimeConfig(fallbackHarness.paths.configOverridesFile).daemonDesired,
    ).toBe(true);
    expect(fs.existsSync(fallbackHarness.paths.daemonWakeFile)).toBe(false);
    expect(fallbackHarness.sent[0]?.text).toBe(
      translateMessage("en", "cmd.daemon.started"),
    );

    // Calling start when wake file does not exist ignores ENOENT cleanly.
    await fallbackHarness.bot.handleUpdate(createTextUpdate("/bridge daemon start"));
    expect(fallbackHarness.sent[1]?.text).toBe(
      translateMessage("en", "cmd.daemon.started"),
    );

    fallbackHarness.cleanup();
    const daemonHarness = createFeatureTestHarness({ mode: "daemon" });
    cleanup = daemonHarness.cleanup;
    installFeatures(daemonHarness.bot, daemonHarness.deps, [
      bridgeRouterFeature,
      bridgeDaemonFeature,
    ]);
    await daemonHarness.bot.handleUpdate(createTextUpdate("/bridge daemon start"));
    expect(daemonHarness.sent[0]?.text).toBe(
      translateMessage("en", "cmd.daemon.alreadyRunning"),
    );

    await daemonHarness.bot.handleUpdate(createTextUpdate("/bridge daemon bogus"));
    expect(daemonHarness.sent[1]?.text).toBe(
      translateMessage("en", "error.invalidArgs", {
        usage: translateMessage("en", "cmd.daemon.usage"),
      }),
    );
  });
});
