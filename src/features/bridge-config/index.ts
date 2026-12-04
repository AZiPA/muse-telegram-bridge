import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import { handleConfigGet, handleConfigList } from "./handle-read";
import { handleConfigReset } from "./handle-reset";
import { handleConfigSet } from "./handle-set";

async function handleInvalidConfigArgs(commandCtx: BridgeCommandContext): Promise<void> {
  await commandCtx.reply(
    translateMessage(commandCtx.locale, "error.invalidArgs", {
      usage: translateMessage(commandCtx.locale, "cmd.config.usage"),
    }),
  );
}

async function handleBridgeConfig(commandCtx: BridgeCommandContext): Promise<void> {
  const { args } = commandCtx;
  const action = args[0]?.toLowerCase();
  if (action === "list" && args.length === 1) {
    await handleConfigList(commandCtx);
    return;
  }
  if (action === "get" && args.length === 2 && args[1] !== undefined) {
    await handleConfigGet(commandCtx, args[1]);
    return;
  }
  if (
    action === "set" &&
    args[1] !== undefined &&
    args[2] !== undefined &&
    (args.length === 3 || (args.length === 4 && args[3] === "--force"))
  ) {
    await handleConfigSet(commandCtx, args[1], args[2], args[3] === "--force");
    return;
  }
  if (
    action === "reset" &&
    args[1] !== undefined &&
    (args.length === 2 || (args.length === 3 && args[2] === "--force"))
  ) {
    await handleConfigReset(commandCtx, args[1], args[2] === "--force");
    return;
  }
  await handleInvalidConfigArgs(commandCtx);
}

export const bridgeConfigFeature: BridgeFeature = {
  name: "bridge-config",
  order: 150,
  commands: [
    {
      name: "config",
      usageKey: "cmd.config.usage",
      descriptionKey: "cmd.config.desc",
      handle: handleBridgeConfig,
    },
  ],
};
