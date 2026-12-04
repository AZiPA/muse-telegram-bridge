import fs from "node:fs";
import path from "node:path";
import { parseSentArchiveRecord } from "./parse-sent-archive";
import { isPositiveMessageId } from "./sent-archive-validate";
import type { SentArchiveRecord } from "./types";

function readArchiveRecord(
  archiveDir: string,
  messageId: number,
): SentArchiveRecord | null {
  if (!isPositiveMessageId(messageId)) return null;
  const filePath = path.join(archiveDir, `${messageId}.json`);
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const record = parseSentArchiveRecord(parsed);
  if (record === null || record.message_id !== messageId) return null;
  return record;
}

export function readSentArchiveText(
  archiveDir: string,
  messageId: number,
): string | null {
  const first = readArchiveRecord(archiveDir, messageId);
  if (first === null) return null;
  if ("text" in first) return first.text;
  const target = readArchiveRecord(archiveDir, first.alias_of);
  if (target === null || !("text" in target)) return null;
  return target.text;
}
