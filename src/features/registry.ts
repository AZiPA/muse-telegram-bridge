import type { BridgeFeature } from "../core/feature-contract";
import { allowlistFeature } from "./allowlist";
import { bridgeConfigFeature } from "./bridge-config";
import { bridgeDaemonFeature } from "./bridge-daemon";
import { bridgeFallbackFeature } from "./bridge-fallback";
import { bridgeFileFeature } from "./bridge-file";
import { bridgeHelpFeature } from "./bridge-help";
import { bridgeLangFeature } from "./bridge-lang";
import { bridgeLogsFeature } from "./bridge-logs";
import { bridgeMdFeature } from "./bridge-md";
import { bridgeMediaFeature } from "./bridge-media";
import { bridgePingFeature } from "./bridge-ping";
import { bridgeQueueFeature } from "./bridge-queue";
import { bridgeRouterFeature } from "./bridge-router";
import { bridgeStatusFeature } from "./bridge-status";
import { mediaInboxFeature } from "./media-inbox";
import { textInboxFeature } from "./text-inbox";

export const BRIDGE_FEATURES: readonly BridgeFeature[] = Object.freeze([
  allowlistFeature,
  bridgeRouterFeature,
  bridgeHelpFeature,
  bridgePingFeature,
  bridgeStatusFeature,
  bridgeFallbackFeature,
  bridgeLangFeature,
  bridgeDaemonFeature,
  bridgeConfigFeature,
  bridgeLogsFeature,
  bridgeQueueFeature,
  bridgeMdFeature,
  bridgeFileFeature,
  bridgeMediaFeature,
  mediaInboxFeature,
  textInboxFeature,
]);
