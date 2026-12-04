import type { Update } from "grammy/types";
import { logError } from "../core/logger";
import { nowUnixSeconds } from "../core/time";
import { writeLastUpdateAt } from "../state/last-update";
import { writeOffset } from "../state/offset";
import type { ProcessBatchParams, ProcessBatchResult } from "./types";

function collectPendingUpdates(
  updates: readonly Update[],
  initialOffset: number,
): readonly Update[] {
  const byId = new Map<number, Update>();
  for (const update of updates) {
    if (update.update_id >= initialOffset) {
      byId.set(update.update_id, update);
    }
  }
  return [...byId.values()].sort((a, b) => a.update_id - b.update_id);
}

export async function processUpdateBatch(
  params: ProcessBatchParams,
): Promise<ProcessBatchResult> {
  const pendingUpdates = collectPendingUpdates(
    params.updates,
    params.initialOffset,
  );
  const getNow = params.nowSeconds ?? nowUnixSeconds;
  const stager = params.albumStager;

  let currentOffset = params.initialOffset;
  let processedCount = 0;
  let pendingCommitCount = 0;
  let seenAny = false;
  let stoppedOnError = false;
  let stoppedWhileAlbumActive = false;
  let wroteLastUpdateAt = false;

  stager?.beginBatch(pendingUpdates);

  try {
    for (const update of pendingUpdates) {
      if (update.update_id < currentOffset) {
        continue;
      }
      seenAny = true;
      stager?.markUpdateStarted(update.update_id);
      const albumActiveBeforeError = stager?.hasActiveStagedAlbum() ?? false;
      try {
        await params.handleUpdate(update);
        stager?.markUpdateFinished(update.update_id);
        pendingCommitCount += 1;
        if (!(stager?.hasActiveStagedAlbum() ?? false)) {
          const nextOffset = update.update_id + 1;
          writeOffset(params.paths.offsetFile, nextOffset);
          writeLastUpdateAt(params.paths.lastUpdateFile, getNow());
          currentOffset = nextOffset;
          processedCount += pendingCommitCount;
          pendingCommitCount = 0;
          wroteLastUpdateAt = true;
        }
      } catch (error) {
        stager?.clear();
        logError(
          "runtime:updates",
          `Failed handling update ${update.update_id}`,
          error,
          params.botToken,
        );
        stoppedOnError = true;
        if (albumActiveBeforeError) {
          stoppedWhileAlbumActive = true;
        }
        break;
      }
    }
  } finally {
    stager?.clear();
  }

  if (seenAny && !wroteLastUpdateAt && !stoppedWhileAlbumActive) {
    writeLastUpdateAt(params.paths.lastUpdateFile, getNow());
  }

  return {
    processedCount,
    nextOffset: currentOffset,
    seenAny,
    stoppedOnError,
  };
}
