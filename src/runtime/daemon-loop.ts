import type { Update } from "grammy/types";
import { resolveRuntimeConfig } from "../config/load-runtime";
import type { BridgeEnv } from "../config/types";
import type { AlbumBatchStager } from "../core/album-batch-stager";
import type { BridgeStatePaths } from "../core/paths";
import { writeDaemonHeartbeat } from "../state/heartbeat";
import { collectTrailingAlbumUpdates } from "./collect-album";
import { handleDaemonPollError } from "./daemon-errors";
import type { DaemonErrorCounters } from "./daemon-errors";
import type { DaemonLifecycle } from "./daemon-lifecycle";
import { resolvePollOffset } from "./poll-offset";
import { processUpdateBatch } from "./process-updates";
import type { FetchUpdatesFn, SleepFn } from "./types";

export interface DaemonLoopParams {
  readonly paths: BridgeStatePaths;
  readonly env: BridgeEnv;
  readonly lifecycle: DaemonLifecycle;
  readonly fetchUpdates: FetchUpdatesFn;
  readonly handleUpdate: (update: Update) => Promise<void>;
  readonly albumStager?: AlbumBatchStager;
  readonly sleep: SleepFn;
  readonly nowSeconds: () => number;
}

export async function runDaemonLoop(params: DaemonLoopParams): Promise<void> {
  const {
    paths,
    env,
    lifecycle,
    fetchUpdates,
    handleUpdate,
    albumStager,
    sleep,
    nowSeconds,
  } = params;
  const counters: DaemonErrorCounters = { conflictCount: 0, transientCount: 0 };

  while (lifecycle.isRunning()) {
    const config = resolveRuntimeConfig(paths.configOverridesFile);
    if (!config.daemonDesired) {
      break;
    }

    writeDaemonHeartbeat(paths.daemonHeartbeatFile, nowSeconds());
    const plan = resolvePollOffset(paths, config.idleResetDays, nowSeconds());

    let updates: readonly Update[];
    try {
      updates = await fetchUpdates({
        offset: plan.fetchOffset,
        timeoutSeconds: config.pollTimeoutSeconds,
        signal: lifecycle.controller.signal,
      });
    } catch (error) {
      if (!lifecycle.isRunning()) {
        break;
      }
      const action = handleDaemonPollError(error, counters, env.botToken);
      if (action.shouldExit) {
        break;
      }
      if (action.delayMs > 0) {
        await sleep(action.delayMs, lifecycle.controller.signal);
      }
      continue;
    }

    if (!lifecycle.isRunning()) {
      break;
    }

    writeDaemonHeartbeat(paths.daemonHeartbeatFile, nowSeconds());
    counters.conflictCount = 0;
    counters.transientCount = 0;

    let collectedUpdates: readonly Update[];
    try {
      collectedUpdates = await collectTrailingAlbumUpdates({
        initialUpdates: updates,
        initialOffset: plan.fetchOffset,
        config,
        env,
        fetchUpdates,
        sleep,
        signal: lifecycle.controller.signal,
      });
    } catch (error) {
      if (!lifecycle.isRunning() || lifecycle.controller.signal.aborted) {
        break;
      }
      throw error;
    }

    if (!lifecycle.isRunning() || lifecycle.controller.signal.aborted) {
      break;
    }

    await processUpdateBatch({
      updates: collectedUpdates,
      initialOffset: plan.initialOffset,
      paths,
      handleUpdate,
      ...(albumStager !== undefined ? { albumStager } : {}),
      botToken: env.botToken,
      nowSeconds,
    });
  }
}
