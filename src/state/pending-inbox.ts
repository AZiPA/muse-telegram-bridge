import fs from "node:fs";
import path from "node:path";

const NUMERIC_JSON_PATTERN = /^\d+\.json$/;

export function hasFreshPendingInbox(
  inboxDir: string,
  maxAgeSeconds: number,
  nowMs: number = Date.now(),
): boolean {
  if (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0) {
    return false;
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(inboxDir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return false;
    }
    throw error;
  }
  const maxAgeMs = maxAgeSeconds * 1_000;
  for (const entry of entries) {
    if (!entry.isFile() || !NUMERIC_JSON_PATTERN.test(entry.name)) {
      continue;
    }
    try {
      const stat = fs.statSync(path.join(inboxDir, entry.name));
      if (nowMs - stat.mtimeMs <= maxAgeMs) {
        return true;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }
  return false;
}
