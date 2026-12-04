import { GrammyError, HttpError } from "grammy";
import type { ReactionEmoji, SetMessageReactionFn, SleepFn } from "./types";

const MAX_RETRIES = 2;
const DEFAULT_RETRY_AFTER_SECONDS = 1;
const MAX_RETRY_AFTER_SECONDS = 60;
const BACKOFF_DELAYS_MS = [500, 1500] as const;

function sleepDefault(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveBackoffMs(attempt: number): number {
  return BACKOFF_DELAYS_MS[attempt] ?? BACKOFF_DELAYS_MS[BACKOFF_DELAYS_MS.length - 1] ?? 1500;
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

export async function sendReaction(
  setMessageReaction: SetMessageReactionFn,
  chatId: number,
  messageId: number,
  emoji: ReactionEmoji,
  sleep: SleepFn = sleepDefault,
): Promise<true> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      return await setMessageReaction(chatId, messageId, [{ type: "emoji", emoji }]);
    } catch (error) {
      const delayMs = resolveRetryDelayMs(error, attempt);
      if (delayMs === null || attempt === MAX_RETRIES) {
        throw error;
      }
      await sleep(delayMs);
    }
  }
  throw new Error("Reaction retry loop exhausted unexpectedly");
}
