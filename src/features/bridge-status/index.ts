import { resolveRuntimeConfig } from "../../config/load-runtime";
import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { nowUnixSeconds } from "../../core/time";
import { readDaemonStatus } from "../../state/heartbeat";
import { readQueueSnapshot } from "../../state/queue-snapshot";
import { formatBridgeStatus } from "./format-status";

async function handleBridgeStatus(commandCtx: BridgeCommandContext): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
  const daemon = readDaemonStatus(deps.paths);
  const queue = readQueueSnapshot(deps.paths);
  const text = formatBridgeStatus(
    locale,
    deps.mode,
    config,
    daemon,
    queue,
    nowUnixSeconds(),
  );
  await reply(text);
}

export const bridgeStatusFeature: BridgeFeature = {
  name: "bridge-status",
  order: 130,
  commands: [
    {
      name: "status",
      usageKey: "cmd.status.usage",
      descriptionKey: "cmd.status.desc",
      handle: handleBridgeStatus,
    },
  ],
};
