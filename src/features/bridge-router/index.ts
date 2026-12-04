import type { Context, NextFunction } from "grammy";
import { resolveRuntimeConfig } from "../../config/load-runtime";
import type { BridgeFeature, FeatureDeps } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import { createBridgeReply } from "./create-reply";
import { parseBridgeInvocation } from "./parse-invocation";

export { formatBridgeRichReply } from "./format-rich-reply";
export { parseBridgeInvocation } from "./parse-invocation";
export type { ParsedBridgeInvocation } from "./parse-invocation";

async function handleBridgeRoute(
  ctx: Context,
  next: NextFunction,
  deps: FeatureDeps,
): Promise<void> {
  const message = ctx.message;
  const rawText = message?.text;
  if (message === undefined || typeof rawText !== "string") {
    await next();
    return;
  }
  const parsed = parseBridgeInvocation(rawText, ctx.me.username);
  if (!parsed) {
    await next();
    return;
  }
  const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
  const locale = config.locale;
  const chatId = message.chat.id;
  const reply = createBridgeReply(chatId, ctx.api, deps);
  const targetName = parsed.subcommand ?? "help";
  const matched = deps
    .getRegisteredCommands()
    .find((command) => command.name.toLowerCase() === targetName);
  if (!matched) {
    await reply(translateMessage(locale, "cmd.unknown", { subcommand: targetName }));
    return;
  }
  await matched.handle({
    args: parsed.args,
    rawText,
    locale,
    chatId,
    api: ctx.api,
    ...(message.reply_to_message !== undefined
      ? { replyToMessage: message.reply_to_message }
      : {}),
    deps,
    reply,
  });
}

export const bridgeRouterFeature: BridgeFeature = {
  name: "bridge-router",
  order: 100,
  registerMiddleware(bot, deps) {
    bot.use(async (ctx, next) => {
      await handleBridgeRoute(ctx, next, deps);
    });
  },
};
