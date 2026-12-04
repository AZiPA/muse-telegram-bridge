import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { saveConfigOverride } from "../../config/save-runtime";
import { translateMessage } from "../../i18n/translate";
import { findLatestSentArchiveId } from "../../state/sent-archive-files";
import { writeSentArchiveBatch } from "../../state/write-sent-archive-batch";
import { bridgeRouterFeature } from "../bridge-router";
import { installFeatures } from "../install-features";
import { MD_CALLBACK_DATA } from "../reply-sender/md-button";
import {
  createCallbackQueryUpdate,
  createFeatureTestHarness,
  createTextUpdate,
} from "../test-harness";
import { bridgeMdFeature, sanitizeMarkdownFilename } from "./index";

describe("sanitizeMarkdownFilename", () => {
  it("keeps allowed characters, appends or normalizes .md, and falls back when undefined or empty", () => {
    expect(sanitizeMarkdownFilename(undefined, 42)).toBe("muse-42.md");
    expect(sanitizeMarkdownFilename("", 42)).toBe("muse-42.md");
    expect(sanitizeMarkdownFilename("   ", 42)).toBe("muse-42.md");
    expect(sanitizeMarkdownFilename("report", 42)).toBe("report.md");
    expect(sanitizeMarkdownFilename("report.md", 42)).toBe("report.md");
    expect(sanitizeMarkdownFilename("REPORT.MD", 42)).toBe("REPORT.md");
    expect(sanitizeMarkdownFilename("my_file-1.2", 42)).toBe("my_file-1.2.md");
    expect(sanitizeMarkdownFilename("my_file-1.2.md", 42)).toBe("my_file-1.2.md");
  });

  it("strips disallowed chars, neutralizes path traversal and leading dots, truncates to 64 chars, and falls back on symbols-only", () => {
    expect(sanitizeMarkdownFilename("../../etc/passwd", 77)).toBe("etcpasswd.md");
    expect(sanitizeMarkdownFilename("..\\..\\windows\\system32", 77)).toBe(
      "windowssystem32.md",
    );
    expect(sanitizeMarkdownFilename("a/../../b/c", 77)).toBe("a.bc.md");
    expect(sanitizeMarkdownFilename("...hidden-note", 77)).toBe("hidden-note.md");
    expect(sanitizeMarkdownFilename(".hidden.md", 77)).toBe("hidden.md");
    expect(sanitizeMarkdownFilename("hello world! (v2)", 77)).toBe("helloworldv2.md");

    expect(sanitizeMarkdownFilename("!@#$%^&*()", 88)).toBe("muse-88.md");
    expect(sanitizeMarkdownFilename("...", 88)).toBe("muse-88.md");
    expect(sanitizeMarkdownFilename(".md", 88)).toBe("muse-88.md");
    expect(sanitizeMarkdownFilename("..md", 88)).toBe("muse-88.md");

    const longInput = `${"a".repeat(80)}.md`;
    const truncated = sanitizeMarkdownFilename(longInput, 99);
    expect(truncated.length).toBe(64);
    expect(truncated.endsWith(".md")).toBe(true);
    expect(truncated).toBe(`${"a".repeat(61)}.md`);

    const trailingDotAtLimit = `${"b".repeat(60)}.c`;
    const cleanTruncated = sanitizeMarkdownFilename(trailingDotAtLimit, 99);
    expect(cleanTruncated.length).toBeLessThanOrEqual(64);
    expect(cleanTruncated).toBe(`${"b".repeat(60)}.md`);
  });
});

describe("bridgeMdFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("handles /bridge md on reply: archive hit, pre-Phase-6 text/caption fallback, and not-found notice", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeMdFeature]);
    saveConfigOverride(harness.paths, "mdButtonMinChars", 0);

    const chat = { id: 7001, type: "private" as const, first_name: "Owner" };
    const botUser = {
      id: 123456,
      is_bot: true,
      first_name: "Muse",
      username: "muse_bridge_bot",
    };

    writeSentArchiveBatch(
      harness.paths.sentArchiveDir,
      [501],
      "# Archived Markdown\n\n```ts\nconst x = 1;\n```",
      200,
    );

    // 1. Archive hit prefers raw archived markdown over reply_to_message.text
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge md", {
        updateId: 1001,
        replyToMessage: {
          message_id: 501,
          date: 1_750_000_000,
          chat,
          from: botUser,
          text: "Rendered plain preview",
        },
      }),
    );
    expect(harness.sentDocuments).toHaveLength(1);
    expect(harness.sentDocuments[0]?.filename).toBe("muse-501.md");
    expect(harness.sentDocuments[0]?.content).toBe(
      "# Archived Markdown\n\n```ts\nconst x = 1;\n```",
    );
    expect(harness.sentDocuments[0]?.caption).toBe(
      translateMessage("en", "cmd.md.caption", { filename: "muse-501.md" }),
    );

    // 2. Fallback to reply_to_message.text for pre-Phase-6 message not in archive
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge md legacy-note", {
        updateId: 1002,
        replyToMessage: {
          message_id: 400,
          date: 1_750_000_000,
          chat,
          from: botUser,
          text: "Pre-Phase-6 bot reply text",
        },
      }),
    );
    expect(harness.sentDocuments).toHaveLength(2);
    expect(harness.sentDocuments[1]?.filename).toBe("legacy-note.md");
    expect(harness.sentDocuments[1]?.content).toBe("Pre-Phase-6 bot reply text");

    // 3. Fallback to reply_to_message.caption when text is absent
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge md photo-cap.md", {
        updateId: 1003,
        replyToMessage: {
          message_id: 401,
          date: 1_750_000_000,
          chat,
          from: botUser,
          caption: "Caption markdown content",
        },
      }),
    );
    expect(harness.sentDocuments).toHaveLength(3);
    expect(harness.sentDocuments[2]?.filename).toBe("photo-cap.md");
    expect(harness.sentDocuments[2]?.content).toBe("Caption markdown content");

    // 4. Reply to media with no archive/text/caption replies with not-found and NO md button
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge md", {
        updateId: 1004,
        replyToMessage: {
          message_id: 402,
          date: 1_750_000_000,
          chat,
          from: botUser,
        },
      }),
    );
    expect(harness.sentDocuments).toHaveLength(3);
    expect(harness.sent).toHaveLength(1);
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "cmd.md.notFound"));
    expect(harness.sent[0]?.reply_markup).toBeUndefined();
    // Archive stays anchored on 501 (not-found reply and exported docs are never archived)
    expect(findLatestSentArchiveId(harness.paths.sentArchiveDir)).toBe(501);
  });

  it("handles /bridge md without reply (latest archive vs empty archive) and rejects too many args", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeMdFeature]);

    // Empty archive -> not-found notice in EN
    await harness.bot.handleUpdate(createTextUpdate("/bridge md", { updateId: 2001 }));
    expect(harness.sentDocuments).toHaveLength(0);
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "cmd.md.notFound"));
    expect(findLatestSentArchiveId(harness.paths.sentArchiveDir)).toBeNull();

    // Still empty archive in FA -> localized not-found
    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge md", { updateId: 2002 }));
    expect(harness.sent[1]?.text).toBe(translateMessage("fa", "cmd.md.notFound"));
    expect(harness.sentRichMessages[1]?.rich_message.is_rtl).toBe(true);

    // Too many args -> localized invalid usage
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge md one two", { updateId: 2003 }),
    );
    expect(harness.sent[2]?.text).toBe(
      translateMessage("fa", "cmd.md.invalidUsage", {
        usage: translateMessage("fa", "cmd.md.usage"),
      }),
    );

    // Populate archive -> /bridge md exports latest entry
    saveConfigOverride(harness.paths, "locale", "en");
    writeSentArchiveBatch(harness.paths.sentArchiveDir, [601], "Older reply", 200);
    writeSentArchiveBatch(harness.paths.sentArchiveDir, [605], "## Latest reply", 200);

    await harness.bot.handleUpdate(createTextUpdate("/bridge md", { updateId: 2004 }));
    expect(harness.sentDocuments).toHaveLength(1);
    expect(harness.sentDocuments[0]?.filename).toBe("muse-605.md");
    expect(harness.sentDocuments[0]?.content).toBe("## Latest reply");

    // Custom filename works and does not pollute sent-archive
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge md custom-name", { updateId: 2005 }),
    );
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge md custom.md", { updateId: 2006 }),
    );
    expect(harness.sentDocuments[1]?.filename).toBe("custom-name.md");
    expect(harness.sentDocuments[2]?.filename).toBe("custom.md");
    expect(findLatestSentArchiveId(harness.paths.sentArchiveDir)).toBe(605);
  });

  it("handles bridge:md callback with exact [answerCallbackQuery, sendDocument] order, fallbacks, inaccessible alert, and no next()", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    let downstreamCalls = 0;

    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeMdFeature,
      {
        name: "downstream-probe",
        order: 900,
        registerMiddleware(bot) {
          bot.use(() => {
            downstreamCalls += 1;
          });
        },
      },
    ]);

    writeSentArchiveBatch(
      harness.paths.sentArchiveDir,
      [701],
      "# Full Archived Report\n\nDetails here.",
      200,
    );

    // 1. Archive hit: exact order ["answerCallbackQuery", "sendDocument"], no next(), not archived
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(MD_CALLBACK_DATA, {
        updateId: 3001,
        callbackQueryId: "cb-701",
        messageId: 701,
        messageText: "Short rendered text",
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendDocument",
    ]);
    expect(harness.answeredCallbacks[0]).toEqual({ callback_query_id: "cb-701" });
    expect(harness.sentDocuments[0]?.filename).toBe("muse-701.md");
    expect(harness.sentDocuments[0]?.content).toBe(
      "# Full Archived Report\n\nDetails here.",
    );
    expect(harness.sentDocuments[0]?.caption).toBe(
      translateMessage("en", "cmd.md.caption", { filename: "muse-701.md" }),
    );
    expect(findLatestSentArchiveId(harness.paths.sentArchiveDir)).toBe(701);
    expect(downstreamCalls).toBe(0);

    // 2. Accessible message (date !== 0) without archive falls back to msg.text
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(MD_CALLBACK_DATA, {
        updateId: 3002,
        callbackQueryId: "cb-702",
        messageId: 702,
        messageText: "Fallback accessible message text",
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendDocument",
    ]);
    expect(harness.sentDocuments[1]?.filename).toBe("muse-702.md");
    expect(harness.sentDocuments[1]?.content).toBe("Fallback accessible message text");
    expect(downstreamCalls).toBe(0);

    // 3. InaccessibleMessage (date: 0) without archive -> show_alert: true, NO sendDocument
    harness.apiCalls.length = 0;
    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(MD_CALLBACK_DATA, {
        updateId: 3003,
        callbackQueryId: "cb-703",
        messageId: 703,
        inaccessible: true,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual(["answerCallbackQuery"]);
    expect(harness.answeredCallbacks[2]).toEqual({
      callback_query_id: "cb-703",
      text: translateMessage("fa", "cmd.md.notFound"),
      show_alert: true,
    });
    expect(harness.sentDocuments).toHaveLength(2);
    expect(downstreamCalls).toBe(0);

    // 4. InaccessibleMessage (date: 0) WITH archive -> still exports from archive in FA
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(MD_CALLBACK_DATA, {
        updateId: 3004,
        callbackQueryId: "cb-704",
        messageId: 701,
        inaccessible: true,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendDocument",
    ]);
    expect(harness.sentDocuments[2]?.filename).toBe("muse-701.md");
    expect(harness.sentDocuments[2]?.caption).toBe(
      translateMessage("fa", "cmd.md.caption", { filename: "muse-701.md" }),
    );
    expect(downstreamCalls).toBe(0);

    // 5. Missing message -> show_alert: true, NO sendDocument, no next()
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(MD_CALLBACK_DATA, {
        updateId: 3005,
        callbackQueryId: "cb-705",
        omitMessage: true,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual(["answerCallbackQuery"]);
    expect(harness.answeredCallbacks[4]?.show_alert).toBe(true);
    expect(harness.sentDocuments).toHaveLength(3);
    expect(downstreamCalls).toBe(0);

    // 6. Unrelated callback_query passes through to next()
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate("unrelated:action", {
        updateId: 3006,
        callbackQueryId: "cb-706",
      }),
    );
    expect(harness.apiCalls).toHaveLength(0);
    expect(downstreamCalls).toBe(1);
  });

  it("still exports document and redacts stderr when best-effort answerCallbackQuery throws", async () => {
    const stderrChunks: string[] = [];
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });

    try {
      const harness = createFeatureTestHarness({
        onAnswerCallbackQuery: () => {
          throw new Error(
            "Query too old for https://api.telegram.org/bot123456:OFFLINE_TEST_TOKEN/answerCallbackQuery",
          );
        },
      });
      cleanup = harness.cleanup;
      installFeatures(harness.bot, harness.deps, [bridgeMdFeature]);
      writeSentArchiveBatch(harness.paths.sentArchiveDir, [801], "Still exported!", 200);

      await harness.bot.handleUpdate(
        createCallbackQueryUpdate(MD_CALLBACK_DATA, {
          updateId: 4001,
          callbackQueryId: "cb-stale",
          messageId: 801,
        }),
      );

      expect(harness.apiCalls.map((c) => c.method)).toEqual([
        "answerCallbackQuery",
        "sendDocument",
      ]);
      expect(harness.sentDocuments).toHaveLength(1);
      expect(harness.sentDocuments[0]?.content).toBe("Still exported!");
      const stderrText = stderrChunks.join("");
      expect(stderrText).toContain("Failed to answer callback query");
      expect(stderrText).not.toContain(harness.env.botToken);
      expect(stderrText).not.toContain("api.telegram.org/bot");
    } finally {
      stderrSpy.mockRestore();
    }
  });
});
