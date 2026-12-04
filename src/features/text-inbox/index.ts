import type { Context } from "grammy";
import { resolveRuntimeConfig } from "../../config/load-runtime";
import type { BridgeFeature, FeatureDeps } from "../../core/feature-contract";
import { logError } from "../../core/logger";
import { nowIsoUtc } from "../../core/time";
import { hasInboxRecord, writeInboxRecord } from "../../state/inbox";
import type { InboxRecord } from "../../state/types";
import { extractReplyTo } from "./extract-reply-to";

async function handleTextInbox(ctx: Context, deps: FeatureDeps): Promise<void> {
  const message = ctx.message;
  const text = message?.text;
  const from = ctx.from;
  const chat = ctx.chat;
  const updateId = ctx.update.update_id;
  if (
    message === undefined ||
    typeof text !== "string" ||
    text.trim().length === 0 ||
    typeof from?.id !== "number" ||
    typeof chat?.id !== "number" ||
    !Number.isSafeInteger(updateId) ||
    updateId < 0
  ) {
    return;
  }
  if (hasInboxRecord(deps.paths.inboxDir, updateId)) {
    return;
  }
  const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
  const replyTo = extractReplyTo(
    message,
    config.replyToMaxChars,
    deps.paths.mediaDir,
  );
  const record: InboxRecord = {
    id: updateId,
    telegram_update_id: updateId,
    chat_id: chat.id,
    user_id: from.id,
    username: from.username ?? null,
    text,
    ts: nowIsoUtc(),
    message_id: message.message_id,
    ...(replyTo !== undefined ? { reply_to: replyTo } : {}),
  };
  writeInboxRecord(deps.paths.inboxDir, record);
  if (config.typingEnabled) {
    try {
      await ctx.api.sendChatAction(chat.id, "typing");
    } catch (error) {
      logError("text-inbox", "Failed to send typing action", error, deps.env.botToken);
    }
  }
}

export const textInboxFeature: BridgeFeature = {
  name: "text-inbox",
  order: 900,
  registerMiddleware(bot, deps) {
    bot.use(async (ctx) => {
      await handleTextInbox(ctx, deps);
    });
  },
};
