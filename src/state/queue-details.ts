import type { StatePaths } from "../core/paths";
import {
  formatQueueMessagePreview,
  readQueueClaimEntry,
  readQueueMessageEntry,
} from "./queue-entry";
import type { QueueClaimEntry, QueueMessageEntry } from "./queue-entry";
import { listNumericJsonFiles } from "./queue-files";

export { formatQueueMessagePreview };
export { retryDeadMessage } from "./retry-dead";
export type { QueueClaimEntry, QueueMessageEntry };
export type { RetryDeadResult } from "./retry-dead";

export interface QueueDetails {
  readonly inbox: readonly QueueMessageEntry[];
  readonly claims: readonly QueueClaimEntry[];
  readonly dead: readonly QueueMessageEntry[];
}

export function readQueueDetails(
  paths: Pick<StatePaths, "inboxDir" | "claimsDir" | "deadDir">,
  nowMs: number = Date.now(),
): QueueDetails {
  const nowSeconds = Math.floor(nowMs / 1_000);
  const claims = listNumericJsonFiles(paths.claimsDir).map((file) =>
    readQueueClaimEntry(file, nowSeconds),
  );
  const claimedIds = new Set(claims.map((claim) => claim.updateId));
  const inbox = listNumericJsonFiles(paths.inboxDir).map((file) =>
    readQueueMessageEntry(file, claimedIds.has(file.updateId), nowMs),
  );
  const dead = listNumericJsonFiles(paths.deadDir).map((file) =>
    readQueueMessageEntry(file, false, nowMs),
  );
  return { inbox, claims, dead };
}
