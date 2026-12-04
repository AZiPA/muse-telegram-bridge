import type { LocaleCode } from "../i18n/types";

export interface BridgeEnv {
  readonly botToken: string;
  readonly allowedUserId: number;
  readonly allowedChatId: number;
}

export interface RuntimeConfig {
  readonly locale: LocaleCode;
  readonly fallbackEnabled: boolean;
  readonly daemonDesired: boolean;
  readonly pollTimeoutSeconds: number;
  readonly oneShotTimeoutSeconds: number;
  readonly daemonWakeCooldownSeconds: number;
  readonly daemonStaleHeartbeatSeconds: number;
  readonly idleResetDays: number;
  readonly maxChunkLength: number;
  readonly typingEnabled: boolean;
  readonly typingMaxSeconds: number;
  readonly replyToMaxChars: number;
  readonly richMessagesEnabled: boolean;
  readonly richMessageMaxChars: number;
  readonly mdButtonEnabled: boolean;
  readonly mdButtonMinChars: number;
  readonly sentArchiveMaxEntries: number;
  readonly sequentialWake: boolean;
  readonly claimTtlSeconds: number;
  readonly mediaEnabled: boolean;
  readonly mediaMaxDownloadMb: number;
  readonly mediaRetentionHours: number;
  readonly mediaMaxStorageMb: number;
  readonly mediaMaxEntries: number;
  readonly mediaGroupWindowMs: number;
  readonly fileButtonEnabled: boolean;
}

export type ConfigKey = keyof RuntimeConfig;

export type ConfigOverrides = Partial<RuntimeConfig>;

export type ConfigErrorCode =
  | "unknown_key"
  | "invalid_type"
  | "out_of_range"
  | "lockout_blocked";

export type ConfigValidationResult<T = RuntimeConfig[ConfigKey]> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ConfigErrorCode; readonly reason: string };

export interface SaveConfigOptions {
  readonly force?: boolean;
}

export type ConfigSaveResult =
  | {
      readonly ok: true;
      readonly config: RuntimeConfig;
      readonly overrides: ConfigOverrides;
    }
  | { readonly ok: false; readonly error: ConfigErrorCode; readonly reason: string };
