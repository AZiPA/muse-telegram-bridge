import type { LocaleCode } from "../i18n/types";
import type { ConfigKey } from "./types";

export type ConfigKeyMeta =
  | { readonly kind: "enum"; readonly allowed: readonly LocaleCode[] }
  | { readonly kind: "boolean" }
  | { readonly kind: "integer"; readonly min: number; readonly max: number };

export const CONFIG_SCHEMA: Readonly<Record<ConfigKey, ConfigKeyMeta>> =
  Object.freeze({
    locale: { kind: "enum", allowed: ["en", "fa"] as const },
    fallbackEnabled: { kind: "boolean" },
    daemonDesired: { kind: "boolean" },
    pollTimeoutSeconds: { kind: "integer", min: 5, max: 50 },
    oneShotTimeoutSeconds: { kind: "integer", min: 3, max: 11 },
    daemonWakeCooldownSeconds: { kind: "integer", min: 60, max: 3600 },
    daemonStaleHeartbeatSeconds: { kind: "integer", min: 30, max: 600 },
    idleResetDays: { kind: "integer", min: 1, max: 14 },
    maxChunkLength: { kind: "integer", min: 256, max: 4096 },
    typingEnabled: { kind: "boolean" },
    typingMaxSeconds: { kind: "integer", min: 10, max: 900 },
    replyToMaxChars: { kind: "integer", min: 100, max: 4096 },
    richMessagesEnabled: { kind: "boolean" },
    richMessageMaxChars: { kind: "integer", min: 4096, max: 32768 },
    mdButtonEnabled: { kind: "boolean" },
    mdButtonMinChars: { kind: "integer", min: 0, max: 32768 },
    sentArchiveMaxEntries: { kind: "integer", min: 20, max: 2000 },
    sequentialWake: { kind: "boolean" },
    claimTtlSeconds: { kind: "integer", min: 120, max: 900 },
    mediaEnabled: { kind: "boolean" },
    mediaMaxDownloadMb: { kind: "integer", min: 1, max: 20 },
    mediaRetentionHours: { kind: "integer", min: 1, max: 720 },
    mediaMaxStorageMb: { kind: "integer", min: 50, max: 10240 },
    mediaMaxEntries: { kind: "integer", min: 10, max: 2000 },
    mediaGroupWindowMs: { kind: "integer", min: 200, max: 5000 },
    fileButtonEnabled: { kind: "boolean" },
  });

export const CONFIG_KEYS: readonly ConfigKey[] = Object.freeze(
  Object.keys(CONFIG_SCHEMA) as ConfigKey[],
);

export function isConfigKey(key: string): key is ConfigKey {
  return Object.prototype.hasOwnProperty.call(CONFIG_SCHEMA, key);
}
