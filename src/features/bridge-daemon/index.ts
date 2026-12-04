import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import { handleDaemonStart, handleDaemonStop } from "./handle-actions";

interface ParsedDaemonArgs {
  readonly action: "stop" | "start";
  readonly force: boolean;
}

function parseDaemonArgs(args: readonly string[]): ParsedDaemonArgs | null {
  if (args.length < 1 || args.length > 2) return null;
  const action = args[0]?.toLowerCase();
  const forceFlag = args[1];
  if (forceFlag !== undefined && forceFlag !== "--force") return null;
  if (action === "stop" || action === "start") {
    return { action, force: forceFlag === "--force" };
  }
  return null;
}

async function handleBridgeDaemon(commandCtx: BridgeCommandContext): Promise<void> {
  const parsed = parseDaemonArgs(commandCtx.args);
  if (!parsed) {
    await commandCtx.reply(
      translateMessage(commandCtx.locale, "error.invalidArgs", {
        usage: translateMessage(commandCtx.locale, "cmd.daemon.usage"),
      }),
    );
    return;
  }
  if (parsed.action === "stop") {
    await handleDaemonStop(commandCtx, parsed.force);
    return;
  }
  await handleDaemonStart(commandCtx);
}

export const bridgeDaemonFeature: BridgeFeature = {
  name: "bridge-daemon",
  order: 145,
  commands: [
    {
      name: "daemon",
      usageKey: "cmd.daemon.usage",
      descriptionKey: "cmd.daemon.desc",
      handle: handleBridgeDaemon,
    },
  ],
};
