import type { Api, Bot, Context } from "grammy";
import type { Message } from "grammy/types";
import type { BridgeEnv } from "../config/types";
import type { LocaleCode, MessageKey } from "../i18n/types";
import type { AlbumBatchStager } from "./album-batch-stager";
import type { BridgeStatePaths } from "./paths";

export type BridgeMode = "daemon" | "fallback";

export type FileBytesDownloader = (
  filePath: string,
  maxBytes: number,
  signal?: AbortSignal,
) => Promise<Uint8Array>;

export interface FeatureDeps {
  readonly env: BridgeEnv;
  readonly paths: BridgeStatePaths;
  readonly mode: BridgeMode;
  readonly startedAt: number;
  readonly requestDaemonStop: () => void;
  readonly getRegisteredCommands: () => readonly BridgeSubcommand[];
  readonly downloadFileBytes?: FileBytesDownloader;
  readonly albumStager?: AlbumBatchStager;
}

export interface BridgeReplyOptions {
  readonly locale?: LocaleCode;
  readonly allowMdButton?: boolean;
  readonly archive?: boolean;
}

export interface BridgeCommandContext {
  readonly args: readonly string[];
  readonly rawText: string;
  readonly locale: LocaleCode;
  readonly chatId: number;
  readonly api: Api;
  readonly replyToMessage?: Message;
  readonly deps: FeatureDeps;
  readonly reply: (text: string, options?: BridgeReplyOptions) => Promise<void>;
}

export interface BridgeSubcommand {
  readonly name: string;
  readonly usageKey: MessageKey;
  readonly descriptionKey: MessageKey;
  readonly handle: (commandCtx: BridgeCommandContext) => Promise<void> | void;
}

export interface BridgeFeature {
  readonly name: string;
  readonly order: number;
  readonly commands?: readonly BridgeSubcommand[];
  readonly registerMiddleware?: (bot: Bot<Context>, deps: FeatureDeps) => void;
}
