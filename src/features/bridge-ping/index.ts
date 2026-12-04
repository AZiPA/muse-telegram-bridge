import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { nowUnixSeconds } from "../../core/time";
import { translateMessage } from "../../i18n/translate";

async function handleBridgePing(commandCtx: BridgeCommandContext): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  const uptimeSeconds = Math.max(0, nowUnixSeconds() - deps.startedAt);
  await reply(
    translateMessage(locale, "cmd.ping.reply", {
      mode: deps.mode,
      uptimeSeconds,
    }),
  );
}

export const bridgePingFeature: BridgeFeature = {
  name: "bridge-ping",
  order: 120,
  commands: [
    {
      name: "ping",
      usageKey: "cmd.ping.usage",
      descriptionKey: "cmd.ping.desc",
      handle: handleBridgePing,
    },
  ],
};
