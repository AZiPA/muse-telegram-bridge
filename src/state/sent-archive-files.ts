import fs from "node:fs";
import path from "node:path";
import { isPositiveMessageId } from "./sent-archive-validate";

const ARCHIVE_JSON_PATTERN = /^[1-9]\d*\.json$/;

export interface SentArchiveFile {
  readonly messageId: number;
  readonly filePath: string;
}

function isErrnoCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

export function listSentArchiveFiles(archiveDir: string): SentArchiveFile[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(archiveDir, { withFileTypes: true });
  } catch (error) {
    if (isErrnoCode(error, "ENOENT")) return [];
    throw error;
  }
  const files: SentArchiveFile[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !ARCHIVE_JSON_PATTERN.test(entry.name)) continue;
    const messageId = Number(entry.name.slice(0, -5));
    if (isPositiveMessageId(messageId)) {
      files.push({ messageId, filePath: path.join(archiveDir, entry.name) });
    }
  }
  return files.sort((a, b) => a.messageId - b.messageId);
}

export function deleteExcessArchiveFiles(archiveDir: string, maxEntries: number): void {
  const files = listSentArchiveFiles(archiveDir);
  const excess = files.length - maxEntries;
  for (let i = 0; i < excess; i += 1) {
    const target = files[i];
    if (target === undefined) break;
    try {
      fs.unlinkSync(target.filePath);
    } catch (error) {
      if (!isErrnoCode(error, "ENOENT")) throw error;
    }
  }
}

export function findLatestSentArchiveId(archiveDir: string): number | null {
  const files = listSentArchiveFiles(archiveDir);
  const latest = files[files.length - 1];
  return latest !== undefined ? latest.messageId : null;
}
