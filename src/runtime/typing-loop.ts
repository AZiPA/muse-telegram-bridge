import { resolveRuntimeConfig } from "../config/load-runtime";
import { logError } from "../core/logger";
import type { BridgeStatePaths } from "../core/paths";
import { hasFreshPendingInbox } from "../state/pending-inbox";

const DEFAULT_TYPING_INTERVAL_MS = 4_000;

export type SendChatActionFn = (
  chatId: number,
  action: "typing",
) => Promise<unknown>;

export interface TypingLoopDeps {
  readonly paths: Pick<BridgeStatePaths, "configOverridesFile" | "inboxDir">;
  readonly chatId: number;
  readonly botToken: string;
  readonly sendAction: SendChatActionFn;
  readonly signal?: AbortSignal;
  readonly intervalMs?: number;
  readonly nowMs?: () => number;
}

export interface TypingLoopHandle {
  readonly stop: () => void;
}

export async function sendTypingBestEffort(
  sendAction: SendChatActionFn,
  chatId: number,
  token?: string,
): Promise<void> {
  try {
    await sendAction(chatId, "typing");
  } catch (error) {
    logError("runtime:typing", "Failed to send typing action", error, token);
  }
}

export function createTypingLoop(deps: TypingLoopDeps): TypingLoopHandle {
  if (deps.signal?.aborted) {
    return { stop: () => {} };
  }
  const intervalMs = deps.intervalMs ?? DEFAULT_TYPING_INTERVAL_MS;
  let stopped = false;
  let inFlight = false;

  const tick = (): void => {
    if (stopped || inFlight) return;
    const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
    if (!config.typingEnabled) return;
    const now = deps.nowMs ? deps.nowMs() : Date.now();
    if (!hasFreshPendingInbox(deps.paths.inboxDir, config.typingMaxSeconds, now)) {
      return;
    }
    inFlight = true;
    void sendTypingBestEffort(deps.sendAction, deps.chatId, deps.botToken).finally(() => {
      inFlight = false;
    });
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    deps.signal?.removeEventListener("abort", stop);
  };

  deps.signal?.addEventListener("abort", stop, { once: true });
  return { stop };
}
