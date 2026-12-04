import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { saveConfigOverride } from "../../config/save-runtime";
import { translateMessage } from "../../i18n/translate";
import {
  findLatestSentMediaId,
  writeSentMediaArchive,
} from "../../state/media-outbound";
import type { SentMediaFileInput } from "../../state/media-types";
import { findLatestSentArchiveId } from "../../state/sent-archive-files";
import { allowlistFeature } from "../allowlist";
import { bridgeRouterFeature } from "../bridge-router";
import { installFeatures } from "../install-features";
import { FILE_CALLBACK_DATA } from "../reply-sender/md-button";
import {
  createCallbackQueryUpdate,
  createFeatureTestHarness,
  createTextUpdate,
} from "../test-harness";
import { bridgeFileFeature } from "./index";

function makeSampleMediaFiles(count: number): SentMediaFileInput[] {
  const files: SentMediaFileInput[] = [];
  for (let i = 1; i <= count; i += 1) {
    files.push({
      kind: "photo",
      fileName: `photo-${i}.png`,
      mimeType: "image/png",
      bytes: new TextEncoder().encode(`binary-payload-${i}`),
    });
  }
  return files;
}

describe("bridgeFileFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("exports 1, 3, 11, and 22 archived files via bridge:file callback with exact call ordering and chunking", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    let downstreamCalls = 0;

    installFeatures(harness.bot, harness.deps, [
      allowlistFeature,
      bridgeRouterFeature,
      bridgeFileFeature,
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

    // 1 file -> ["answerCallbackQuery", "sendDocument"]
    writeSentMediaArchive(harness.paths.sentMediaDir, 101, makeSampleMediaFiles(1));
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 3001,
        callbackQueryId: "cb-1",
        messageId: 101,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendDocument",
    ]);
    expect(harness.answeredCallbacks[0]).toEqual({ callback_query_id: "cb-1" });
    expect(harness.sentDocuments).toHaveLength(1);
    expect(harness.sentDocuments[0]?.filename).toBe("01-photo-1.png");
    expect(harness.sentDocuments[0]?.content).toBe("binary-payload-1");
    expect(harness.sentDocuments[0]?.caption).toBe(
      translateMessage("en", "cmd.file.exportCaptionSingle", {
        filename: "01-photo-1.png",
      }),
    );
    expect(harness.sentDocuments[0]?.reply_markup).toBeUndefined();
    expect(downstreamCalls).toBe(0);

    // 3 files -> ["answerCallbackQuery", "sendMediaGroup"] (caption ONLY on last item)
    harness.apiCalls.length = 0;
    harness.sentMediaGroups.length = 0;
    writeSentMediaArchive(harness.paths.sentMediaDir, 103, makeSampleMediaFiles(3));
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 3002,
        callbackQueryId: "cb-3",
        messageId: 103,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendMediaGroup",
    ]);
    expect(harness.sentMediaGroups).toHaveLength(1);
    const group3 = harness.sentMediaGroups[0]!;
    expect(group3.items).toHaveLength(3);
    expect(group3.items.map((item) => item.type)).toEqual([
      "document",
      "document",
      "document",
    ]);
    expect(group3.items.map((item) => item.filename)).toEqual([
      "01-photo-1.png",
      "02-photo-2.png",
      "03-photo-3.png",
    ]);
    expect(group3.items[0]?.caption).toBeUndefined();
    expect(group3.items[1]?.caption).toBeUndefined();
    expect(group3.items[2]?.caption).toBe(
      translateMessage("en", "cmd.file.exportCaptionAlbum", {
        count: 3,
        part: 1,
        total: 1,
      }),
    );
    expect(downstreamCalls).toBe(0);

    // 11 files -> ["answerCallbackQuery", "sendMediaGroup", "sendDocument"] (10 + 1)
    harness.apiCalls.length = 0;
    harness.sentMediaGroups.length = 0;
    harness.sentDocuments.length = 0;
    writeSentMediaArchive(harness.paths.sentMediaDir, 111, makeSampleMediaFiles(11));
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 3003,
        callbackQueryId: "cb-11",
        messageId: 111,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendMediaGroup",
      "sendDocument",
    ]);
    expect(harness.sentMediaGroups).toHaveLength(1);
    expect(harness.sentMediaGroups[0]?.items).toHaveLength(10);
    expect(harness.sentMediaGroups[0]?.items[9]?.caption).toBe(
      translateMessage("en", "cmd.file.exportCaptionAlbum", {
        count: 10,
        part: 1,
        total: 2,
      }),
    );
    expect(harness.sentDocuments).toHaveLength(1);
    expect(harness.sentDocuments[0]?.filename).toBe("11-photo-11.png");
    expect(harness.sentDocuments[0]?.caption).toBe(
      translateMessage("en", "cmd.file.exportCaptionSingle", {
        filename: "11-photo-11.png",
      }),
    );
    expect(downstreamCalls).toBe(0);

    // 22 files -> ["answerCallbackQuery", "sendMediaGroup", "sendMediaGroup", "sendMediaGroup"] (10 + 10 + 2)
    harness.apiCalls.length = 0;
    harness.sentMediaGroups.length = 0;
    harness.sentDocuments.length = 0;
    writeSentMediaArchive(harness.paths.sentMediaDir, 122, makeSampleMediaFiles(22));
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 3004,
        callbackQueryId: "cb-22",
        messageId: 122,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendMediaGroup",
      "sendMediaGroup",
      "sendMediaGroup",
    ]);
    expect(harness.sentMediaGroups.map((g) => g.items.length)).toEqual([10, 10, 2]);
    expect(harness.sentMediaGroups[0]?.items[9]?.caption).toBe(
      translateMessage("en", "cmd.file.exportCaptionAlbum", {
        count: 10,
        part: 1,
        total: 3,
      }),
    );
    expect(harness.sentMediaGroups[1]?.items[9]?.caption).toBe(
      translateMessage("en", "cmd.file.exportCaptionAlbum", {
        count: 10,
        part: 2,
        total: 3,
      }),
    );
    expect(harness.sentMediaGroups[2]?.items[1]?.caption).toBe(
      translateMessage("en", "cmd.file.exportCaptionAlbum", {
        count: 2,
        part: 3,
        total: 3,
      }),
    );
    expect(harness.sentDocuments).toHaveLength(0);
    // Exported documents NEVER pollute state/sent-media/ or state/sent-archive/
    expect(findLatestSentMediaId(harness.paths.sentMediaDir)).toBe(122);
    expect(findLatestSentArchiveId(harness.paths.sentArchiveDir)).toBeNull();
    expect(downstreamCalls).toBe(0);
  });

  it("alerts on missing/pruned archive, handles inaccessible messages, passes through unrelated callbacks, and drops unauthorized callbacks", async () => {
    const harness = createFeatureTestHarness({
      allowedUserId: 7001,
      allowedChatId: 7001,
    });
    cleanup = harness.cleanup;
    let downstreamCalls = 0;

    installFeatures(harness.bot, harness.deps, [
      bridgeFileFeature,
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

    // Missing archive in FA locale -> show_alert: true, zero uploads, no next()
    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 4001,
        callbackQueryId: "cb-miss",
        messageId: 999,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual(["answerCallbackQuery"]);
    expect(harness.answeredCallbacks[0]).toEqual({
      callback_query_id: "cb-miss",
      text: translateMessage("fa", "cmd.file.notFound"),
      show_alert: true,
    });
    expect(harness.sentDocuments).toHaveLength(0);
    expect(harness.sentMediaGroups).toHaveLength(0);
    expect(downstreamCalls).toBe(0);

    // Missing message -> show_alert: true, zero uploads, no next()
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 4002,
        callbackQueryId: "cb-nomsg",
        omitMessage: true,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual(["answerCallbackQuery"]);
    expect(harness.answeredCallbacks[1]?.show_alert).toBe(true);
    expect(downstreamCalls).toBe(0);

    // Inaccessible message (date: 0) WITH archive still exports cleanly in FA
    writeSentMediaArchive(harness.paths.sentMediaDir, 505, makeSampleMediaFiles(1));
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 4003,
        callbackQueryId: "cb-inacc-hit",
        messageId: 505,
        inaccessible: true,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendDocument",
    ]);
    expect(harness.sentDocuments[0]?.caption).toBe(
      translateMessage("fa", "cmd.file.exportCaptionSingle", {
        filename: "01-photo-1.png",
      }),
    );
    expect(downstreamCalls).toBe(0);

    // Unrelated callback passes through to downstream middleware
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate("unrelated:btn", {
        updateId: 4005,
        callbackQueryId: "cb-other",
        messageId: 505,
      }),
    );
    expect(harness.apiCalls).toHaveLength(0);
    expect(downstreamCalls).toBe(1);
  });

  it("silently drops unauthorized bridge:file callbacks via allowlist with zero API calls", async () => {
    const harness = createFeatureTestHarness({
      allowedUserId: 7001,
      allowedChatId: 7001,
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      allowlistFeature,
      bridgeFileFeature,
    ]);
    writeSentMediaArchive(harness.paths.sentMediaDir, 505, makeSampleMediaFiles(1));

    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 4010,
        callbackQueryId: "cb-unauth",
        userId: 9999,
        messageId: 505,
      }),
    );
    expect(harness.apiCalls).toHaveLength(0);
    expect(harness.answeredCallbacks).toHaveLength(0);
    expect(harness.sentDocuments).toHaveLength(0);
    expect(harness.sentMediaGroups).toHaveLength(0);
  });

  it("still uploads files and logs redacted stderr when best-effort answerCallbackQuery throws", async () => {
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
      installFeatures(harness.bot, harness.deps, [bridgeFileFeature]);
      writeSentMediaArchive(harness.paths.sentMediaDir, 701, makeSampleMediaFiles(2));

      await harness.bot.handleUpdate(
        createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
          updateId: 5001,
          callbackQueryId: "cb-stale",
          messageId: 701,
        }),
      );

      expect(harness.apiCalls.map((c) => c.method)).toEqual([
        "answerCallbackQuery",
        "sendMediaGroup",
      ]);
      expect(harness.sentMediaGroups).toHaveLength(1);
      expect(harness.sentMediaGroups[0]?.items).toHaveLength(2);
      const stderrText = stderrChunks.join("");
      expect(stderrText).toContain("Failed to answer callback query");
      expect(stderrText).not.toContain(harness.env.botToken);
      expect(stderrText).not.toContain("api.telegram.org/bot");
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it("handles /bridge file with reply (hit + miss), without reply (latest hit + empty miss), and extra-arg usage error", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeFileFeature,
    ]);
    saveConfigOverride(harness.paths, "mdButtonMinChars", 0);

    const chat = { id: 7001, type: "private" as const, first_name: "Owner" };
    const botUser = {
      id: 123456,
      is_bot: true,
      first_name: "Muse",
      username: "muse_bridge_bot",
    };

    // 1. Empty store without reply -> notFound in EN, NO md button, not archived
    await harness.bot.handleUpdate(createTextUpdate("/bridge file", { updateId: 6001 }));
    expect(harness.sentDocuments).toHaveLength(0);
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "cmd.file.notFound"));
    expect(harness.sent[0]?.reply_markup).toBeUndefined();
    expect(findLatestSentArchiveId(harness.paths.sentArchiveDir)).toBeNull();

    // 2. Extra args -> localized invalidUsage in FA
    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge file extra", { updateId: 6002 }),
    );
    expect(harness.sent[1]?.text).toBe(
      translateMessage("fa", "cmd.file.invalidUsage", {
        usage: translateMessage("fa", "cmd.file.usage"),
      }),
    );
    expect(harness.sent[1]?.reply_markup).toBeUndefined();

    // 3. Seed two archives (801 = 1 file, 805 = 3 files)
    saveConfigOverride(harness.paths, "locale", "en");
    writeSentMediaArchive(harness.paths.sentMediaDir, 801, makeSampleMediaFiles(1));
    writeSentMediaArchive(harness.paths.sentMediaDir, 805, makeSampleMediaFiles(3));

    // Without reply -> exports latest (805 -> 3-item album)
    await harness.bot.handleUpdate(createTextUpdate("/bridge file", { updateId: 6003 }));
    expect(harness.sentMediaGroups).toHaveLength(1);
    expect(harness.sentMediaGroups[0]?.items).toHaveLength(3);

    // Reply to 801 -> exports specific archive (1-item sendDocument)
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge file", {
        updateId: 6004,
        replyToMessage: {
          message_id: 801,
          date: 1_750_000_000,
          chat,
          from: botUser,
          caption: "Original photo",
        },
      }),
    );
    expect(harness.sentDocuments).toHaveLength(1);
    expect(harness.sentDocuments[0]?.filename).toBe("01-photo-1.png");

    // Reply to non-archived message 802 -> notFound notice
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge file", {
        updateId: 6005,
        replyToMessage: {
          message_id: 802,
          date: 1_750_000_000,
          chat,
          from: botUser,
          text: "No media here",
        },
      }),
    );
    expect(harness.sent[2]?.text).toBe(translateMessage("en", "cmd.file.notFound"));
    expect(harness.sent[2]?.reply_markup).toBeUndefined();
    expect(findLatestSentMediaId(harness.paths.sentMediaDir)).toBe(805);
    expect(findLatestSentArchiveId(harness.paths.sentArchiveDir)).toBeNull();
  });
});
