import { Bot } from "grammy";
import type { Context } from "grammy";
import { nowUnixSeconds } from "../core/time";
import { installFeatures } from "../features/install-features";
import {
  extractBotIdFromToken,
  readCachedBotInfo,
  writeCachedBotInfo,
} from "../state/bot-info-cache";
import type { CreateBridgeBotDeps } from "./types";

type GrammyInitSignal = Parameters<Bot["init"]>[0];

export async function createBridgeBot(
  deps: CreateBridgeBotDeps,
): Promise<Bot<Context>> {
  const botId = extractBotIdFromToken(deps.env.botToken);
  const cachedInfo =
    botId === null ? null : readCachedBotInfo(deps.paths.botInfoCacheFile, botId);

  const bot =
    cachedInfo !== null
      ? new Bot<Context>(deps.env.botToken, { botInfo: cachedInfo })
      : new Bot<Context>(deps.env.botToken);

  if (deps.apiTransformers && deps.apiTransformers.length > 0) {
    bot.api.config.use(...deps.apiTransformers);
  }

  if (cachedInfo === null) {
    await bot.init(deps.initSignal as GrammyInitSignal);
    if (botId !== null) {
      writeCachedBotInfo(deps.paths.botInfoCacheFile, botId, bot.botInfo);
    }
  }

  installFeatures(bot, {
    env: deps.env,
    paths: deps.paths,
    mode: deps.mode,
    startedAt: deps.startedAt ?? nowUnixSeconds(),
    requestDaemonStop: deps.requestDaemonStop ?? (() => {}),
    ...(deps.downloadFileBytes !== undefined
      ? { downloadFileBytes: deps.downloadFileBytes }
      : {}),
    ...(deps.albumStager !== undefined
      ? { albumStager: deps.albumStager }
      : {}),
  });

  return bot;
}
