import { classifyTelegramError } from "./classify-error";
import type { SleepFn } from "./types";

export const DEFAULT_DELIVERY_DEADLINE_MS = 180_000;
const DEFAULT_MAX_RETRIES = 3;
const TRANSIENT_BACKOFF_MS = [500, 1500, 3000] as const;

export interface DeliveryDeadline {
  readonly deadlineAt: number;
  readonly now: () => number;
}

export function createDeliveryDeadline(
  deadlineMs: number = DEFAULT_DELIVERY_DEADLINE_MS,
  now: () => number = Date.now,
): DeliveryDeadline {
  return { deadlineAt: now() + deadlineMs, now };
}

export function getRemainingDeadlineMs(deadline: DeliveryDeadline): number {
  return Math.max(0, deadline.deadlineAt - deadline.now());
}

function resolveTransientBackoffMs(attempt: number): number {
  return (
    TRANSIENT_BACKOFF_MS[attempt] ??
    TRANSIENT_BACKOFF_MS[TRANSIENT_BACKOFF_MS.length - 1] ??
    3000
  );
}

export async function callWithDeadlineRetry<T>(
  fn: (signal: AbortSignal, remainingMs: number) => Promise<T>,
  sleep: SleepFn,
  deadline: DeliveryDeadline,
  maxRetries: number = DEFAULT_MAX_RETRIES,
): Promise<T> {
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const remainingMs = getRemainingDeadlineMs(deadline);
    if (remainingMs <= 0) {
      throw new Error("Delivery deadline exceeded");
    }
    const signal = AbortSignal.timeout(remainingMs);
    try {
      return await fn(signal, remainingMs);
    } catch (error) {
      const remainingAfterCall = getRemainingDeadlineMs(deadline);
      if (remainingAfterCall <= 0) {
        throw error;
      }
      const classified = classifyTelegramError(error);
      if (classified.kind === "fallback_400" || classified.kind === "fatal") {
        throw error;
      }
      if (attempt >= maxRetries) {
        throw error;
      }
      const waitMs =
        classified.kind === "retry_429"
          ? (classified.retryAfterMs ?? 1000)
          : resolveTransientBackoffMs(attempt);
      if (waitMs >= remainingAfterCall) {
        throw error;
      }
      await sleep(waitMs);
    }
  }
  throw new Error("Delivery retry loop exhausted unexpectedly");
}
