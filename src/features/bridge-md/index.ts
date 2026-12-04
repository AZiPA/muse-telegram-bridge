import type { BridgeFeature } from "../../core/feature-contract";
import { handleBridgeMdCallback } from "./handle-callback";
import { handleBridgeMdCommand } from "./handle-command";

export { sanitizeMarkdownFilename } from "./sanitize-filename";

export const bridgeMdFeature: BridgeFeature = {
  name: "bridge-md",
  order: 165,
  commands: [
    {
      name: "md",
      usageKey: "cmd.md.usage",
      descriptionKey: "cmd.md.desc",
      handle: handleBridgeMdCommand,
    },
  ],
  registerMiddleware(bot, deps) {
    bot.use(async (ctx, next) => {
      await handleBridgeMdCallback(ctx, next, deps);
    });
  },
};
