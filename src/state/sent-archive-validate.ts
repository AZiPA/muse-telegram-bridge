import type { SentArchiveDeliveryMode, SentArchiveRecord } from "./types";

const VALID_SENT_ARCHIVE_MODES: ReadonlySet<string> = new Set([
  "rich",
  "plain",
  "chunked",
  "document",
]);

export function isSentArchiveDeliveryMode(
  value: unknown,
): value is SentArchiveDeliveryMode {
  return typeof value === "string" && VALID_SENT_ARCHIVE_MODES.has(value);
}

export function isPositiveMessageId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function validateMaxEntries(maxEntries: number): number {
  if (!isPositiveMessageId(maxEntries)) {
    throw new RangeError(`Invalid archive maxEntries: ${String(maxEntries)}`);
  }
  return maxEntries;
}

export function validateSentArchiveRecord(record: SentArchiveRecord): SentArchiveRecord {
  if (!isPositiveMessageId(record.message_id)) {
    throw new RangeError(`Invalid archive message_id: ${String(record.message_id)}`);
  }
  if (!isNonNegativeSafeInt(record.created_at)) {
    throw new RangeError(`Invalid archive created_at: ${String(record.created_at)}`);
  }
  if ("alias_of" in record && "text" in record) {
    throw new RangeError("Invalid archive record: both text and alias_of present");
  }
  if ("alias_of" in record) {
    if (!isPositiveMessageId(record.alias_of) || record.alias_of === record.message_id) {
      throw new RangeError(`Invalid archive alias_of: ${String(record.alias_of)}`);
    }
    return {
      message_id: record.message_id,
      alias_of: record.alias_of,
      created_at: record.created_at,
    };
  }
  if (typeof record.text !== "string") {
    throw new RangeError("Invalid archive text: expected string");
  }
  if (record.update_id !== undefined && !isNonNegativeSafeInt(record.update_id)) {
    throw new RangeError(`Invalid archive update_id: ${String(record.update_id)}`);
  }
  if (record.mode !== undefined && !isSentArchiveDeliveryMode(record.mode)) {
    throw new RangeError(`Invalid archive mode: ${String(record.mode)}`);
  }
  if (record.is_rtl !== undefined && typeof record.is_rtl !== "boolean") {
    throw new RangeError(`Invalid archive is_rtl: ${String(record.is_rtl)}`);
  }
  return {
    message_id: record.message_id,
    text: record.text,
    created_at: record.created_at,
    ...(record.update_id !== undefined ? { update_id: record.update_id } : {}),
    ...(record.mode !== undefined ? { mode: record.mode } : {}),
    ...(record.is_rtl !== undefined ? { is_rtl: record.is_rtl } : {}),
  };
}
