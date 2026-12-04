import { GrammyError, HttpError } from "grammy";
import { logError } from "../core/logger";

const CONFLICT_BACKOFF_MS: readonly number[] = [5_000, 10_000, 20_000];
const TRANSIENT_BACKOFF_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 30_000];
const MAX_CONSECUTIVE_CONFLICTS = 3;
const MAX_RETRY_AFTER_SECONDS = 60;

export interface DaemonErrorCounters {
  conflictCount: number;
  transientCount: number;
}

export interface DaemonErrorAction {
  readonly shouldExit: boolean;
  readonly delayMs: number;
}

function resolveBackoffMs(schedule: readonly number[], count: number): number {
  const index = Math.min(Math.max(count - 1, 0), schedule.length - 1);
  return schedule[index] ?? schedule[schedule.length - 1] ?? 1_000;
}

export function handleDaemonPollError(
  error: unknown,
  counters: DaemonErrorCounters,
  botToken: string,
): DaemonErrorAction {
  if (error instanceof GrammyError && error.error_code === 409) {
    counters.conflictCount += 1;
    counters.transientCount = 0;
    logError(
      "runtime:daemon",
      `Telegram 409 conflict (${counters.conflictCount}/${MAX_CONSECUTIVE_CONFLICTS})`,
      error,
      botToken,
    );
    if (counters.conflictCount >= MAX_CONSECUTIVE_CONFLICTS) {
      return { shouldExit: true, delayMs: 0 };
    }
    return {
      shouldExit: false,
      delayMs: resolveBackoffMs(CONFLICT_BACKOFF_MS, counters.conflictCount),
    };
  }

  if (error instanceof GrammyError && error.error_code === 429) {
    counters.conflictCount = 0;
    counters.transientCount = 0;
    const rawRetry = error.parameters?.retry_after;
    const retrySeconds =
      typeof rawRetry === "number" && Number.isFinite(rawRetry) && rawRetry > 0
        ? Math.min(rawRetry, MAX_RETRY_AFTER_SECONDS)
        : 1;
    logError(
      "runtime:daemon",
      `Telegram 429 rate limit; backing off ${retrySeconds}s`,
      error,
      botToken,
    );
    return { shouldExit: false, delayMs: retrySeconds * 1_000 };
  }

  counters.conflictCount = 0;
  counters.transientCount += 1;
  const label =
    error instanceof HttpError
      ? "Network error during getUpdates"
      : "Unexpected poll error during getUpdates";
  logError("runtime:daemon", label, error, botToken);
  return {
    shouldExit: false,
    delayMs: resolveBackoffMs(TRANSIENT_BACKOFF_MS, counters.transientCount),
  };
}
