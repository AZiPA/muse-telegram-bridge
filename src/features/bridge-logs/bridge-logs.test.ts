import { afterEach, describe, expect, it } from "bun:test";
import { saveConfigOverride } from "../../config/save-runtime";
import { writeFileAtomic } from "../../core/fs-atomic";
import { translateMessage } from "../../i18n/translate";
import { bridgeRouterFeature } from "../bridge-router";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgeLogsFeature } from "./index";

describe("bridgeLogsFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("reports missing or empty log files cleanly in both locales", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeLogsFeature]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge logs"));
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "cmd.logs.empty"));

    writeFileAtomic(harness.paths.daemonLogFile, "\n   \n\t\n");
    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge logs"));
    expect(harness.sent[1]?.text).toBe(translateMessage("fa", "cmd.logs.empty"));
  });

  it("returns default 15 and custom tail line counts, ignores blanks, and rejects out-of-bounds args", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeLogsFeature]);

    const lines: string[] = [];
    for (let i = 1; i <= 20; i += 1) {
      lines.push(`log-entry-${i}`);
      if (i % 5 === 0) lines.push("   ");
    }
    writeFileAtomic(harness.paths.daemonLogFile, `${lines.join("\n")}\n`);

    await harness.bot.handleUpdate(createTextUpdate("/bridge logs"));
    const defaultReply = harness.sent[0]?.text ?? "";
    expect(defaultReply).toContain(translateMessage("en", "cmd.logs.header", { count: 15 }));
    expect(defaultReply).not.toContain("log-entry-5\n");
    expect(defaultReply).toContain("log-entry-6");
    expect(defaultReply).toContain("log-entry-20");

    await harness.bot.handleUpdate(createTextUpdate("/bridge logs 3"));
    expect(harness.sent[1]?.text).toBe(
      [
        translateMessage("en", "cmd.logs.header", { count: 3 }),
        "<pre>log-entry-18",
        "log-entry-19",
        "log-entry-20</pre>",
      ].join("\n"),
    );

    const invalidInputs = [
      "/bridge logs 0",
      "/bridge logs 51",
      "/bridge logs -2",
      "/bridge logs abc",
      "/bridge logs 5 extra",
    ];
    for (const cmd of invalidInputs) {
      await harness.bot.handleUpdate(createTextUpdate(cmd));
    }
    const expectedError = translateMessage("en", "error.invalidArgs", {
      usage: translateMessage("en", "cmd.logs.usage"),
    });
    for (let idx = 2; idx < 2 + invalidInputs.length; idx += 1) {
      expect(harness.sent[idx]?.text).toBe(expectedError);
    }
  });

  it("redacts secrets and trims oldest lines to stay within maxChunkLength", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeLogsFeature]);
    saveConfigOverride(harness.paths, "maxChunkLength", 256);

    const token = harness.env.botToken;
    const entries = [
      `line-1 ${"A".repeat(80)}`,
      `line-2 ${"B".repeat(80)}`,
      `line-3 ${"C".repeat(80)}`,
      `line-4 leaked https://api.telegram.org/bot${token}/getUpdates raw=${token}`,
    ];
    writeFileAtomic(harness.paths.daemonLogFile, `${entries.join("\n")}\n`);

    await harness.bot.handleUpdate(createTextUpdate("/bridge logs 10"));
    const reply = harness.sent[0]?.text ?? "";
    expect(reply.length).toBeLessThanOrEqual(256);
    expect(reply).not.toContain(token);
    expect(reply).not.toContain("api.telegram.org/bot");
    expect(reply).toContain("line-4 leaked");
    expect(reply).not.toContain("line-1");
  });

  it("wraps logs in <pre>, escapes &, <, >, and preserves triple backticks in rich mode", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeLogsFeature]);

    const entries = [
      "warn: a < b && c > d",
      "payload: </pre><script>alert(1)</script>",
      "fence: ```ts const ok = true; ```",
    ];
    writeFileAtomic(harness.paths.daemonLogFile, `${entries.join("\n")}\n`);

    await harness.bot.handleUpdate(createTextUpdate("/bridge logs 5"));
    expect(harness.apiCalls.map((c) => c.method)).toEqual(["sendRichMessage"]);
    expect(harness.sentRichMessages).toHaveLength(1);
    const expectedBody = [
      translateMessage("en", "cmd.logs.header", { count: 3 }),
      "<pre>warn: a &lt; b &amp;&amp; c &gt; d",
      "payload: &lt;/pre&gt;&lt;script&gt;alert(1)&lt;/script&gt;",
      "fence: ```ts const ok = true; ```</pre>",
    ].join("\n");
    expect(harness.sentRichMessages[0]?.rich_message.markdown).toBe(expectedBody);
  });

  it("never splits escaped HTML entities when truncating a single long line in rich mode", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeLogsFeature]);
    saveConfigOverride(harness.paths, "maxChunkLength", 256);

    writeFileAtomic(harness.paths.daemonLogFile, `${"<&>".repeat(120)}\n`);

    await harness.bot.handleUpdate(createTextUpdate("/bridge logs 1"));
    const reply = harness.sent[0]?.text ?? "";
    expect(reply.length).toBeLessThanOrEqual(256);
    expect(reply).toContain("<pre>");
    expect(reply.endsWith("</pre>")).toBe(true);
    const inner = reply.slice(reply.indexOf("<pre>") + 5, -6);
    // Every '&' must start a complete &amp;, &lt;, or &gt; entity
    expect(inner.replace(/&(amp|lt|gt);/g, "")).not.toContain("&");
  });

  it("sends plain unescaped log lines via sendMessage when richMessagesEnabled is false", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeLogsFeature]);
    saveConfigOverride(harness.paths, "richMessagesEnabled", false);

    const entries = [
      "plain: a < b && c > d",
      "fence: ```code```",
    ];
    writeFileAtomic(harness.paths.daemonLogFile, `${entries.join("\n")}\n`);

    await harness.bot.handleUpdate(createTextUpdate("/bridge logs 5"));
    expect(harness.apiCalls.map((c) => c.method)).toEqual(["sendMessage"]);
    expect(harness.sentRichMessages).toHaveLength(0);
    expect(harness.sent[0]?.text).toBe(
      [
        translateMessage("en", "cmd.logs.header", { count: 2 }),
        "plain: a < b && c > d",
        "fence: ```code```",
      ].join("\n"),
    );
  });
});
