import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "../core/fs-atomic";
import type { StatePaths } from "../core/paths";

export type RetryDeadResult =
  | { readonly ok: true; readonly updateId: number }
  | {
      readonly ok: false;
      readonly reason: "invalid_id" | "not_found" | "already_in_inbox";
    };

function deleteFileIfPresent(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}

export function retryDeadMessage(
  paths: Pick<StatePaths, "inboxDir" | "claimsDir" | "deadDir">,
  updateId: number,
): RetryDeadResult {
  if (typeof updateId !== "number" || !Number.isSafeInteger(updateId) || updateId < 0) {
    return { ok: false, reason: "invalid_id" };
  }
  const fileName = `${updateId}.json`;
  const deadPath = path.join(paths.deadDir, fileName);
  const inboxPath = path.join(paths.inboxDir, fileName);
  const claimPath = path.join(paths.claimsDir, fileName);

  let rawBytes: Uint8Array;
  try {
    rawBytes = fs.readFileSync(deadPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: false, reason: "not_found" };
    }
    throw error;
  }
  if (fs.existsSync(inboxPath)) {
    return { ok: false, reason: "already_in_inbox" };
  }
  writeFileAtomic(inboxPath, rawBytes);
  deleteFileIfPresent(deadPath);
  deleteFileIfPresent(claimPath);
  return { ok: true, updateId };
}
