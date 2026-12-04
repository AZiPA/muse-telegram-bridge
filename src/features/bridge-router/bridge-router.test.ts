import { afterEach, describe, expect, it } from "bun:test";
import { GrammyError } from "grammy";
import { saveConfigOverride } from "../../config/save-runtime";
import { translateMessage } from "../../i18n/translate";
import { readSentArchiveText } from "../../state/read-sent-archive";
import { bridgeHelpFeature } from "../bridge-help";
import { bridgeLangFeature } from "../bridge-lang";
import { installFeatures } from "../install-features";
import { MD_CALLBACK_DATA } from "../reply-sender/md-button";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import {
  bridgeRouterFeature,
  formatBridgeRichReply,
  parseBridgeInvocation,
} from "./index";

describe("parseBridgeInvocation", () => {
  it("parses bare /bridge, subcommands, args, case-insensitivity, and @botUsername mentions", () => {
    expect(parseBridgeInvocation("/bridge")).toEqual({ subcommand: null, args: [] });
    expect(parseBridgeInvocation("  /BRIDGE  ")).toEqual({ subcommand: null, args: [] });
    expect(parseBridgeInvocation("/bridge PING")).toEqual({
      subcommand: "ping",
      args: [],
    });
    expect(parseBridgeInvocation("/bridge config set pollTimeoutSeconds 30")).toEqual({
      subcommand: "config",
      args: ["set", "pollTimeoutSeconds", "30"],
    });
    expect(parseBridgeInvocation("/bridge@MyBot", "mybot")).toEqual({
      subcommand: null,
      args: [],
    });
    expect(parseBridgeInvocation("/BRIDGE@MyBot status", "mybot")).toEqual({
      subcommand: "status",
      args: [],
    });
    expect(parseBridgeInvocation("/bridge\nhelp")).toEqual({
      subcommand: "help",
      args: [],
    });
  });

  it("rejects non-bridge commands, prefix collisions, mismatched bot mentions, and plain text", () => {
    expect(parseBridgeInvocation("")).toBeNull();
    expect(parseBridgeInvocation("   ")).toBeNull();
    expect(parseBridgeInvocation("hello world")).toBeNull();
    expect(parseBridgeInvocation("/start")).toBeNull();
    expect(parseBridgeInvocation("/help")).toBeNull();
    expect(parseBridgeInvocation("/cancel")).toBeNull();
    expect(parseBridgeInvocation("/bridgefoo")).toBeNull();
    expect(parseBridgeInvocation("/bridge@OtherBot ping", "MyBot")).toBeNull();
    expect(parseBridgeInvocation("/bridge@MyBotfoo ping", "MyBot")).toBeNull();
    expect(parseBridgeInvocation("/bridge@MyBot ping")).toBeNull();
    expect(parseBridgeInvocation("say /bridge ping")).toBeNull();
  });
});

describe("bridgeRouterFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("passes non-bridge commands and plain text to next() untouched", async () => {
    const harness = createFeatureTestHarness({ botUsername: "MyBot" });
    cleanup = harness.cleanup;
    const forwarded: string[] = [];

    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeHelpFeature,
      {
        name: "downstream",
        order: 900,
        registerMiddleware(bot) {
          bot.use((ctx) => {
            if (ctx.message?.text) forwarded.push(ctx.message.text);
          });
        },
      },
    ]);

    for (const text of ["/start", "/help", "/cancel", "/bridgefoo", "normal text"]) {
      await harness.bot.handleUpdate(createTextUpdate(text));
    }

    expect(forwarded).toEqual([
      "/start",
      "/help",
      "/cancel",
      "/bridgefoo",
      "normal text",
    ]);
    expect(harness.sent).toHaveLength(0);
  });

  it("handles /bridge, /bridge@bot, unknown subcommands, and live locale updates without calling next()", async () => {
    const harness = createFeatureTestHarness({ botUsername: "MyBot" });
    cleanup = harness.cleanup;
    let downstreamCalls = 0;

    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeHelpFeature,
      {
        name: "downstream",
        order: 900,
        registerMiddleware(bot) {
          bot.use(() => {
            downstreamCalls += 1;
          });
        },
      },
    ]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge"));
    await harness.bot.handleUpdate(createTextUpdate("/bridge@MYBOT help"));
    await harness.bot.handleUpdate(createTextUpdate("/bridge nope"));

    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge nope"));

    expect(downstreamCalls).toBe(0);
    expect(harness.sent).toHaveLength(4);
    expect(harness.sent[0]?.text).toContain(translateMessage("en", "cmd.help.header"));
    expect(harness.sent[1]?.text).toBe(harness.sent[0]?.text);
    expect(harness.sent[2]?.text).toBe(
      translateMessage("en", "cmd.unknown", { subcommand: "nope" }),
    );
    expect(harness.sent[3]?.text).toBe(
      translateMessage("fa", "cmd.unknown", { subcommand: "nope" }),
    );
  });

  it("delivers replies via sendRichMessage with RTL flag on /bridge lang fa, smart .md button, and sent-archive", async () => {
    const harness = createFeatureTestHarness({ botUsername: "MyBot" });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeHelpFeature,
      bridgeLangFeature,
    ]);
    saveConfigOverride(harness.paths, "mdButtonMinChars", 20);

    await harness.bot.handleUpdate(createTextUpdate("/bridge help"));
    expect(harness.sentRichMessages).toHaveLength(1);
    expect(harness.sentRichMessages[0]?.rich_message.is_rtl).toBeUndefined();
    expect(harness.sentRichMessages[0]?.reply_markup).toEqual({
      inline_keyboard: [
        [
          {
            text: translateMessage("en", "mdButtonLabel"),
            callback_data: MD_CALLBACK_DATA,
          },
        ],
      ],
    });
    expect(readSentArchiveText(harness.paths.sentArchiveDir, 1)).toBe(
      harness.sent[0]?.text ?? null,
    );

    // /bridge lang fa immediately applies is_rtl: true on the confirmation reply
    await harness.bot.handleUpdate(createTextUpdate("/bridge lang fa"));
    expect(harness.sentRichMessages).toHaveLength(2);
    expect(harness.sentRichMessages[1]?.rich_message.is_rtl).toBe(true);
    expect(harness.sent[1]?.text).toBe(
      translateMessage("fa", "cmd.lang.updated", { locale: "fa" }),
    );
    expect(readSentArchiveText(harness.paths.sentArchiveDir, 2)).toBe(
      harness.sent[1]?.text ?? null,
    );
  });

  it("throws when deliverOutboundMessage fails so processUpdateBatch does not silently drop replies", async () => {
    const harness = createFeatureTestHarness({
      onSendRichMessage: () => {
        throw new GrammyError(
          "Call to 'sendRichMessage' failed! (403: Forbidden)",
          { ok: false, error_code: 403, description: "Forbidden: bot was blocked" },
          "sendRichMessage",
          {},
        );
      },
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeHelpFeature,
    ]);

    let caughtError: unknown;
    try {
      await harness.bot.handleUpdate(createTextUpdate("/bridge help"));
    } catch (error) {
      caughtError = error;
    }
    expect(caughtError).toBeInstanceOf(Error);
  });

  it("applies formatBridgeRichReply only when richMessagesEnabled is true and leaves plain replies untouched when false", async () => {
    const harness = createFeatureTestHarness({ botUsername: "MyBot" });
    cleanup = harness.cleanup;
    const commands = installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeHelpFeature,
      bridgeLangFeature,
    ]);

    const rawHelp = [
      translateMessage("en", "cmd.help.header"),
      ...commands.map((cmd) =>
        translateMessage("en", "cmd.help.line", {
          usage: translateMessage("en", cmd.usageKey),
          description: translateMessage("en", cmd.descriptionKey),
        }),
      ),
    ].join("\n");

    await harness.bot.handleUpdate(createTextUpdate("/bridge help"));
    expect(harness.sentRichMessages).toHaveLength(1);
    expect(harness.sentRichMessages[0]?.rich_message.markdown).toBe(
      formatBridgeRichReply(rawHelp),
    );

    saveConfigOverride(harness.paths, "richMessagesEnabled", false);
    await harness.bot.handleUpdate(createTextUpdate("/bridge help"));
    expect(harness.sentRichMessages).toHaveLength(1);
    expect(harness.sent[1]?.text).toBe(rawHelp);
  });
});
