import fs from "node:fs";
import path from "node:path";

export const MAX_TELEGRAM_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_TELEGRAM_PHOTO_BYTES = 10 * 1024 * 1024;

export type OutboundMediaKind =
  | "photo"
  | "document"
  | "video"
  | "audio"
  | "voice";

export interface ValidatedOutboundFile {
  readonly realPath: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly fileSize: number;
  readonly mimeType: string | null;
  readonly inferredKind: OutboundMediaKind;
}

const ENV_BASENAME_PREFIX_PATTERN = /^\.env($|\.)/i;
const ENV_BASENAME_SUFFIX_PATTERN = /\.env$/i;

const PHOTO_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v"]);
const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".flac", ".wav"]);
const VOICE_EXTENSIONS = new Set([".ogg", ".oga", ".opus"]);

const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/opus",
  ".pdf": "application/pdf",
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
  ".csv": "text/csv",
  ".zip": "application/zip",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function isBlockedEnvBasename(basename: string): boolean {
  return (
    ENV_BASENAME_PREFIX_PATTERN.test(basename) ||
    ENV_BASENAME_SUFFIX_PATTERN.test(basename)
  );
}

function normalizeForPathEquals(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function resolveBlockedEnvPath(blockedEnvPath: string): string {
  try {
    return fs.realpathSync(blockedEnvPath);
  } catch {
    return path.resolve(blockedEnvPath);
  }
}

export function inferOutboundMediaKind(fileName: string): OutboundMediaKind {
  const ext = path.extname(fileName).toLowerCase();
  if (PHOTO_EXTENSIONS.has(ext)) return "photo";
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  if (AUDIO_EXTENSIONS.has(ext)) return "audio";
  if (VOICE_EXTENSIONS.has(ext)) return "voice";
  return "document";
}

export function inferOutboundMimeType(fileName: string): string | null {
  const ext = path.extname(fileName).toLowerCase();
  return EXTENSION_MIME_MAP[ext] ?? null;
}

export function validateAndReadOutboundFile(
  rawPath: string,
  blockedEnvPath: string,
): ValidatedOutboundFile {
  if (rawPath.trim().length === 0) {
    throw new Error("Outbound file path is empty");
  }

  let realPath: string;
  try {
    realPath = fs.realpathSync(rawPath);
  } catch {
    throw new Error(`Outbound file does not exist or is not accessible: ${rawPath}`);
  }

  const resolvedEnvPath = resolveBlockedEnvPath(blockedEnvPath);
  const realBase = path.basename(realPath);
  const rawBase = path.basename(path.resolve(rawPath));
  if (
    normalizeForPathEquals(realPath) === normalizeForPathEquals(resolvedEnvPath) ||
    isBlockedEnvBasename(realBase) ||
    isBlockedEnvBasename(rawBase)
  ) {
    throw new Error(`Refusing to send protected environment file: ${realBase}`);
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(realPath);
  } catch {
    throw new Error(`Unable to inspect outbound file: ${realPath}`);
  }

  if (!stat.isFile()) {
    throw new Error(`Outbound path is not a regular file: ${realPath}`);
  }
  if (stat.size <= 0) {
    throw new Error(`Outbound file is empty (0 bytes): ${realBase}`);
  }
  if (stat.size > MAX_TELEGRAM_UPLOAD_BYTES) {
    throw new Error(
      `Outbound file exceeds 50 MB Telegram upload limit: ${realBase} (${stat.size} bytes)`,
    );
  }
  if (realBase.includes("\r") || realBase.includes("\n")) {
    throw new Error("Outbound filename contains illegal newline characters");
  }

  const buffer = fs.readFileSync(realPath);
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (bytes.byteLength <= 0) {
    throw new Error(`Outbound file is empty (0 bytes): ${realBase}`);
  }
  if (bytes.byteLength > MAX_TELEGRAM_UPLOAD_BYTES) {
    throw new Error(
      `Outbound file exceeds 50 MB Telegram upload limit: ${realBase} (${bytes.byteLength} bytes)`,
    );
  }

  return {
    realPath,
    fileName: realBase,
    bytes,
    fileSize: bytes.byteLength,
    mimeType: inferOutboundMimeType(realBase),
    inferredKind: inferOutboundMediaKind(realBase),
  };
}
