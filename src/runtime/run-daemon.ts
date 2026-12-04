import { loadBridgeEnv } from "../config/load-env";
import { createAlbumBatchStager } from "../core/album-batch-stager";
import { logError } from "../core/logger";
import { resolveStatePaths } from "../core/paths";
import { nowUnixSeconds } from "../core/time";
import { writeExpectedChatId } from "../state/expected-chat";
import { writeDaemonHeartbeat, writeDaemonPid } from "../state/heartbeat";
import { createBridgeBot } from "./create-bot";
import { createDaemonLifecycle, deleteOwnedDaemonPid } from "./daemon-lifecycle";
import { runDaemonLoop } from "./daemon-loop";
import { ensureConfigSnapshot } from "./ensure-config";
import { createTelegramFetcher } from "./fetch-updates";
import { sleepAbortable } from "./sleep";
import { createTypingLoop } from "./typing-loop";
import type { TypingLoopHandle } from "./typing-loop";
import type { DaemonDeps } from "./types";

export async function runDaemon(deps: DaemonDeps): Promise<number> {
  const paths = resolveStatePaths(deps.bridgeRoot);
  const env = loadBridgeEnv(paths.bridgeEnv);
  if (env === null) {
    logError("runtime:daemon", "Bridge environment missing or invalid; exiting");
    return 0;
  }

  const getNow = deps.nowSeconds ?? nowUnixSeconds;
  const sleep = deps.sleep ?? sleepAbortable;
  const pid = deps.pid ?? process.pid;
  const lifecycle = createDaemonLifecycle(deps.registerSignals ?? true, deps.signal);
  let pidWritten = false;
  let typingLoop: TypingLoopHandle | undefined;
  try {
    ensureConfigSnapshot(paths);
    writeExpectedChatId(paths.expectedChatFile, env.allowedChatId);
    writeDaemonPid(paths.daemonPidFile, pid);
    pidWritten = true;
    writeDaemonHeartbeat(paths.daemonHeartbeatFile, getNow());
    const albumStager = createAlbumBatchStager();
    const bot = await createBridgeBot({
      env,
      paths,
      mode: "daemon",
      startedAt: getNow(),
      requestDaemonStop: lifecycle.requestStop,
      initSignal: lifecycle.controller.signal,
      albumStager,
      ...(deps.apiTransformers ? { apiTransformers: deps.apiTransformers } : {}),
      ...(deps.downloadFileBytes !== undefined
        ? { downloadFileBytes: deps.downloadFileBytes }
        : {}),
    });
    typingLoop = createTypingLoop({
      paths,
      chatId: env.allowedChatId,
      botToken: env.botToken,
      sendAction: (chatId, action) => bot.api.sendChatAction(chatId, action),
      signal: lifecycle.controller.signal,
    });
    await runDaemonLoop({
      paths,
      env,
      lifecycle,
      fetchUpdates: deps.fetchUpdates ?? createTelegramFetcher(bot.api),
      handleUpdate: (update) => bot.handleUpdate(update),
      albumStager,
      sleep,
      nowSeconds: getNow,
    });
    return 0;
  } catch (error) {
    if (!lifecycle.isRunning()) {
      return 0;
    }
    logError("runtime:daemon", "Daemon startup failed", error, env.botToken);
    return 1;
  } finally {
    typingLoop?.stop();
    lifecycle.dispose();
    if (pidWritten) {
      deleteOwnedDaemonPid(paths.daemonPidFile, pid);
    }
  }
}
