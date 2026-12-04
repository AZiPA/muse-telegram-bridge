import type { InboundMediaDescriptor } from "./extract-media";

export interface ResolvedMediaMetadata {
  readonly fileName: string;
  readonly defaultExt: string;
  readonly mimeType: string | null;
}

const SAFE_EXTENSION_PATTERN = /^\.[A-Za-z0-9]{1,15}$/;

const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = Object.freeze({
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".tgs": "application/x-tgsticker",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".csv": "text/csv",
  ".zip": "application/zip",
});

function extractExtensionFromSegment(segment: string): string | null {
  const lastDot = segment.lastIndexOf(".");
  if (lastDot <= 0 || lastDot >= segment.length - 1) {
    return null;
  }
  const candidate = segment.slice(lastDot);
  return SAFE_EXTENSION_PATTERN.test(candidate) ? candidate.toLowerCase() : null;
}

function extractExtensionFromTelegramPath(filePath: string): string | null {
  const normalized = filePath.trim().replaceAll("\\", "/").replace(/\/+$/, "");
  if (normalized.length === 0) {
    return null;
  }
  const segments = normalized.split("/");
  const lastSegment = segments[segments.length - 1] ?? "";
  return extractExtensionFromSegment(lastSegment);
}

function sanitizeDisplayFileName(rawName: string | null): string | null {
  if (rawName === null) {
    return null;
  }
  const normalized = rawName.trim().replaceAll("\\", "/").replace(/\/+$/, "");
  if (normalized.length === 0) {
    return null;
  }
  const segments = normalized.split("/");
  const lastSegment = segments[segments.length - 1] ?? "";
  const cleaned = lastSegment
    .replace(/[\r\n\t\0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  if (cleaned.length === 0 || /^\.+$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function extractStemFromDefaultName(defaultFileName: string): string {
  const lastDot = defaultFileName.lastIndexOf(".");
  return lastDot > 0 ? defaultFileName.slice(0, lastDot) : defaultFileName;
}

function inferMimeTypeFromExtension(ext: string | null): string | null {
  if (ext === null) {
    return null;
  }
  return EXTENSION_MIME_MAP[ext.toLowerCase()] ?? null;
}

export function resolveMediaFileMetadata(
  descriptor: InboundMediaDescriptor,
  telegramFilePath: string,
): ResolvedMediaMetadata {
  const pathExt = extractExtensionFromTelegramPath(telegramFilePath);
  const effectiveExt = pathExt ?? descriptor.defaultExt;
  const displayName = sanitizeDisplayFileName(descriptor.fileName);

  const fileName =
    displayName !== null
      ? displayName
      : pathExt !== null
        ? `${extractStemFromDefaultName(descriptor.defaultFileName)}${pathExt}`
        : descriptor.defaultFileName;

  const displayExt = extractExtensionFromSegment(fileName);
  const mimeType =
    descriptor.mimeType ??
    inferMimeTypeFromExtension(displayExt ?? effectiveExt);

  return {
    fileName,
    defaultExt: effectiveExt,
    mimeType,
  };
}
