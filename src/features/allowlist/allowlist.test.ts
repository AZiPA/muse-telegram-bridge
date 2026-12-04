import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import type { Update } from "grammy/types";
import { installFeatures } from "../install-features";
import {
  createCallbackQueryUpdate,
  createFeatureTestHarness,
  createTextUpdate,
} from "../test-harness";
import { allowlistFeature } from "./index";

describe("allowlistFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("allows updates matching both allowedUserId and allowedChatId", async () => {
    const harness = createFeatureTestHarness({ allowedUserId: 7001, allowedChatId: 7001 });
    cleanup = harness.cleanup;
    let reachedNext = false;

    installFeatures(harness.bot, harness.deps, [
      allowlistFeature,
      {
        name: "probe",
        order: 999,
        registerMiddleware(bot) {
          bot.use(() => {
            reachedNext = true;
          });
        },
      },
    ]);

    await harness.bot.handleUpdate(
      createTextUpdate("hello", { userId: 7001, chatId: 7001 }),
    );
    expect(reachedNext).toBe(true);
    expect(harness.sent).toHaveLength(0);
  });

  it("silently drops wrong user, wrong chat, missing from, and missing chat with zero replies", async () => {
    const harness = createFeatureTestHarness({ allowedUserId: 7001, allowedChatId: 7001 });
    cleanup = harness.cleanup;
    let reachedNextCount = 0;

    installFeatures(harness.bot, harness.deps, [
      allowlistFeature,
      {
        name: "probe",
        order: 999,
        registerMiddleware(bot) {
          bot.use(() => {
            reachedNextCount += 1;
          });
        },
      },
    ]);

    const channelPostUpdate: Update = {
      update_id: 2001,
      channel_post: {
        message_id: 2,
        date: 1_750_000_000,
        chat: { id: 7001, type: "channel", title: "Channel" },
        text: "broadcast",
      },
    };
    const inlineUpdate: Update = {
      update_id: 2002,
      inline_query: {
        id: "inline-1",
        from: { id: 7001, is_bot: false, first_name: "Owner" },
        query: "hello",
        offset: "",
      },
    };

    await harness.bot.handleUpdate(
      createTextUpdate("wrong user", { updateId: 2003, userId: 9999, chatId: 7001 }),
    );
    await harness.bot.handleUpdate(
      createTextUpdate("wrong chat", { updateId: 2004, userId: 7001, chatId: -100999 }),
    );
    await harness.bot.handleUpdate(channelPostUpdate);
    await harness.bot.handleUpdate(inlineUpdate);

    expect(reachedNextCount).toBe(0);
    expect(harness.sent).toHaveLength(0);
    expect(fs.existsSync(harness.paths.inboxDir)).toBe(false);
  });

  it("allows authorized callback_query (including inaccessible messages) and silently drops unauthorized or message-less callbacks", async () => {
    const harness = createFeatureTestHarness({
      allowedUserId: 7001,
      allowedChatId: 7001,
    });
    cleanup = harness.cleanup;
    const passedIds: string[] = [];

    installFeatures(harness.bot, harness.deps, [
      allowlistFeature,
      {
        name: "probe",
        order: 999,
        registerMiddleware(bot) {
          bot.use((ctx) => {
            if (ctx.callbackQuery?.id) {
              passedIds.push(ctx.callbackQuery.id);
            }
          });
        },
      },
    ]);

    // Authorized accessible callback_query passes
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate("bridge:md", {
        updateId: 3001,
        callbackQueryId: "cb-ok",
        userId: 7001,
        chatId: 7001,
      }),
    );
    // Authorized inaccessible message callback_query passes (chat.id still matches)
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate("bridge:md", {
        updateId: 3002,
        callbackQueryId: "cb-inaccessible-ok",
        userId: 7001,
        chatId: 7001,
        inaccessible: true,
      }),
    );

    // Unauthorized user, unauthorized chat, and missing message callbacks are silently dropped
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate("bridge:md", {
        updateId: 3003,
        callbackQueryId: "cb-wrong-user",
        userId: 9999,
        chatId: 7001,
      }),
    );
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate("bridge:md", {
        updateId: 3004,
        callbackQueryId: "cb-wrong-chat",
        userId: 7001,
        chatId: -100999,
      }),
    );
    await harness.bot.handleUpdate(
      createCallbackQueryUpdate("bridge:md", {
        updateId: 3005,
        callbackQueryId: "cb-no-msg",
        userId: 7001,
        omitMessage: true,
      }),
    );

    expect(passedIds).toEqual(["cb-ok", "cb-inaccessible-ok"]);
    expect(harness.apiCalls).toHaveLength(0);
    expect(harness.answeredCallbacks).toHaveLength(0);
    expect(harness.sent).toHaveLength(0);
    expect(fs.existsSync(harness.paths.inboxDir)).toBe(false);
  });
});
