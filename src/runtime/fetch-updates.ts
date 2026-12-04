import type { Api } from "grammy";
import type { FetchUpdatesFn } from "./types";

type GrammyAbortSignal = Parameters<Api["getUpdates"]>[1];

export const FETCH_HARD_TIMEOUT_BUFFER_SECONDS = 15;

function createFetchAbortSignal(
  timeoutSeconds: number,
  callerSignal?: AbortSignal,
): AbortSignal {
  const hardTimeoutMs =
    (Math.max(0, timeoutSeconds) + FETCH_HARD_TIMEOUT_BUFFER_SECONDS) * 1_000;
  const timeoutSignal = AbortSignal.timeout(hardTimeoutMs);
  return callerSignal !== undefined
    ? AbortSignal.any([callerSignal, timeoutSignal])
    : timeoutSignal;
}

export function createTelegramFetcher(api: Api): FetchUpdatesFn {
  return async ({ offset, timeoutSeconds, signal }) => {
    const payload = {
      ...(offset !== undefined ? { offset } : {}),
      timeout: timeoutSeconds,
      allowed_updates: ["message", "callback_query"] as const,
    };
    const requestSignal = createFetchAbortSignal(timeoutSeconds, signal);
    return api.getUpdates(payload, requestSignal as GrammyAbortSignal);
  };
}
