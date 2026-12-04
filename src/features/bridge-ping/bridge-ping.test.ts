import { afterEach, describe, expect, it } from "bun:test";
import { saveConfigOverride } from "../../config/save-runtime";
import { nowUnixSeconds } from "../../core/time";
import { translateMessage } from "../../i18n/translate";
import { bridgeRouterFeature } from "../bridge-router";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgePingFeature } from "./index";

describe("bridgePingFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("reports daemon mode and computed uptime in seconds", async () => {
    const startedAt = nowUnixSeconds() - 125;
    const harness = createFeatureTestHarness({ mode: "daemon", startedAt });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgePingFeature]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge ping"));

    expect(harness.sent).toHaveLength(1);
    const replyText = harness.sent[0]?.text ?? "";
    const match = replyText.match(/uptime (\d+)s/);
    expect(match).not.toBeNull();
    const reportedSeconds = Number(match?.[1]);
    expect(reportedSeconds).toBeGreaterThanOrEqual(125);
    expect(reportedSeconds).toBeLessThanOrEqual(128);
    expect(replyText).toBe(
      translateMessage("en", "cmd.ping.reply", {
        mode: "daemon",
        uptimeSeconds: reportedSeconds,
      }),
    );
  });

  it("reports fallback mode, clamps future startedAt to 0, and localizes in fa", async () => {
    const harness = createFeatureTestHarness({
      mode: "fallback",
      startedAt: nowUnixSeconds() + 60,
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgePingFeature]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge ping"));
    expect(harness.sent[0]?.text).toBe(
      translateMessage("en", "cmd.ping.reply", {
        mode: "fallback",
        uptimeSeconds: 0,
      }),
    );

    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge ping"));
    expect(harness.sent[1]?.text).toBe(
      translateMessage("fa", "cmd.ping.reply", {
        mode: "fallback",
        uptimeSeconds: 0,
      }),
    );
  });
});
