import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "../core/fs-atomic";
import { nowUnixSeconds } from "../core/time";
import {
  isExistingFileInsideDir,
  isPathInsideDir,
  resolveSafeMediaEntryDir,
  sanitizeMediaFilename,
  writeBinaryFileAtomic,
} from "./media-paths";
import type {
  MediaKind,
  SentMediaFileEntry,
  SentMediaFileInput,
  SentMediaManifest,
} from "./media-types";
import {
  isMediaKind,
  isNonNegativeMediaInt,
  isNullableString,
  isPositiveMediaId,
  parseSentMediaManifest,
} from "./media-validate";

const MANIFEST_FILENAME = "manifest.json";
const POSITIVE_INT_DIR_PATTERN = /^[1-9]\d*$/;

function isErrnoCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

function resolveDefaultExtForKind(kind: MediaKind): string {
  switch (kind) {
    case "photo":
      return ".jpg";
    case "voice":
      return ".ogg";
    case "audio":
      return ".mp3";
    case "video":
    case "video_note":
    case "animation":
      return ".mp4";
    case "sticker":
      return ".webp";
    case "document":
      return ".bin";
  }
}

function validateSentMediaInputs(
  files: readonly SentMediaFileInput[],
  updateId: number | undefined,
): void {
  if (!Array.isArray(files) || files.length === 0) {
    throw new RangeError("Expected at least one file for sent media archive");
  }
  if (updateId !== undefined && !isNonNegativeMediaInt(updateId)) {
    throw new RangeError(`Invalid sent media update_id: ${String(updateId)}`);
  }
  for (const file of files) {
    if (
      typeof file !== "object" ||
      file === null ||
      !isMediaKind(file.kind) ||
      typeof file.fileName !== "string" ||
      !isNullableString(file.mimeType) ||
      !(file.bytes instanceof Uint8Array)
    ) {
      throw new RangeError("Invalid sent media file input");
    }
  }
}

export function writeSentMediaArchive(
  sentMediaDir: string,
  messageId: number,
  files: readonly SentMediaFileInput[],
  updateId?: number,
): SentMediaManifest {
  const entryDir = resolveSafeMediaEntryDir(sentMediaDir, messageId);
  validateSentMediaInputs(files, updateId);

  const writtenEntries: SentMediaFileEntry[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    if (file === undefined) continue;
    const safeName = sanitizeMediaFilename(
      file.fileName,
      i + 1,
      resolveDefaultExtForKind(file.kind),
    );
    const filePath = path.resolve(entryDir, safeName);
    if (!isPathInsideDir(entryDir, filePath)) {
      throw new RangeError(`Unsafe sent media file path: ${safeName}`);
    }
    writeBinaryFileAtomic(filePath, file.bytes);
    writtenEntries.push({
      kind: file.kind,
      file_name: safeName,
      path: filePath,
      mime_type: file.mimeType,
      file_size: file.bytes.byteLength,
    });
  }

  const manifest: SentMediaManifest = {
    message_id: messageId,
    files: writtenEntries,
    created_at: nowUnixSeconds(),
    ...(updateId !== undefined ? { update_id: updateId } : {}),
  };
  writeFileAtomic(
    path.join(entryDir, MANIFEST_FILENAME),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
}

export function readSentMediaArchive(
  sentMediaDir: string,
  messageId: number,
): readonly SentMediaFileEntry[] | null {
  if (!isPositiveMediaId(messageId)) return null;
  const entryDir = resolveSafeMediaEntryDir(sentMediaDir, messageId);
  const manifestPath = path.resolve(entryDir, MANIFEST_FILENAME);
  let raw: string;
  try {
    raw = fs.readFileSync(manifestPath, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const manifest = parseSentMediaManifest(parsed);
  if (manifest === null || manifest.message_id !== messageId) return null;

  const surviving: SentMediaFileEntry[] = [];
  for (const file of manifest.files) {
    if (
      isExistingFileInsideDir(entryDir, file.path) &&
      path.resolve(file.path) !== manifestPath
    ) {
      surviving.push(file);
    }
  }
  return surviving.length > 0 ? surviving : null;
}

export function findLatestSentMediaId(sentMediaDir: string): number | null {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(sentMediaDir, { withFileTypes: true });
  } catch (error) {
    if (isErrnoCode(error, "ENOENT")) return null;
    throw error;
  }
  const ids: number[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !POSITIVE_INT_DIR_PATTERN.test(entry.name)) {
      continue;
    }
    const id = Number(entry.name);
    if (isPositiveMediaId(id)) {
      ids.push(id);
    }
  }
  ids.sort((a, b) => b - a);
  for (const id of ids) {
    if (readSentMediaArchive(sentMediaDir, id) !== null) {
      return id;
    }
  }
  return null;
}
