import {
  isNonNegativeSafeInt,
  isPositiveMessageId,
  isSentArchiveDeliveryMode,
} from "./sent-archive-validate";
import type { SentArchiveRecord } from "./types";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseSentArchiveRecord(raw: unknown): SentArchiveRecord | null {
  if (!isPlainObject(raw)) return null;
  const messageId = raw["message_id"];
  const createdAt = raw["created_at"];
  if (!isPositiveMessageId(messageId) || !isNonNegativeSafeInt(createdAt)) {
    return null;
  }
  const text = raw["text"];
  const aliasOf = raw["alias_of"];
  if (text !== undefined && aliasOf !== undefined) {
    return null;
  }
  if (typeof text === "string") {
    const updateId = raw["update_id"];
    if (updateId !== undefined && !isNonNegativeSafeInt(updateId)) {
      return null;
    }
    const mode = raw["mode"];
    const isRtl = raw["is_rtl"];
    return {
      message_id: messageId,
      text,
      created_at: createdAt,
      ...(updateId !== undefined ? { update_id: updateId } : {}),
      ...(isSentArchiveDeliveryMode(mode) ? { mode } : {}),
      ...(typeof isRtl === "boolean" ? { is_rtl: isRtl } : {}),
    };
  }
  if (isPositiveMessageId(aliasOf) && aliasOf !== messageId) {
    return {
      message_id: messageId,
      alias_of: aliasOf,
      created_at: createdAt,
    };
  }
  return null;
}
