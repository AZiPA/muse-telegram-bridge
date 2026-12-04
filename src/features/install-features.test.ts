import { afterEach, describe, expect, it } from "bun:test";
import { resolveRuntimeConfig } from "../config/load-runtime";
import type { BridgeFeature } from "../core/feature-contract";
import { translateMessage } from "../i18n/translate";
import { readInboxRecord } from "../state/inbox";
import { writeSentMediaArchive } from "../state/media-outbound";
import { readQueueSnapshot } from "../state/queue-snapshot";
import { installFeatures } from "./install-features";
import { BRIDGE_FEATURES } from "./registry";
import { FILE_CALLBACK_DATA, MD_CALLBACK_DATA } from "./reply-sender/md-button";
import {
  createCallbackQueryUpdate,
  createFeatureTestHarness,
  createPhotoUpdate,
  createTextUpdate,
} from "./test-harness";

describe("installFeatures end-to-end pipeline", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("enforces allowlist -> router -> commands -> text-inbox with zero leakage", async () => {
    const harness = createFeatureTestHarness({
      mode: "daemon",
      allowedUserId: 7001,
      allowedChatId: 7001,
      botUsername: "muse_bridge_bot",
    });
    cleanup = harness.cleanup;

    const commands = installFeatures(harness.bot, harness.deps);
    expect(commands.map((cmd) => cmd.name)).toEqual([
      "help",
      "ping",
      "status",
      "fallback",
      "lang",
      "daemon",
      "config",
      "logs",
      "queue",
      "md",
      "file",
      "media",
    ]);

    // Unauthorized updates are silently dropped before router or inbox.
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge ping", { updateId: 7001, userId: 9999, chatId: 7001 }),
    );
    await harness.bot.handleUpdate(
      createTextUpdate("intruder text", { updateId: 7002, userId: 7001, chatId: 9999 }),
    );
    expect(harness.sent).toHaveLength(0);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);

    // Authorized /bridge commands never leak into state/inbox/.
    await harness.bot.handleUpdate(createTextUpdate("/bridge", { updateId: 7003 }));
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge@MUSE_BRIDGE_BOT ping", { updateId: 7004 }),
    );
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge lang fa", { updateId: 7005 }),
    );
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge status", { updateId: 7006 }),
    );
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge config set pollTimeoutSeconds 35", { updateId: 7007 }),
    );

    expect(harness.sent).toHaveLength(5);
    expect(harness.sent[0]?.text).toContain(translateMessage("en", "cmd.help.header"));
    expect(harness.sent[1]?.text).toContain("daemon");
    expect(harness.sent[2]?.text).toBe(
      translateMessage("fa", "cmd.lang.updated", { locale: "fa" }),
    );
    expect(harness.sent[3]?.text).toContain("fa");
    expect(harness.sent[4]?.text).toBe(
      translateMessage("fa", "cmd.config.setSuccess", {
        key: "pollTimeoutSeconds",
        value: "35",
      }),
    );
    expect(
      resolveRuntimeConfig(harness.paths.configOverridesFile).pollTimeoutSeconds,
    ).toBe(35);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);

    // Non-bridge commands and regular text pass straight into state/inbox/ without replies.
    await harness.bot.handleUpdate(createTextUpdate("/start", { updateId: 7008 }));
    await harness.bot.handleUpdate(createTextUpdate("/cancel", { updateId: 7009 }));
    await harness.bot.handleUpdate(createTextUpdate("/bridgefoo", { updateId: 7010 }));
    await harness.bot.handleUpdate(
      createTextUpdate("Please review my notes", { updateId: 7011 }),
    );

    expect(harness.sent).toHaveLength(5);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(4);
    expect(readInboxRecord(harness.paths.inboxDir, 7008)?.text).toBe("/start");
    expect(readInboxRecord(harness.paths.inboxDir, 7009)?.text).toBe("/cancel");
    expect(readInboxRecord(harness.paths.inboxDir, 7010)?.text).toBe("/bridgefoo");
    expect(readInboxRecord(harness.paths.inboxDir, 7011)?.text).toBe(
      "Please review my notes",
    );
  });

  it("delivers /bridge ping via sendRichMessage, handles bridge:md callback without inbox writes, and safely ignores unknown authorized callbacks", async () => {
    const harness = createFeatureTestHarness({
      mode: "daemon",
      allowedUserId: 7001,
      allowedChatId: 7001,
      botUsername: "muse_bridge_bot",
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps);

    // 1. /bridge ping uses sendRichMessage and archives the reply under message_id 1
    await harness.bot.handleUpdate(
      createTextUpdate("/bridge ping", { updateId: 8001 }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual(["sendRichMessage"]);
    expect(harness.sentRichMessages).toHaveLength(1);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);

    // 2. Authorized "bridge:md" callback exports archived reply in exact order without touching inbox
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(MD_CALLBACK_DATA, {
        updateId: 8002,
        callbackQueryId: "cb-ping-md",
        messageId: 1,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendDocument",
    ]);
    expect(harness.sentDocuments).toHaveLength(1);
    expect(harness.sentDocuments[0]?.filename).toBe("muse-1.md");
    expect(harness.sentDocuments[0]?.content).toBe(harness.sent[0]?.text);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);

    // 3. Unauthorized "bridge:md" callback is silently dropped with zero API calls and zero inbox writes
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(MD_CALLBACK_DATA, {
        updateId: 8003,
        callbackQueryId: "cb-intruder",
        userId: 9999,
        messageId: 1,
      }),
    );
    expect(harness.apiCalls).toHaveLength(0);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);

    // 4. Unknown authorized callback_query flows through allowlist -> bridge-router -> bridge-md -> text-inbox cleanly
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate("other", {
        updateId: 8004,
        callbackQueryId: "cb-other",
        messageId: 1,
      }),
    );
    expect(harness.apiCalls).toHaveLength(0);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);
  });

  it("integrates bridge-media and media-inbox end-to-end with reply_to.media and callback_query passthrough", async () => {
    const harness = createFeatureTestHarness({
      mode: "daemon",
      allowedUserId: 7001,
      allowedChatId: 7001,
      botUsername: "muse_bridge_bot",
      mockFiles: {
        "photo-hd": { file_path: "photos/hd.jpg", file_size: 16 },
      },
      downloadFileBytes: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]),
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps);

    // 1. Authorized photo passes through allowlist -> router -> bridge-md -> media-inbox
    await harness.bot.handleUpdate(
      createPhotoUpdate({
        updateId: 8501,
        messageId: 401,
        caption: "Look at this",
      }),
    );
    const photoRecord = readInboxRecord(harness.paths.inboxDir, 8501);
    expect(photoRecord?.text).toBe("Look at this");
    expect(photoRecord?.media).toHaveLength(1);
    expect(photoRecord?.media?.[0]?.kind).toBe("photo");

    // 2. Unauthorized photo is dropped before media-inbox (zero downloads, zero replies)
    await harness.bot.handleUpdate(
      createPhotoUpdate({
        updateId: 8502,
        messageId: 402,
        userId: 9999,
      }),
    );
    expect(harness.downloadCalls).toHaveLength(1);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(1);

    // 3. Text reply to the earlier photo message attaches reply_to.media end-to-end
    await harness.bot.handleUpdate(
      createTextUpdate("Can you enhance it?", {
        updateId: 8503,
        messageId: 403,
        replyToMessage: {
          message_id: 401,
          date: 1_750_000_000,
          chat: { id: 7001, type: "private", first_name: "Owner" },
          from: { id: 7001, is_bot: false, first_name: "Owner", username: "owner" },
          caption: "Look at this",
        },
      }),
    );
    const replyRecord = readInboxRecord(harness.paths.inboxDir, 8503);
    expect(replyRecord?.reply_to?.media).toEqual(photoRecord?.media);

    // 4. /bridge media status reports 1 inbound entry, then /bridge media clean clears it
    await harness.bot.handleUpdate(createTextUpdate("/bridge media", { updateId: 8504 }));
    expect(harness.sent[0]?.text).toContain("1 entries, 1 files");

    await harness.bot.handleUpdate(createTextUpdate("/bridge media clean", { updateId: 8505 }));
    expect(harness.sent[1]?.text).toContain(
      translateMessage("en", "cmd.media.cleaned", {
        removedEntries: 1,
        freedSize: "6 B",
      }),
    );

    // 5. Authorized "bridge:file" callback exports archived original media without inbox writes
    writeSentMediaArchive(harness.paths.sentMediaDir, 901, [
      {
        kind: "photo",
        fileName: "chart.png",
        mimeType: "image/png",
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      },
    ]);
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 8506,
        callbackQueryId: "cb-file-901",
        messageId: 901,
      }),
    );
    expect(harness.apiCalls.map((c) => c.method)).toEqual([
      "answerCallbackQuery",
      "sendDocument",
    ]);
    expect(harness.sentDocuments[0]?.filename).toBe("01-chart.png");
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(2);

    // 6. Unauthorized "bridge:file" callback is silently dropped by allowlist
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate(FILE_CALLBACK_DATA, {
        updateId: 8507,
        callbackQueryId: "cb-file-intruder",
        userId: 9999,
        messageId: 901,
      }),
    );
    expect(harness.apiCalls).toHaveLength(0);

    // 7. Unknown callback_query still flows cleanly past bridge-md, bridge-file, and media-inbox without side effects
    harness.apiCalls.length = 0;
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate("noop:cb", { updateId: 8508, messageId: 1 }),
    );
    expect(harness.apiCalls).toHaveLength(0);
  });

  it("sorts features deterministically by order and rejects duplicate features or subcommands", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    const executionOrder: string[] = [];

    const reversed: BridgeFeature[] = [
      {
        name: "late",
        order: 50,
        registerMiddleware(bot) {
          bot.use(async (_ctx, next) => {
            executionOrder.push("late");
            await next();
          });
        },
      },
      {
        name: "early",
        order: 10,
        registerMiddleware(bot) {
          bot.use(async (_ctx, next) => {
            executionOrder.push("early");
            await next();
          });
        },
      },
    ];

    installFeatures(harness.bot, harness.deps, reversed);
    await harness.bot.handleUpdate(createTextUpdate("check order"));
    expect(executionOrder).toEqual(["early", "late"]);

    expect(() =>
      installFeatures(harness.bot, harness.deps, [BRIDGE_FEATURES[0]!, BRIDGE_FEATURES[0]!]),
    ).toThrow("Duplicate bridge feature");

    expect(() =>
      installFeatures(harness.bot, harness.deps, [
        {
          name: "f1",
          order: 1,
          commands: [
            {
              name: "dup",
              usageKey: "cmd.ping.usage",
              descriptionKey: "cmd.ping.desc",
              handle: () => {},
            },
          ],
        },
        {
          name: "f2",
          order: 2,
          commands: [
            {
              name: "DUP",
              usageKey: "cmd.ping.usage",
              descriptionKey: "cmd.ping.desc",
              handle: () => {},
            },
          ],
        },
      ]),
    ).toThrow("Duplicate bridge subcommand");
  });
});
