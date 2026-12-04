import fs from "node:fs";
import type { MediaAttachment } from "./media-types";
import { isPlainObject, parseMediaAttachmentList } from "./media-validate";
import { readJsonObject } from "./queue-files";
import type { NumericJsonFile } from "./queue-files";

const MAX_PREVIEW_CHARS = 40;
const DOC_TAG_OVERHEAD_CHARS = 7; // "[doc: " (6) + "]" (1)

export interface QueueClaimEntry {
  readonly updateId: number;
  readonly attempts: number | null;
  readonly expiresAt: number | null;
  readonly remainingSeconds: number | null;
  readonly expired: boolean;
}

export interface QueueMessageEntry {
  readonly updateId: number;
  readonly ageSeconds: number;
  readonly claimed: boolean;
  readonly preview: string;
}

function truncatePreviewText(clean: string, maxChars: number): string {
  if (clean.length <= maxChars) return clean;
  let end = Math.max(0, maxChars - 3);
  if (end > 0) {
    const last = clean.charCodeAt(end - 1);
    const next = clean.charCodeAt(end);
    if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      end -= 1;
    }
  }
  return `${clean.slice(0, end)}...`;
}

function formatPreview(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  return truncatePreviewText(clean, MAX_PREVIEW_CHARS);
}

function formatMediaTag(media: readonly MediaAttachment[]): string {
  if (media.length > 1) {
    return `[${media.length} media]`;
  }
  const first = media[0];
  if (first === undefined) {
    return "";
  }
  if (first.kind === "document") {
    const cleanName = first.file_name.replace(/\s+/g, " ").trim();
    if (cleanName.length === 0) {
      return "[doc]";
    }
    const maxNameChars = MAX_PREVIEW_CHARS - DOC_TAG_OVERHEAD_CHARS;
    return `[doc: ${truncatePreviewText(cleanName, maxNameChars)}]`;
  }
  return `[${first.kind}]`;
}

export function formatQueueMessagePreview(
  rawText: string,
  media?: readonly MediaAttachment[],
): string {
  const cleanText = rawText.replace(/\s+/g, " ").trim();
  if (media === undefined || media.length === 0) {
    return formatPreview(cleanText);
  }
  const tag = formatMediaTag(media);
  const combined = cleanText.length > 0 ? `${tag} ${cleanText}` : tag;
  return truncatePreviewText(combined, MAX_PREVIEW_CHARS);
}

function parseExpiresAtSeconds(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw > 1e12 ? Math.floor(raw / 1_000) : Math.floor(raw);
  }
  if (typeof raw === "string") {
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) return Math.floor(ms / 1_000);
  }
  return null;
}

function resolveCreatedMs(
  obj: Record<string, unknown> | null,
  filePath: string,
  nowMs: number,
): number {
  const parsedTs = typeof obj?.ts === "string" ? Date.parse(obj.ts) : Number.NaN;
  if (!Number.isNaN(parsedTs)) return parsedTs;
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return nowMs;
  }
}

export function readQueueClaimEntry(
  file: NumericJsonFile,
  nowSeconds: number,
): QueueClaimEntry {
  const obj = readJsonObject(file.filePath);
  const attempts =
    typeof obj?.attempts === "number" &&
    Number.isInteger(obj.attempts) &&
    obj.attempts >= 0
      ? obj.attempts
      : null;
  const expiresAt = parseExpiresAtSeconds(obj?.expires_at);
  const expired = expiresAt !== null && expiresAt <= nowSeconds;
  const remainingSeconds =
    expiresAt !== null ? Math.max(0, expiresAt - nowSeconds) : null;
  return {
    updateId: file.updateId,
    attempts,
    expiresAt,
    remainingSeconds,
    expired,
  };
}

export function readQueueMessageEntry(
  file: NumericJsonFile,
  claimed: boolean,
  nowMs: number,
): QueueMessageEntry {
  const obj = readJsonObject(file.filePath);
  const nested = isPlainObject(obj?.record) ? obj.record : null;
  const rawText =
    typeof obj?.text === "string"
      ? obj.text
      : typeof nested?.text === "string"
        ? nested.text
        : "";
  const media =
    parseMediaAttachmentList(obj?.media) ??
    parseMediaAttachmentList(nested?.media);
  const ageSeconds = Math.max(
    0,
    Math.floor((nowMs - resolveCreatedMs(obj, file.filePath, nowMs)) / 1_000),
  );
  return {
    updateId: file.updateId,
    ageSeconds,
    claimed,
    preview: formatQueueMessagePreview(rawText, media),
  };
}
