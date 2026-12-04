import type { BridgeFeature } from "../../core/feature-contract";

export const allowlistFeature: BridgeFeature = {
  name: "allowlist",
  order: 10,
  registerMiddleware(bot, deps) {
    bot.use(async (ctx, next) => {
      if (
        ctx.from?.id !== deps.env.allowedUserId ||
        ctx.chat?.id !== deps.env.allowedChatId
      ) {
        return;
      }
      await next();
    });
  },
};
