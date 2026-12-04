import { ensureDirSync } from "../core/fs-atomic";
import { nowUnixSeconds } from "../core/time";
import { deleteExcessArchiveFiles } from "./sent-archive-files";
import {
  isNonNegativeSafeInt,
  isPositiveMessageId,
  isSentArchiveDeliveryMode,
  validateMaxEntries,
} from "./sent-archive-validate";
import type {
  SentArchiveAlias,
  SentArchiveDeliveryMode,
  SentArchivePrimary,
} from "./types";
import { writeArchivePayload } from "./write-sent-archive";

export interface SentArchiveBatchMetadata {
  readonly updateId?: number;
  readonly mode?: SentArchiveDeliveryMode;
  readonly isRtl?: boolean;
}

function normalizeBatchMetadata(
  metadata?: number | SentArchiveBatchMetadata,
): SentArchiveBatchMetadata {
  if (metadata === undefined) return {};
  if (typeof metadata === "number") return { updateId: metadata };
  return metadata;
}

export function writeSentArchiveBatch(
  archiveDir: string,
  messageIds: readonly number[],
  rawText: string,
  maxEntries: number,
  metadata?: number | SentArchiveBatchMetadata,
): void {
  const primaryId = messageIds[0];
  if (primaryId === undefined) return;
  const validMax = validateMaxEntries(maxEntries);
  if (typeof rawText !== "string") {
    throw new RangeError("Invalid archive text: expected string");
  }
  const { updateId, mode, isRtl } = normalizeBatchMetadata(metadata);
  if (updateId !== undefined && !isNonNegativeSafeInt(updateId)) {
    throw new RangeError(`Invalid archive updateId: ${String(updateId)}`);
  }
  if (mode !== undefined && !isSentArchiveDeliveryMode(mode)) {
    throw new RangeError(`Invalid archive mode: ${String(mode)}`);
  }
  if (isRtl !== undefined && typeof isRtl !== "boolean") {
    throw new RangeError(`Invalid archive isRtl: ${String(isRtl)}`);
  }
  for (const id of messageIds) {
    if (!isPositiveMessageId(id)) {
      throw new RangeError(`Invalid archive message_id: ${String(id)}`);
    }
  }
  const createdAt = nowUnixSeconds();
  ensureDirSync(archiveDir);
  const primary: SentArchivePrimary = {
    message_id: primaryId,
    text: rawText,
    created_at: createdAt,
    ...(updateId !== undefined ? { update_id: updateId } : {}),
    ...(mode !== undefined ? { mode } : {}),
    ...(isRtl !== undefined ? { is_rtl: isRtl } : {}),
  };
  writeArchivePayload(archiveDir, primary);
  const seen = new Set<number>([primaryId]);
  for (const aliasId of messageIds.slice(1)) {
    if (seen.has(aliasId)) continue;
    seen.add(aliasId);
    const alias: SentArchiveAlias = {
      message_id: aliasId,
      alias_of: primaryId,
      created_at: createdAt,
    };
    writeArchivePayload(archiveDir, alias);
  }
  deleteExcessArchiveFiles(archiveDir, validMax);
}
