import { GrammyError, HttpError } from "grammy";

export type DeliveryErrorKind =
  | "retry_429"
  | "retry_transient"
  | "fallback_400"
  | "fatal";

export interface ClassifiedTelegramError {
  readonly kind: DeliveryErrorKind;
  readonly retryAfterMs?: number;
}

const MIN_RETRY_AFTER_SECONDS = 1;
const MAX_RETRY_AFTER_SECONDS = 60;

const FATAL_BAD_REQUEST_SUBSTRINGS = [
  "chat not found",
  "peer_id_invalid",
  "bot was blocked",
  "user is deactivated",
  "chat_write_forbidden",
  "have no rights to send",
  "not enough rights",
  "group chat was deactivated",
] as const;

function isFatalBadRequestDescription(description: string): boolean {
  const normalized = description.toLowerCase();
  return FATAL_BAD_REQUEST_SUBSTRINGS.some((pattern) =>
    normalized.includes(pattern),
  );
}

function resolveRetryAfterMs(retryAfterSec: unknown): number {
  const numericSec =
    typeof retryAfterSec === "number" && Number.isFinite(retryAfterSec)
      ? retryAfterSec
      : MIN_RETRY_AFTER_SECONDS;
  const clampedSec = Math.min(
    Math.max(MIN_RETRY_AFTER_SECONDS, numericSec),
    MAX_RETRY_AFTER_SECONDS,
  );
  return Math.ceil(clampedSec * 1000);
}

export function classifyTelegramError(error: unknown): ClassifiedTelegramError {
  if (error instanceof GrammyError) {
    if (error.error_code === 429) {
      return {
        kind: "retry_429",
        retryAfterMs: resolveRetryAfterMs(error.parameters?.retry_after),
      };
    }
    if (error.error_code >= 500) {
      return { kind: "retry_transient" };
    }
    if (error.error_code === 401 || error.error_code === 403) {
      return { kind: "fatal" };
    }
    if (error.error_code === 400) {
      return isFatalBadRequestDescription(error.description)
        ? { kind: "fatal" }
        : { kind: "fallback_400" };
    }
    return { kind: "fatal" };
  }
  if (error instanceof HttpError) {
    return { kind: "retry_transient" };
  }
  return { kind: "fatal" };
}
