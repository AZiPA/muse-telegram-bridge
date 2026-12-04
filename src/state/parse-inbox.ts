import {
  isNullableString,
  isPlainObject,
  parseMediaAttachmentList,
} from "./media-validate";
import type { InboxRecord, ReplyToContext } from "./types";

function isSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return isSafeInt(value) && value >= 0;
}

function isPositiveInt(value: unknown): value is number {
  return isSafeInt(value) && value > 0;
}

function parseReplyToContext(raw: unknown): ReplyToContext | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const messageId = raw["message_id"];
  const fromIsBot = raw["from_is_bot"];
  const username = raw["username"];
  const text = raw["text"];
  const quote = raw["quote"];
  const truncated = raw["truncated"];
  if (
    !isPositiveInt(messageId) ||
    typeof fromIsBot !== "boolean" ||
    !isNullableString(username) ||
    !isNullableString(text) ||
    !isNullableString(quote) ||
    typeof truncated !== "boolean"
  ) {
    return undefined;
  }
  const media = parseMediaAttachmentList(raw["media"]);
  return {
    message_id: messageId,
    from_is_bot: fromIsBot,
    username,
    text,
    quote,
    truncated,
    ...(media !== undefined ? { media } : {}),
  };
}

export function parseInboxRecord(raw: unknown): InboxRecord | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const id = raw["id"];
  const telegramUpdateId = raw["telegram_update_id"];
  const chatId = raw["chat_id"];
  const userId = raw["user_id"];
  const username = raw["username"];
  const text = raw["text"];
  const ts = raw["ts"];
  if (
    !isNonNegativeInt(id) ||
    !isNonNegativeInt(telegramUpdateId) ||
    !isSafeInt(chatId) ||
    !isSafeInt(userId) ||
    !isNullableString(username) ||
    typeof text !== "string" ||
    typeof ts !== "string" ||
    ts.length === 0
  ) {
    return null;
  }
  const rawMessageId = raw["message_id"];
  const messageId = isPositiveInt(rawMessageId) ? rawMessageId : undefined;
  const replyTo = parseReplyToContext(raw["reply_to"]);
  const media = parseMediaAttachmentList(raw["media"]);
  const rawMediaGroupId = raw["media_group_id"];
  const mediaGroupId =
    typeof rawMediaGroupId === "string" && rawMediaGroupId.length > 0
      ? rawMediaGroupId
      : undefined;
  return {
    id,
    telegram_update_id: telegramUpdateId,
    chat_id: chatId,
    user_id: userId,
    username,
    text,
    ts,
    ...(messageId !== undefined ? { message_id: messageId } : {}),
    ...(replyTo !== undefined ? { reply_to: replyTo } : {}),
    ...(media !== undefined ? { media } : {}),
    ...(mediaGroupId !== undefined ? { media_group_id: mediaGroupId } : {}),
  };
}
