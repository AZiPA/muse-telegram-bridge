import { resolveRuntimeConfig } from "../../config/load-runtime";
import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import {
  clearMediaStores,
  readMediaStoresStats,
} from "../../state/media-prune";
import {
  formatByteSize,
  formatMediaStatus,
  formatOldestAge,
} from "./format-media-status";

export { formatByteSize, formatMediaStatus, formatOldestAge };

async function handleBridgeMedia(
  commandCtx: BridgeCommandContext,
): Promise<void> {
  const { args, locale, deps, reply } = commandCtx;
  const subArg = args[0]?.toLowerCase();

  if (args.length === 0 || (args.length === 1 && subArg === "status")) {
    const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
    const stats = readMediaStoresStats(
      deps.paths.mediaDir,
      deps.paths.sentMediaDir,
    );
    await reply(formatMediaStatus(locale, config, stats));
    return;
  }

  if (args.length === 1 && subArg === "clean") {
    const result = clearMediaStores(
      deps.paths.mediaDir,
      deps.paths.sentMediaDir,
    );
    await reply(
      translateMessage(locale, "cmd.media.cleaned", {
        removedEntries: result.removedEntries,
        freedSize: formatByteSize(result.freedBytes),
      }),
    );
    return;
  }

  await reply(
    translateMessage(locale, "cmd.media.invalidUsage", {
      usage: translateMessage(locale, "cmd.media.usage"),
    }),
    { allowMdButton: false, archive: false },
  );
}

export const bridgeMediaFeature: BridgeFeature = {
  name: "bridge-media",
  order: 170,
  commands: [
    {
      name: "media",
      usageKey: "cmd.media.usage",
      descriptionKey: "cmd.media.description",
      handle: handleBridgeMedia,
    },
  ],
};
