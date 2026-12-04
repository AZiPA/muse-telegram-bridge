import type { Api } from "grammy";
import { loadBridgeEnv } from "../config/load-env";
import { resolveRuntimeConfig } from "../config/load-runtime";
import { createAlbumBatchStager } from "../core/album-batch-stager";
import { logError } from "../core/logger";
import { resolveStatePaths } from "../core/paths";
import { nowUnixSeconds } from "../core/time";
import { writeExpectedChatId } from "../state/expected-chat";
import { hasFreshPendingInbox } from "../state/pending-inbox";
import { createBridgeBot } from "./create-bot";
import { ensureConfigSnapshot } from "./ensure-config";
import { createTelegramFetcher } from "./fetch-updates";
import { resolvePollOffset } from "./poll-offset";
import { processUpdateBatch } from "./process-updates";
import { sendTypingBestEffort } from "./typing-loop";
import type { OneshotDeps } from "./types";

type GrammyActionSignal = Parameters<Api["sendChatAction"]>[3];

export async function runOneshot(deps: OneshotDeps): Promise<number> {
  const paths = resolveStatePaths(deps.bridgeRoot);
  const env = loadBridgeEnv(paths.bridgeEnv);
  if (env === null) {
    logError("runtime:oneshot", "Bridge environment missing or invalid; skipping poll");
    return 0;
  }

  const getNow = deps.nowSeconds ?? nowUnixSeconds;
  try {
    const config = ensureConfigSnapshot(paths);
    writeExpectedChatId(paths.expectedChatFile, env.allowedChatId);
    const signal = AbortSignal.timeout(config.oneShotTimeoutSeconds * 1_000);
    const albumStager = createAlbumBatchStager();
    const bot = await createBridgeBot({
      env,
      paths,
      mode: "fallback",
      startedAt: getNow(),
      initSignal: signal,
      albumStager,
      ...(deps.apiTransformers ? { apiTransformers: deps.apiTransformers } : {}),
      ...(deps.downloadFileBytes !== undefined
        ? { downloadFileBytes: deps.downloadFileBytes }
        : {}),
    });
    const fetchUpdates = deps.fetchUpdates ?? createTelegramFetcher(bot.api);
    const plan = resolvePollOffset(paths, config.idleResetDays, getNow());
    const updates = await fetchUpdates({
      offset: plan.fetchOffset,
      timeoutSeconds: 0,
      signal,
    });
    await processUpdateBatch({
      updates,
      initialOffset: plan.initialOffset,
      paths,
      handleUpdate: (update) => bot.handleUpdate(update),
      albumStager,
      botToken: env.botToken,
      nowSeconds: getNow,
    });
    const latestConfig = resolveRuntimeConfig(paths.configOverridesFile);
    if (
      latestConfig.typingEnabled &&
      hasFreshPendingInbox(paths.inboxDir, latestConfig.typingMaxSeconds)
    ) {
      await sendTypingBestEffort(
        (chatId, action) =>
          bot.api.sendChatAction(chatId, action, undefined, signal as GrammyActionSignal),
        env.allowedChatId,
        env.botToken,
      );
    }
  } catch (error) {
    logError("runtime:oneshot", "Oneshot poll failed", error, env.botToken);
  }
  return 0;
}
