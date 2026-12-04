import fs from "node:fs";
import path from "node:path";
import { ensureDirSync, writeFileAtomic } from "../core/fs-atomic";
import type { StatePaths } from "../core/paths";
import { parseInboxRecord } from "./parse-inbox";
import type { InboxRecord } from "./types";

function validateUpdateId(updateId: number): number {
  if (typeof updateId !== "number" || !Number.isSafeInteger(updateId) || updateId < 0) {
    throw new RangeError(`Invalid update ID: ${String(updateId)}`);
  }
  return updateId;
}

function deleteFileIfPresent(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}

export function resolveInboxFilePath(inboxDir: string, updateId: number): string {
  return path.join(inboxDir, `${validateUpdateId(updateId)}.json`);
}

export function resolveClaimFilePath(claimsDir: string, updateId: number): string {
  return path.join(claimsDir, `${validateUpdateId(updateId)}.json`);
}

export function hasInboxRecord(inboxDir: string, updateId: number): boolean {
  return fs.existsSync(resolveInboxFilePath(inboxDir, updateId));
}

export function writeInboxRecord(inboxDir: string, record: InboxRecord): void {
  validateUpdateId(record.id);
  const filePath = resolveInboxFilePath(inboxDir, record.telegram_update_id);
  ensureDirSync(inboxDir);
  const payload: InboxRecord = {
    id: record.id,
    telegram_update_id: record.telegram_update_id,
    chat_id: record.chat_id,
    user_id: record.user_id,
    username: record.username,
    text: record.text,
    ts: record.ts,
    ...(record.message_id !== undefined ? { message_id: record.message_id } : {}),
    ...(record.reply_to !== undefined ? { reply_to: record.reply_to } : {}),
    ...(record.media !== undefined && record.media.length > 0
      ? { media: record.media }
      : {}),
    ...(record.media_group_id !== undefined && record.media_group_id.length > 0
      ? { media_group_id: record.media_group_id }
      : {}),
  };
  writeFileAtomic(filePath, `${JSON.stringify(payload, null, 2)}\n`);
}

export function readInboxRecord(inboxDir: string, updateId: number): InboxRecord | null {
  const filePath = resolveInboxFilePath(inboxDir, updateId);
  try {
    return parseInboxRecord(JSON.parse(fs.readFileSync(filePath, "utf8")));
  } catch {
    return null;
  }
}

export function deleteInboxAndClaim(
  paths: Pick<StatePaths, "inboxDir" | "claimsDir">,
  updateId: number,
): void {
  deleteFileIfPresent(resolveInboxFilePath(paths.inboxDir, updateId));
  deleteFileIfPresent(resolveClaimFilePath(paths.claimsDir, updateId));
}
