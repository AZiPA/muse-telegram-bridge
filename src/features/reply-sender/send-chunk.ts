import { GrammyError, HttpError } from "grammy";
import type { SendMessageFn, SleepFn } from "./types";

const MAX_RETRIES = 3;
const DEFAULT_RETRY_AFTER_SECONDS = 1;
const MAX_RETRY_AFTER_SECONDS = 60;
const BACKOFF_DELAYS_MS = [500, 1500, 3000] as const;

function sleepDefault(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveBackoffMs(attempt: number): number {
  return BACKOFF_DELAYS_MS[attempt] ?? BACKOFF_DELAYS_MS[BACKOFF_DELAYS_MS.length - 1] ?? 3000;
}

function resolveRetryDelayMs(error: unknown, attempt: number): number | null {
  if (error instanceof GrammyError) {
    if (error.error_code === 429) {
      const retryAfter = error.parameters?.retry_after;
      const seconds =
        typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter, MAX_RETRY_AFTER_SECONDS)
          : DEFAULT_RETRY_AFTER_SECONDS;
      return Math.ceil(seconds * 1000);
    }
    return error.error_code >= 500 ? resolveBackoffMs(attempt) : null;
  }
  if (error instanceof HttpError) {
    return resolveBackoffMs(attempt);
  }
  return null;
}

export async function sendChunkWithRetry(
  sendMessage: SendMessageFn,
  chatId: number,
  chunk: string,
  sleep: SleepFn = sleepDefault,
): Promise<{ readonly message_id: number }> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      return await sendMessage(chatId, chunk);
    } catch (error) {
      const delayMs = resolveRetryDelayMs(error, attempt);
      if (delayMs === null || attempt === MAX_RETRIES) {
        throw error;
      }
      await sleep(delayMs);
    }
  }
  throw new Error("Retry loop exhausted unexpectedly");
}
