import { afterEach, describe, expect, it } from "bun:test";
import { saveConfigOverride } from "../../config/save-runtime";
import { translateMessage } from "../../i18n/translate";
import { bridgePingFeature } from "../bridge-ping";
import { bridgeRouterFeature, formatBridgeRichReply } from "../bridge-router";
import { bridgeStatusFeature } from "../bridge-status";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgeHelpFeature } from "./index";

describe("bridgeHelpFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("dynamically formats registered subcommands in both en and fa locales", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;

    const commands = installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeHelpFeature,
      bridgePingFeature,
      bridgeStatusFeature,
    ]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge help"));

    const expectedEn = [
      translateMessage("en", "cmd.help.header"),
      ...commands.map((cmd) =>
        translateMessage("en", "cmd.help.line", {
          usage: translateMessage("en", cmd.usageKey),
          description: translateMessage("en", cmd.descriptionKey),
        }),
      ),
    ].join("\n");
    expect(harness.sent[0]?.text).toBe(formatBridgeRichReply(expectedEn));

    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge help"));

    const expectedFa = [
      translateMessage("fa", "cmd.help.header"),
      ...commands.map((cmd) =>
        translateMessage("fa", "cmd.help.line", {
          usage: translateMessage("fa", cmd.usageKey),
          description: translateMessage("fa", cmd.descriptionKey),
        }),
      ),
    ].join("\n");
    expect(harness.sent[1]?.text).toBe(formatBridgeRichReply(expectedFa));
  });
});
