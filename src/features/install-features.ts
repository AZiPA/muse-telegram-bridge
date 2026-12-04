import type { Bot, Context } from "grammy";
import type {
  BridgeFeature,
  BridgeSubcommand,
  FeatureDeps,
} from "../core/feature-contract";
import { BRIDGE_FEATURES } from "./registry";

export type InstallFeaturesDeps = Omit<FeatureDeps, "getRegisteredCommands"> & {
  readonly getRegisteredCommands?: () => readonly BridgeSubcommand[];
};

export function installFeatures(
  bot: Bot<Context>,
  deps: InstallFeaturesDeps,
  features: readonly BridgeFeature[] = BRIDGE_FEATURES,
): readonly BridgeSubcommand[] {
  const sorted = [...features].sort(
    (a, b) => a.order - b.order || a.name.localeCompare(b.name),
  );
  const seenFeatures = new Set<string>();
  const seenCommands = new Set<string>();
  const commands: BridgeSubcommand[] = [];

  for (const feature of sorted) {
    if (seenFeatures.has(feature.name)) {
      throw new Error(`Duplicate bridge feature: ${feature.name}`);
    }
    seenFeatures.add(feature.name);
    for (const command of feature.commands ?? []) {
      const normalized = command.name.toLowerCase();
      if (seenCommands.has(normalized)) {
        throw new Error(`Duplicate bridge subcommand: ${command.name}`);
      }
      seenCommands.add(normalized);
      commands.push(command);
    }
  }

  const registeredCommands: readonly BridgeSubcommand[] = Object.freeze(commands);
  const resolvedDeps: FeatureDeps = {
    env: deps.env,
    paths: deps.paths,
    mode: deps.mode,
    startedAt: deps.startedAt,
    requestDaemonStop: deps.requestDaemonStop,
    getRegisteredCommands: () => registeredCommands,
    ...(deps.downloadFileBytes !== undefined
      ? { downloadFileBytes: deps.downloadFileBytes }
      : {}),
    ...(deps.albumStager !== undefined
      ? { albumStager: deps.albumStager }
      : {}),
  };

  for (const feature of sorted) {
    feature.registerMiddleware?.(bot, resolvedDeps);
  }
  return registeredCommands;
}
