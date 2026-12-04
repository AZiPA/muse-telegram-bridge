import path from "node:path";
import { ensureDirSync, writeFileAtomic } from "../core/fs-atomic";
import { deleteExcessArchiveFiles } from "./sent-archive-files";
import { validateMaxEntries, validateSentArchiveRecord } from "./sent-archive-validate";
import type { SentArchiveRecord } from "./types";

export function writeArchivePayload(
  archiveDir: string,
  payload: SentArchiveRecord,
): void {
  const filePath = path.join(archiveDir, `${payload.message_id}.json`);
  writeFileAtomic(filePath, `${JSON.stringify(payload, null, 2)}\n`);
}

export function writeSentArchiveEntry(
  archiveDir: string,
  record: SentArchiveRecord,
  maxEntries: number,
): void {
  const validMax = validateMaxEntries(maxEntries);
  const payload = validateSentArchiveRecord(record);
  ensureDirSync(archiveDir);
  writeArchivePayload(archiveDir, payload);
  deleteExcessArchiveFiles(archiveDir, validMax);
}
