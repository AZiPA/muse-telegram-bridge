import fs from "node:fs";
import path from "node:path";
import type { BridgeStatePaths } from "../../core/paths";
import {
  readInboxRecord,
  resolveClaimFilePath,
  writeInboxRecord,
} from "../../state/inbox";
import { writeMessageMediaIndex } from "../../state/media-inbound";
import type { MediaAttachment } from "../../state/media-types";
import {
  isPositiveMediaId,
  parseMessageMediaIndexEntry,
} from "../../state/media-validate";
import { listNumericJsonFiles } from "../../state/queue-files";
import type { InboxRecord } from "../../state/types";

const BY_MESSAGE_DIR_NAME = "by-message";
const NUMERIC_JSON_PATTERN = /^[1-9]\d*\.json$/;

function isErrnoCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

export function findUnclaimedInboxByMediaGroup(
  paths: Pick<BridgeStatePaths, "inboxDir" | "claimsDir">,
  mediaGroupId: string,
  chatId: number,
): InboxRecord | null {
  if (mediaGroupId.length === 0) {
    return null;
  }
  const files = listNumericJsonFiles(paths.inboxDir);
  for (let i = files.length - 1; i >= 0; i -= 1) {
    const file = files[i];
    if (file === undefined) {
      continue;
    }
    if (fs.existsSync(resolveClaimFilePath(paths.claimsDir, file.updateId))) {
      continue;
    }
    const record = readInboxRecord(paths.inboxDir, file.updateId);
    if (
      record !== null &&
      record.chat_id === chatId &&
      record.media_group_id === mediaGroupId
    ) {
      return record;
    }
  }
  return null;
}

export function mergeMediaIntoInboxRecord(
  inboxDir: string,
  existing: InboxRecord,
  newAttachment: MediaAttachment,
  newCaption: string,
): InboxRecord {
  const mergedText = existing.text.length > 0 ? existing.text : newCaption;
  const mergedMedia: readonly MediaAttachment[] = [
    ...(existing.media ?? []),
    newAttachment,
  ];
  const updated: InboxRecord = {
    ...existing,
    text: mergedText,
    media: mergedMedia,
  };
  writeInboxRecord(inboxDir, updated);
  return updated;
}

export function hasMessageMediaIndexForUpdate(
  mediaDir: string,
  messageId: number,
  updateId: number,
): boolean {
  if (!isPositiveMediaId(messageId) || !isPositiveMediaId(updateId)) {
    return false;
  }
  const indexPath = path.join(
    path.resolve(mediaDir),
    BY_MESSAGE_DIR_NAME,
    `${messageId}.json`,
  );
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(indexPath, "utf8"));
    const entry = parseMessageMediaIndexEntry(parsed);
    return (
      entry !== null &&
      entry.message_id === messageId &&
      entry.update_id === updateId
    );
  } catch {
    return false;
  }
}

function listIndexedMessageIdsForUpdate(
  mediaDir: string,
  updateId: number,
): number[] {
  const byMessageDir = path.join(path.resolve(mediaDir), BY_MESSAGE_DIR_NAME);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(byMessageDir, { withFileTypes: true });
  } catch (error) {
    if (isErrnoCode(error, "ENOENT")) {
      return [];
    }
    throw error;
  }
  const messageIds: number[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !NUMERIC_JSON_PATTERN.test(entry.name)) {
      continue;
    }
    const indexPath = path.join(byMessageDir, entry.name);
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(indexPath, "utf8"));
      const record = parseMessageMediaIndexEntry(parsed);
      if (record !== null && record.update_id === updateId) {
        messageIds.push(record.message_id);
      }
    } catch {
      // Ignore corrupt index files; pruning cleans them up safely.
    }
  }
  return messageIds;
}

export function syncAlbumMessageMediaIndicesForMessages(
  mediaDir: string,
  updateId: number,
  primaryMessageId: number | undefined,
  currentMessageIds: readonly number[],
  media: readonly MediaAttachment[],
  createdAt: number,
  includePreviouslyIndexed = true,
): void {
  if (!isPositiveMediaId(updateId) || media.length === 0) {
    return;
  }
  const targetMessageIds = new Set<number>();
  for (const messageId of currentMessageIds) {
    if (isPositiveMediaId(messageId)) {
      targetMessageIds.add(messageId);
    }
  }
  if (primaryMessageId !== undefined && isPositiveMediaId(primaryMessageId)) {
    targetMessageIds.add(primaryMessageId);
  }
  if (includePreviouslyIndexed) {
    for (const existingMsgId of listIndexedMessageIdsForUpdate(mediaDir, updateId)) {
      targetMessageIds.add(existingMsgId);
    }
  }
  for (const messageId of targetMessageIds) {
    writeMessageMediaIndex(mediaDir, {
      message_id: messageId,
      update_id: updateId,
      media,
      created_at: createdAt,
    });
  }
}

export function syncAlbumMessageMediaIndices(
  mediaDir: string,
  updateId: number,
  primaryMessageId: number | undefined,
  currentMessageId: number,
  media: readonly MediaAttachment[],
  createdAt: number,
): void {
  syncAlbumMessageMediaIndicesForMessages(
    mediaDir,
    updateId,
    primaryMessageId,
    [currentMessageId],
    media,
    createdAt,
    true,
  );
}
