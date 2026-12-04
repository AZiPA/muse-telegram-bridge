import type { Transformer } from "grammy";
import type { Update } from "grammy/types";
import type { BridgeEnv } from "../config/types";
import type { AlbumBatchStager } from "../core/album-batch-stager";
import type { BridgeMode, FileBytesDownloader } from "../core/feature-contract";
import type { BridgeStatePaths } from "../core/paths";

export interface FetchUpdatesParams {
  readonly offset: number | undefined;
  readonly timeoutSeconds: number;
  readonly signal?: AbortSignal;
}

export type FetchUpdatesFn = (
  params: FetchUpdatesParams,
) => Promise<readonly Update[]>;

export type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface CreateBridgeBotDeps {
  readonly env: BridgeEnv;
  readonly paths: BridgeStatePaths;
  readonly mode: BridgeMode;
  readonly startedAt?: number;
  readonly requestDaemonStop?: () => void;
  readonly initSignal?: AbortSignal;
  readonly apiTransformers?: readonly Transformer[];
  readonly downloadFileBytes?: FileBytesDownloader;
  readonly albumStager?: AlbumBatchStager;
}

export interface ProcessBatchParams {
  readonly updates: readonly Update[];
  readonly initialOffset: number;
  readonly paths: Pick<BridgeStatePaths, "offsetFile" | "lastUpdateFile">;
  readonly handleUpdate: (update: Update) => Promise<void>;
  readonly albumStager?: AlbumBatchStager;
  readonly botToken?: string;
  readonly nowSeconds?: () => number;
}

export interface ProcessBatchResult {
  readonly processedCount: number;
  readonly nextOffset: number;
  readonly seenAny: boolean;
  readonly stoppedOnError: boolean;
}

export interface OneshotDeps {
  readonly bridgeRoot: string;
  readonly fetchUpdates?: FetchUpdatesFn;
  readonly apiTransformers?: readonly Transformer[];
  readonly downloadFileBytes?: FileBytesDownloader;
  readonly nowSeconds?: () => number;
}

export interface DaemonDeps {
  readonly bridgeRoot: string;
  readonly fetchUpdates?: FetchUpdatesFn;
  readonly sleep?: SleepFn;
  readonly apiTransformers?: readonly Transformer[];
  readonly downloadFileBytes?: FileBytesDownloader;
  readonly nowSeconds?: () => number;
  readonly signal?: AbortSignal;
  readonly registerSignals?: boolean;
  readonly pid?: number;
}
