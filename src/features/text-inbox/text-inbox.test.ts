import { afterEach, describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import type { Update } from "grammy/types";
import { saveConfigOverride } from "../../config/save-runtime";
import { writeFileAtomic } from "../../core/fs-atomic";
import { readInboxRecord, resolveInboxFilePath } from "../../state/inbox";
import {
  writeInboundMediaFile,
  writeMessageMediaIndex,
} from "../../state/media-inbound";
import type { MediaAttachment } from "../../state/media-types";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { textInboxFeature } from "./index";

describe("textInboxFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("writes core 7 fields plus message_id for plain text and Muse commands and triggers typing action", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [textInboxFeature]);

    await harness.bot.handleUpdate(
      createTextUpdate("Hello Muse!", {
        updateId: 3001,
        messageId: 501,
        userId: 7001,
        chatId: 7001,
        username: "muse_owner",
      }),
    );
    await harness.bot.handleUpdate(
      createTextUpdate("/start", {
        updateId: 3002,
        messageId: 502,
        userId: 7001,
        chatId: 7001,
        username: null,
      }),
    );
    await harness.bot.handleUpdate(
      createTextUpdate("/cancel", {
        updateId: 3003,
        messageId: 503,
        userId: 7001,
        chatId: 7001,
        username: null,
      }),
    );

    const rawFirst = JSON.parse(
      fs.readFileSync(resolveInboxFilePath(harness.paths.inboxDir, 3001), "utf8"),
    ) as Record<string, unknown>;
    expect(Object.keys(rawFirst).sort()).toEqual([
      "chat_id",
      "id",
      "message_id",
      "telegram_update_id",
      "text",
      "ts",
      "user_id",
      "username",
    ]);
    expect(rawFirst.id).toBe(3001);
    expect(rawFirst.telegram_update_id).toBe(3001);
    expect(rawFirst.message_id).toBe(501);
    expect(rawFirst.chat_id).toBe(7001);
    expect(rawFirst.user_id).toBe(7001);
    expect(rawFirst.username).toBe("muse_owner");
    expect(rawFirst.text).toBe("Hello Muse!");
    expect(typeof rawFirst.ts).toBe("string");

    const startRecord = readInboxRecord(harness.paths.inboxDir, 3002);
    expect(startRecord?.text).toBe("/start");
    expect(startRecord?.username).toBeNull();
    expect(startRecord?.message_id).toBe(502);

    const cancelRecord = readInboxRecord(harness.paths.inboxDir, 3003);
    expect(cancelRecord?.text).toBe("/cancel");
    expect(cancelRecord?.username).toBeNull();
    expect(harness.sent).toHaveLength(0);
    expect(harness.chatActions).toEqual([
      { chat_id: 7001, action: "typing" },
      { chat_id: 7001, action: "typing" },
      { chat_id: 7001, action: "typing" },
    ]);
  });

  it("extracts reply_to metadata from text, caption, quote, bot sender, and truncates safely without splitting surrogates", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [textInboxFeature]);
    saveConfigOverride(harness.paths, "replyToMaxChars", 100);

    const chat = { id: 7001, type: "private" as const, first_name: "Owner" };
    // Reply to bot text message with quote and emoji boundary at char 99..100
    const longBotText = `${"a".repeat(99)}😀tail`;
    await harness.bot.handleUpdate(
      createTextUpdate("Explain this part", {
        updateId: 3101,
        messageId: 601,
        replyToMessage: {
          message_id: 400,
          date: 1_750_000_000,
          chat,
          from: { id: 123456, is_bot: true, first_name: "Muse", username: "muse_bridge_bot" },
          text: longBotText,
        },
        quoteText: "a".repeat(10),
      }),
    );

    const first = readInboxRecord(harness.paths.inboxDir, 3101);
    expect(first?.message_id).toBe(601);
    expect(first?.reply_to).toEqual({
      message_id: 400,
      from_is_bot: true,
      username: "muse_bridge_bot",
      text: "a".repeat(99),
      quote: "a".repeat(10),
      truncated: true,
    });

    // Reply to media message with caption and no username
    await harness.bot.handleUpdate(
      createTextUpdate("Nice photo", {
        updateId: 3102,
        messageId: 602,
        replyToMessage: {
          message_id: 401,
          date: 1_750_000_000,
          chat,
          from: { id: 7001, is_bot: false, first_name: "Owner" },
          caption: "Photo caption text",
        },
      }),
    );

    const second = readInboxRecord(harness.paths.inboxDir, 3102);
    expect(second?.reply_to).toEqual({
      message_id: 401,
      from_is_bot: false,
      username: null,
      text: "Photo caption text",
      quote: null,
      truncated: false,
    });

    // Reply to media message with neither text nor caption
    await harness.bot.handleUpdate(
      createTextUpdate("What is this?", {
        updateId: 3103,
        messageId: 603,
        replyToMessage: {
          message_id: 402,
          date: 1_750_000_000,
          chat,
          from: { id: 7001, is_bot: false, first_name: "Owner", username: "owner" },
        },
      }),
    );
    expect(readInboxRecord(harness.paths.inboxDir, 3103)?.reply_to).toEqual({
      message_id: 402,
      from_is_bot: false,
      username: "owner",
      text: null,
      quote: null,
      truncated: false,
    });
  });

  it("skips typing when typingEnabled is false and never fails enqueue when sendChatAction throws", async () => {
    const stderrChunks: string[] = [];
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });

    try {
      const harness = createFeatureTestHarness({
        onSendChatAction: () => {
          throw new Error("Failed POST https://api.telegram.org/bot123456:OFFLINE_TEST_TOKEN/sendChatAction");
        },
      });
      cleanup = harness.cleanup;
      installFeatures(harness.bot, harness.deps, [textInboxFeature]);

      // Even when sendChatAction throws, enqueue succeeds and error is redacted
      await harness.bot.handleUpdate(
        createTextUpdate("must still enqueue", { updateId: 3201, messageId: 701 }),
      );
      expect(readInboxRecord(harness.paths.inboxDir, 3201)?.text).toBe("must still enqueue");
      expect(harness.chatActions).toHaveLength(1);
      const stderrText = stderrChunks.join("");
      expect(stderrText).toContain("Failed to send typing action");
      expect(stderrText).not.toContain(harness.env.botToken);
      expect(stderrText).not.toContain("api.telegram.org/bot");

      // When typingEnabled is false, sendChatAction is not called at all
      saveConfigOverride(harness.paths, "typingEnabled", false);
      await harness.bot.handleUpdate(
        createTextUpdate("no typing expected", { updateId: 3202, messageId: 702 }),
      );
      expect(readInboxRecord(harness.paths.inboxDir, 3202)?.text).toBe("no typing expected");
      expect(harness.chatActions).toHaveLength(1);
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it("deduplicates existing update_id without overwriting", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [textInboxFeature]);

    await harness.bot.handleUpdate(
      createTextUpdate("first version", { updateId: 4001 }),
    );
    await harness.bot.handleUpdate(
      createTextUpdate("duplicate attempt", { updateId: 4001 }),
    );

    const record = readInboxRecord(harness.paths.inboxDir, 4001);
    expect(record?.text).toBe("first version");
    expect(harness.chatActions).toHaveLength(1);
  });

  it("silently skips non-text updates (photo, sticker, voice, edited_message, callback_query, empty text)", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [textInboxFeature]);

    const baseChat = { id: 7001, type: "private" as const, first_name: "Owner" };
    const baseUser = { id: 7001, is_bot: false, first_name: "Owner" };

    const nonTextUpdates: Update[] = [
      {
        update_id: 5001,
        message: {
          message_id: 10,
          date: 1_750_000_000,
          chat: baseChat,
          from: baseUser,
          photo: [{ file_id: "p1", file_unique_id: "u1", width: 10, height: 10 }],
        },
      },
      {
        update_id: 5002,
        message: {
          message_id: 11,
          date: 1_750_000_000,
          chat: baseChat,
          from: baseUser,
          sticker: {
            file_id: "s1",
            file_unique_id: "su1",
            type: "regular",
            width: 512,
            height: 512,
            is_animated: false,
            is_video: false,
          },
        },
      },
      {
        update_id: 5003,
        message: {
          message_id: 12,
          date: 1_750_000_000,
          chat: baseChat,
          from: baseUser,
          voice: { file_id: "v1", file_unique_id: "vu1", duration: 3 },
        },
      },
      {
        update_id: 5004,
        edited_message: {
          message_id: 13,
          date: 1_750_000_000,
          edit_date: 1_750_000_010,
          chat: baseChat,
          from: baseUser,
          text: "edited text should be ignored",
        },
      },
      {
        update_id: 5005,
        callback_query: {
          id: "cb-1",
          from: baseUser,
          chat_instance: "inst-1",
          data: "btn",
        },
      },
      createTextUpdate("", { updateId: 5006 }),
      createTextUpdate("   ", { updateId: 5007 }),
    ];

    for (const update of nonTextUpdates) {
      await harness.bot.handleUpdate(update);
    }

    expect(fs.existsSync(harness.paths.inboxDir)).toBe(false);
    expect(harness.sent).toHaveLength(0);
    expect(harness.chatActions).toHaveLength(0);
  });

  it("propagates disk I/O errors from writeInboxRecord instead of swallowing them", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [textInboxFeature]);

    writeFileAtomic(harness.paths.inboxDir, "not-a-directory\n");

    let caughtError: unknown;
    try {
      await harness.bot.handleUpdate(
        createTextUpdate("must fail", { updateId: 6001 }),
      );
    } catch (error) {
      caughtError = error;
    }
    expect(caughtError).toBeInstanceOf(Error);
  });

  it("populates reply_to.media when replied-to media files exist on disk and omits it after deletion/pruning", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [textInboxFeature]);

    const photoPath = writeInboundMediaFile(
      harness.paths.mediaDir,
      9001,
      "01-photo.jpg",
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    );
    const attachment: MediaAttachment = {
      kind: "photo",
      path: photoPath,
      file_name: "photo.jpg",
      mime_type: "image/jpeg",
      file_size: 4,
      width: 1280,
      height: 720,
    };
    writeMessageMediaIndex(harness.paths.mediaDir, {
      message_id: 777,
      update_id: 9001,
      media: [attachment],
      created_at: 1_750_000_000,
    });

    const chat = { id: 7001, type: "private" as const, first_name: "Owner" };

    // 1. Reply to media message WITH caption -> reply_to.media populated alongside text
    await harness.bot.handleUpdate(
      createTextUpdate("Zoom into the top-left corner", {
        updateId: 9101,
        messageId: 801,
        replyToMessage: {
          message_id: 777,
          date: 1_750_000_000,
          chat,
          from: { id: 7001, is_bot: false, first_name: "Owner", username: "owner" },
          caption: "Original photo caption",
        },
      }),
    );
    const withMediaAndCaption = readInboxRecord(harness.paths.inboxDir, 9101);
    expect(withMediaAndCaption?.reply_to?.text).toBe("Original photo caption");
    expect(withMediaAndCaption?.reply_to?.media).toEqual([attachment]);

    // 2. Reply to media message WITHOUT caption -> reply_to.text is null, reply_to.media still populated
    await harness.bot.handleUpdate(
      createTextUpdate("What is in this image?", {
        updateId: 9102,
        messageId: 802,
        replyToMessage: {
          message_id: 777,
          date: 1_750_000_000,
          chat,
          from: { id: 7001, is_bot: false, first_name: "Owner", username: "owner" },
        },
      }),
    );
    const withMediaNoCaption = readInboxRecord(harness.paths.inboxDir, 9102);
    expect(withMediaNoCaption?.reply_to?.text).toBeNull();
    expect(withMediaNoCaption?.reply_to?.media).toEqual([attachment]);

    // 3. After media file is pruned/deleted from disk -> reply_to.media is omitted cleanly
    fs.unlinkSync(photoPath);
    await harness.bot.handleUpdate(
      createTextUpdate("Re-check that image", {
        updateId: 9103,
        messageId: 803,
        replyToMessage: {
          message_id: 777,
          date: 1_750_000_000,
          chat,
          from: { id: 7001, is_bot: false, first_name: "Owner", username: "owner" },
          caption: "Original photo caption",
        },
      }),
    );
    const afterDelete = readInboxRecord(harness.paths.inboxDir, 9103);
    expect(afterDelete?.reply_to?.text).toBe("Original photo caption");
    expect(afterDelete?.reply_to?.media).toBeUndefined();
  });
});
