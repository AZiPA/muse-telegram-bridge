import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "../core/fs-atomic";
import {
  isExistingFileInsideDir,
  isPathInsideDir,
  resolveSafeMediaEntryDir,
  validateSafeMediaFilenameSegment,
  writeBinaryFileAtomic,
} from "./media-paths";
import type { MediaAttachment, MessageMediaIndexEntry } from "./media-types";
import { isPositiveMediaId, parseMessageMediaIndexEntry } from "./media-validate";

const BY_MESSAGE_DIR_NAME = "by-message";

export function writeInboundMediaFile(
  mediaDir: string,
  updateId: number,
  filename: string,
  bytes: Uint8Array,
): string {
  const entryDir = resolveSafeMediaEntryDir(mediaDir, updateId);
  const safeName = validateSafeMediaFilenameSegment(filename);
  const targetPath = path.resolve(entryDir, safeName);
  if (!isPathInsideDir(entryDir, targetPath)) {
    throw new RangeError(`Unsafe inbound media file path: ${filename}`);
  }
  writeBinaryFileAtomic(targetPath, bytes);
  return targetPath;
}

export function writeMessageMediaIndex(
  mediaDir: string,
  entry: MessageMediaIndexEntry,
): void {
  const validated = parseMessageMediaIndexEntry(entry);
  if (
    validated === null ||
    !Array.isArray(entry.media) ||
    validated.media.length !== entry.media.length
  ) {
    throw new RangeError("Invalid message media index entry");
  }
  const byMessageDir = path.join(path.resolve(mediaDir), BY_MESSAGE_DIR_NAME);
  const indexPath = path.join(byMessageDir, `${validated.message_id}.json`);
  writeFileAtomic(indexPath, `${JSON.stringify(validated, null, 2)}\n`);
}

export function readMessageMediaByMessageId(
  mediaDir: string,
  messageId: number,
): readonly MediaAttachment[] | null {
  if (!isPositiveMediaId(messageId)) return null;
  const resolvedMediaDir = path.resolve(mediaDir);
  const byMessageDir = path.join(resolvedMediaDir, BY_MESSAGE_DIR_NAME);
  const indexPath = path.join(byMessageDir, `${messageId}.json`);
  let raw: string;
  try {
    raw = fs.readFileSync(indexPath, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const entry = parseMessageMediaIndexEntry(parsed);
  if (entry === null || entry.message_id !== messageId) return null;

  const surviving: MediaAttachment[] = [];
  for (const attachment of entry.media) {
    if (
      isExistingFileInsideDir(resolvedMediaDir, attachment.path) &&
      !isPathInsideDir(byMessageDir, attachment.path)
    ) {
      surviving.push(attachment);
    }
  }
  return surviving.length > 0 ? surviving : null;
}
