import type { Update } from "grammy/types";
import type { BridgeEnv, RuntimeConfig } from "../config/types";
import { logError } from "../core/logger";
import type { FetchUpdatesFn, SleepFn } from "./types";

export const DEFAULT_ALBUM_QUIET_CHECK_MS = 400;
export const TELEGRAM_MAX_ALBUM_ITEMS = 10;

export interface CollectTrailingAlbumParams {
  readonly initialUpdates: readonly Update[];
  readonly initialOffset: number | undefined;
  readonly config: Pick<RuntimeConfig, "mediaEnabled" | "mediaGroupWindowMs">;
  readonly env: BridgeEnv;
  readonly fetchUpdates: FetchUpdatesFn;
  readonly sleep: SleepFn;
  readonly signal?: AbortSignal;
  readonly quietCheckMs?: number;
  readonly maxTotalWaitMs?: number;
  readonly now?: () => number;
}

function getTrailingAuthorizedMediaGroupId(
  updates: readonly Update[],
  config: Pick<RuntimeConfig, "mediaEnabled">,
  allowedUserId: number,
  allowedChatId: number,
): string | null {
  if (!config.mediaEnabled || updates.length === 0) {
    return null;
  }
  let lastUpdate: Update | undefined;
  for (const update of updates) {
    if (lastUpdate === undefined || update.update_id > lastUpdate.update_id) {
      lastUpdate = update;
    }
  }
  const message = lastUpdate?.message;
  if (message === undefined) {
    return null;
  }
  if (
    message.from?.id === allowedUserId &&
    message.chat.id === allowedChatId &&
    typeof message.media_group_id === "string" &&
    message.media_group_id.length > 0
  ) {
    return message.media_group_id;
  }
  return null;
}

function countAuthorizedMediaGroupItems(
  updates: readonly Update[],
  mediaGroupId: string,
  allowedUserId: number,
  allowedChatId: number,
): number {
  const seenUpdateIds = new Set<number>();
  for (const update of updates) {
    const message = update.message;
    if (
      message !== undefined &&
      message.from?.id === allowedUserId &&
      message.chat.id === allowedChatId &&
      message.media_group_id === mediaGroupId
    ) {
      seenUpdateIds.add(update.update_id);
    }
  }
  return seenUpdateIds.size;
}

function getMaxUpdateId(updates: readonly Update[]): number {
  let maxId = -1;
  for (const update of updates) {
    if (update.update_id > maxId) {
      maxId = update.update_id;
    }
  }
  return maxId;
}

function resolveDefaultMaxTotalWaitMs(mediaGroupWindowMs: number): number {
  return Math.min(4_000, Math.max(2_400, mediaGroupWindowMs * 2 + 600));
}

export function shouldWaitForMediaGroup(
  updates: readonly Update[],
  config: Pick<RuntimeConfig, "mediaEnabled">,
  allowedUserId: number,
  allowedChatId: number,
): boolean {
  return (
    getTrailingAuthorizedMediaGroupId(
      updates,
      config,
      allowedUserId,
      allowedChatId,
    ) !== null
  );
}

function mergeUpdatesById(
  initialUpdates: readonly Update[],
  followUpUpdates: readonly Update[],
): readonly Update[] {
  const byId = new Map<number, Update>();
  for (const update of initialUpdates) {
    byId.set(update.update_id, update);
  }
  for (const update of followUpUpdates) {
    byId.set(update.update_id, update);
  }
  return [...byId.values()].sort((a, b) => a.update_id - b.update_id);
}

export async function collectTrailingAlbumUpdates(
  params: CollectTrailingAlbumParams,
): Promise<readonly Update[]> {
  const {
    initialUpdates,
    initialOffset,
    config,
    env,
    fetchUpdates,
    sleep,
    signal,
  } = params;

  const initialGroupId = getTrailingAuthorizedMediaGroupId(
    initialUpdates,
    config,
    env.allowedUserId,
    env.allowedChatId,
  );
  if (initialGroupId === null) {
    return initialUpdates;
  }
  if (
    countAuthorizedMediaGroupItems(
      initialUpdates,
      initialGroupId,
      env.allowedUserId,
      env.allowedChatId,
    ) >= TELEGRAM_MAX_ALBUM_ITEMS
  ) {
    return initialUpdates;
  }

  const getNow = params.now ?? Date.now;
  const startedAtMs = getNow();
  const quietCheckMs = params.quietCheckMs ?? DEFAULT_ALBUM_QUIET_CHECK_MS;
  const maxTotalWaitMs =
    params.maxTotalWaitMs ??
    resolveDefaultMaxTotalWaitMs(config.mediaGroupWindowMs);

  let current: readonly Update[] = initialUpdates;
  let prevMaxUpdateId = getMaxUpdateId(current);
  let plannedSleepMs = 0;
  let nextDelayMs = config.mediaGroupWindowMs;
  let isFirstPoll = true;

  while (true) {
    await sleep(nextDelayMs, signal);
    if (signal?.aborted) {
      throw new Error("Album collection aborted");
    }
    plannedSleepMs += nextDelayMs;

    let followUp: readonly Update[];
    try {
      // CRITICAL: Reuse initialOffset (never firstUpdateId + 1) so Telegram
      // keeps the first item unconfirmed until disk persistence completes.
      followUp = await fetchUpdates({
        offset: initialOffset,
        timeoutSeconds: 0,
        ...(signal !== undefined ? { signal } : {}),
      });
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      logError(
        "runtime:album",
        "Follow-up media group fetch failed; continuing with initial updates",
        error,
        env.botToken,
      );
      return current;
    }

    if (signal?.aborted) {
      throw new Error("Album collection aborted");
    }
    if (followUp.length === 0) {
      if (isFirstPoll) {
        logError(
          "runtime:album",
          "Follow-up media group fetch returned empty batch; continuing with initial updates",
          undefined,
          env.botToken,
        );
      }
      return current;
    }
    isFirstPoll = false;

    current = mergeUpdatesById(current, followUp);
    const nextMaxUpdateId = getMaxUpdateId(current);
    if (nextMaxUpdateId <= prevMaxUpdateId) {
      return current;
    }
    prevMaxUpdateId = nextMaxUpdateId;

    const activeGroupId = getTrailingAuthorizedMediaGroupId(
      current,
      config,
      env.allowedUserId,
      env.allowedChatId,
    );
    if (activeGroupId === null) {
      return current;
    }
    if (
      countAuthorizedMediaGroupItems(
        current,
        activeGroupId,
        env.allowedUserId,
        env.allowedChatId,
      ) >= TELEGRAM_MAX_ALBUM_ITEMS
    ) {
      return current;
    }

    if (quietCheckMs <= 0) {
      return current;
    }
    const wallElapsedMs = Math.max(0, getNow() - startedAtMs);
    const effectiveElapsedMs = Math.max(wallElapsedMs, plannedSleepMs);
    const remainingBudgetMs = maxTotalWaitMs - effectiveElapsedMs;
    if (remainingBudgetMs <= 0) {
      return current;
    }
    nextDelayMs = Math.min(quietCheckMs, remainingBudgetMs);
  }
}
