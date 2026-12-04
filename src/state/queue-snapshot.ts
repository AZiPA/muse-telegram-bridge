import fs from "node:fs";
import type { StatePaths } from "../core/paths";
import type { QueueSnapshot } from "./types";

const NUMERIC_JSON_PATTERN = /^\d+\.json$/;
const NON_HIDDEN_JSON_PATTERN = /^[^.].*\.json$/;

function countMatchingFiles(dirPath: string, pattern: RegExp): number {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return 0;
    }
    throw error;
  }
  let count = 0;
  for (const entry of entries) {
    if (entry.isFile() && pattern.test(entry.name)) {
      count += 1;
    }
  }
  return count;
}

export function readQueueSnapshot(
  paths: Pick<StatePaths, "inboxDir" | "claimsDir" | "deadDir">,
): QueueSnapshot {
  return {
    inboxCount: countMatchingFiles(paths.inboxDir, NUMERIC_JSON_PATTERN),
    claimsCount: countMatchingFiles(paths.claimsDir, NON_HIDDEN_JSON_PATTERN),
    deadCount: countMatchingFiles(paths.deadDir, NON_HIDDEN_JSON_PATTERN),
  };
}
