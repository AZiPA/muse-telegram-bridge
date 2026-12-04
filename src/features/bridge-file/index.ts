import type { BridgeFeature } from "../../core/feature-contract";
import { handleBridgeFileCallback } from "./handle-callback";
import { handleBridgeFileCommand } from "./handle-command";

export const bridgeFileFeature: BridgeFeature = {
  name: "bridge-file",
  order: 168,
  commands: [
    {
      name: "file",
      usageKey: "cmd.file.usage",
      descriptionKey: "cmd.file.description",
      handle: handleBridgeFileCommand,
    },
  ],
  registerMiddleware(bot, deps) {
    bot.use(async (ctx, next) => {
      await handleBridgeFileCallback(ctx, next, deps);
    });
  },
};
