import type {
  MediaAttachment,
  MediaKind,
  MessageMediaIndexEntry,
  SentMediaFileEntry,
  SentMediaManifest,
} from "./media-types";

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isPositiveMediaId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isNonNegativeMediaInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

export function isMediaKind(value: unknown): value is MediaKind {
  return (
    value === "photo" ||
    value === "document" ||
    value === "voice" ||
    value === "audio" ||
    value === "video" ||
    value === "video_note" ||
    value === "animation" ||
    value === "sticker"
  );
}

export function parseMediaAttachment(raw: unknown): MediaAttachment | null {
  if (!isPlainObject(raw)) return null;
  const kind = raw["kind"];
  const filePath = raw["path"];
  const fileName = raw["file_name"];
  const mimeType = raw["mime_type"];
  const fileSize = raw["file_size"];
  if (
    !isMediaKind(kind) ||
    typeof filePath !== "string" ||
    filePath.length === 0 ||
    typeof fileName !== "string" ||
    fileName.length === 0 ||
    !isNullableString(mimeType) ||
    !isNonNegativeMediaInt(fileSize)
  ) {
    return null;
  }
  const width = raw["width"];
  if (width !== undefined && !isNonNegativeMediaInt(width)) return null;
  const height = raw["height"];
  if (height !== undefined && !isNonNegativeMediaInt(height)) return null;
  const duration = raw["duration"];
  if (duration !== undefined && !isNonNegativeMediaInt(duration)) return null;
  const isAnimated = raw["is_animated"];
  if (isAnimated !== undefined && typeof isAnimated !== "boolean") return null;

  return {
    kind,
    path: filePath,
    file_name: fileName,
    mime_type: mimeType,
    file_size: fileSize,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(isAnimated !== undefined ? { is_animated: isAnimated } : {}),
  };
}

export function parseMediaAttachmentList(
  raw: unknown,
): readonly MediaAttachment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const parsed: MediaAttachment[] = [];
  for (const item of raw) {
    const attachment = parseMediaAttachment(item);
    if (attachment !== null) {
      parsed.push(attachment);
    }
  }
  return parsed.length > 0 ? parsed : undefined;
}

export function parseMessageMediaIndexEntry(
  raw: unknown,
): MessageMediaIndexEntry | null {
  if (!isPlainObject(raw)) return null;
  const messageId = raw["message_id"];
  const updateId = raw["update_id"];
  const createdAt = raw["created_at"];
  if (
    !isPositiveMediaId(messageId) ||
    !isPositiveMediaId(updateId) ||
    !isNonNegativeMediaInt(createdAt)
  ) {
    return null;
  }
  const media = parseMediaAttachmentList(raw["media"]);
  if (media === undefined) return null;
  return {
    message_id: messageId,
    update_id: updateId,
    media,
    created_at: createdAt,
  };
}

export function parseSentMediaFileEntry(raw: unknown): SentMediaFileEntry | null {
  if (!isPlainObject(raw)) return null;
  const kind = raw["kind"];
  const fileName = raw["file_name"];
  const filePath = raw["path"];
  const mimeType = raw["mime_type"];
  const fileSize = raw["file_size"];
  if (
    !isMediaKind(kind) ||
    typeof fileName !== "string" ||
    fileName.length === 0 ||
    typeof filePath !== "string" ||
    filePath.length === 0 ||
    !isNullableString(mimeType) ||
    !isNonNegativeMediaInt(fileSize)
  ) {
    return null;
  }
  return {
    kind,
    file_name: fileName,
    path: filePath,
    mime_type: mimeType,
    file_size: fileSize,
  };
}

export function parseSentMediaManifest(raw: unknown): SentMediaManifest | null {
  if (!isPlainObject(raw)) return null;
  const messageId = raw["message_id"];
  const createdAt = raw["created_at"];
  const rawFiles = raw["files"];
  const updateId = raw["update_id"];
  if (
    !isPositiveMediaId(messageId) ||
    !isNonNegativeMediaInt(createdAt) ||
    !Array.isArray(rawFiles) ||
    rawFiles.length === 0
  ) {
    return null;
  }
  if (updateId !== undefined && !isNonNegativeMediaInt(updateId)) {
    return null;
  }
  const files: SentMediaFileEntry[] = [];
  for (const item of rawFiles) {
    const entry = parseSentMediaFileEntry(item);
    if (entry === null) return null;
    files.push(entry);
  }
  return {
    message_id: messageId,
    files,
    created_at: createdAt,
    ...(updateId !== undefined ? { update_id: updateId } : {}),
  };
}
