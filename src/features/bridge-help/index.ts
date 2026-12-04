import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";

async function handleBridgeHelp(commandCtx: BridgeCommandContext): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  const lines = [translateMessage(locale, "cmd.help.header")];
  for (const command of deps.getRegisteredCommands()) {
    lines.push(
      translateMessage(locale, "cmd.help.line", {
        usage: translateMessage(locale, command.usageKey),
        description: translateMessage(locale, command.descriptionKey),
      }),
    );
  }
  await reply(lines.join("\n"));
}

export const bridgeHelpFeature: BridgeFeature = {
  name: "bridge-help",
  order: 110,
  commands: [
    {
      name: "help",
      usageKey: "cmd.help.usage",
      descriptionKey: "cmd.help.desc",
      handle: handleBridgeHelp,
    },
  ],
};
