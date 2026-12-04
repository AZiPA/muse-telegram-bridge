import { resolveRuntimeConfig } from "../../config/load-runtime";
import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import { readQueueDetails } from "../../state/queue-details";
import { formatBridgeRichReply } from "../bridge-router/format-rich-reply";
import { formatQueueSummary } from "./format-queue";
import { handleQueueRetry } from "./handle-retry";

async function handleBridgeQueue(commandCtx: BridgeCommandContext): Promise<void> {
  const { args, locale, deps, reply } = commandCtx;
  if (args.length === 0) {
    const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
    const details = readQueueDetails(deps.paths);
    const measureLength = config.richMessagesEnabled
      ? (candidate: string) => formatBridgeRichReply(candidate).length
      : undefined;
    await reply(
      formatQueueSummary(locale, details, config.maxChunkLength, measureLength),
    );
    return;
  }
  if (args.length === 2 && args[0]?.toLowerCase() === "retry") {
    await handleQueueRetry(commandCtx, args[1] ?? "");
    return;
  }
  await reply(
    translateMessage(locale, "error.invalidArgs", {
      usage: translateMessage(locale, "cmd.queue.usage"),
    }),
  );
}

export const bridgeQueueFeature: BridgeFeature = {
  name: "bridge-queue",
  order: 160,
  commands: [
    {
      name: "queue",
      usageKey: "cmd.queue.usage",
      descriptionKey: "cmd.queue.desc",
      handle: handleBridgeQueue,
    },
  ],
};
