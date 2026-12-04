import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Bot } from "grammy";
import type { Context } from "grammy";
import type { BridgeEnv } from "../config/types";
import type { AlbumBatchStager } from "../core/album-batch-stager";
import type {
  BridgeMode,
  FileBytesDownloader,
} from "../core/feature-contract";
import { resolveStatePaths } from "../core/paths";
import type { BridgeStatePaths } from "../core/paths";
import { nowUnixSeconds } from "../core/time";
import type { InstallFeaturesDeps } from "./install-features";
import { createOfflineApiTransformer, createTestBotInfo } from "./test-fixtures";
import type {
  AnsweredCallback,
  ApiCallRecord,
  MockGetFileResolver,
  MockTelegramFileEntry,
  SentChatAction,
  SentDocument,
  SentMediaGroup,
  SentMediaGroupItem,
  SentMediaItem,
  SentMessage,
  SentReaction,
  SentRichMessage,
  SingleMediaMethod,
} from "./test-fixtures";

export {
  createAlbumPhotoUpdates,
  createAnimationUpdate,
  createAudioUpdate,
  createCallbackQueryUpdate,
  createDocumentUpdate,
  createPhotoUpdate,
  createStickerUpdate,
  createTestBotInfo,
  createTextUpdate,
  createVideoNoteUpdate,
  createVideoUpdate,
  createVoiceUpdate,
} from "./test-fixtures";
export type {
  AnimationUpdateOverrides,
  AnsweredCallback,
  ApiCallRecord,
  AudioUpdateOverrides,
  CallbackQueryUpdateOverrides,
  DocumentUpdateOverrides,
  MediaUpdateBaseOverrides,
  MockGetFileResolver,
  MockTelegramFileEntry,
  PhotoUpdateOverrides,
  SentChatAction,
  SentDocument,
  SentMediaGroup,
  SentMediaGroupItem,
  SentMediaItem,
  SentMessage,
  SentReaction,
  SentRichMessage,
  SingleMediaMethod,
  StickerUpdateOverrides,
  TextUpdateOverrides,
  VideoNoteUpdateOverrides,
  VideoUpdateOverrides,
  VoiceUpdateOverrides,
} from "./test-fixtures";

export interface DownloadedFileCall {
  readonly filePath: string;
  readonly maxBytes: number;
}

export interface TestHarnessOptions {
  readonly mode?: BridgeMode;
  readonly startedAt?: number;
  readonly botUsername?: string;
  readonly allowedUserId?: number;
  readonly allowedChatId?: number;
  readonly mockFiles?: Readonly<Record<string, MockTelegramFileEntry>>;
  readonly onGetFile?: MockGetFileResolver;
  readonly downloadFileBytes?: FileBytesDownloader;
  readonly albumStager?: AlbumBatchStager;
  readonly onSendMessage?: (message: SentMessage) => void;
  readonly onSendRichMessage?: (message: SentRichMessage) => void;
  readonly onSendDocument?: (doc: SentDocument) => void;
  readonly onSendPhoto?: (item: SentMediaItem) => void;
  readonly onSendVideo?: (item: SentMediaItem) => void;
  readonly onSendAudio?: (item: SentMediaItem) => void;
  readonly onSendVoice?: (item: SentMediaItem) => void;
  readonly onSendMediaGroup?: (group: SentMediaGroup) => void;
  readonly onAnswerCallbackQuery?: (callback: AnsweredCallback) => void;
  readonly onSendChatAction?: (action: SentChatAction) => void;
  readonly onSetMessageReaction?: (reaction: SentReaction) => void;
  readonly onDaemonStop?: () => void;
}

export interface FeatureTestHarness {
  readonly bot: Bot<Context>;
  readonly deps: InstallFeaturesDeps;
  readonly paths: BridgeStatePaths;
  readonly env: BridgeEnv;
  readonly apiCalls: ApiCallRecord[];
  readonly sent: SentMessage[];
  readonly sentMessages: SentMessage[];
  readonly sentRichMessages: SentRichMessage[];
  readonly sentDocuments: SentDocument[];
  readonly sentPhotos: SentMediaItem[];
  readonly sentVideos: SentMediaItem[];
  readonly sentAudios: SentMediaItem[];
  readonly sentVoices: SentMediaItem[];
  readonly sentMediaGroups: SentMediaGroup[];
  readonly answeredCallbacks: AnsweredCallback[];
  readonly chatActions: SentChatAction[];
  readonly reactions: SentReaction[];
  readonly getFileCalls: string[];
  readonly downloadCalls: DownloadedFileCall[];
  readonly getDaemonStopCalls: () => number;
  readonly cleanup: () => void;
}

export function createFeatureTestHarness(
  options?: TestHarnessOptions,
): FeatureTestHarness {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-feature-test-"));
  const paths = resolveStatePaths(tempDir);
  const env: BridgeEnv = {
    botToken: "123456:OFFLINE_TEST_TOKEN",
    allowedUserId: options?.allowedUserId ?? 7001,
    allowedChatId: options?.allowedChatId ?? 7001,
  };
  const apiCalls: ApiCallRecord[] = [];
  const sent: SentMessage[] = [];
  const sentRichMessages: SentRichMessage[] = [];
  const sentDocuments: SentDocument[] = [];
  const sentPhotos: SentMediaItem[] = [];
  const sentVideos: SentMediaItem[] = [];
  const sentAudios: SentMediaItem[] = [];
  const sentVoices: SentMediaItem[] = [];
  const sentMediaGroups: SentMediaGroup[] = [];
  const answeredCallbacks: AnsweredCallback[] = [];
  const chatActions: SentChatAction[] = [];
  const reactions: SentReaction[] = [];
  const getFileCalls: string[] = [];
  const downloadCalls: DownloadedFileCall[] = [];
  let daemonStopCalls = 0;

  const defaultDownloader: FileBytesDownloader = async (filePath) =>
    new TextEncoder().encode(`mock-media:${filePath}`);
  const innerDownloader = options?.downloadFileBytes ?? defaultDownloader;
  const wrappedDownloader: FileBytesDownloader = async (
    filePath,
    maxBytes,
    signal,
  ) => {
    downloadCalls.push({ filePath, maxBytes });
    return innerDownloader(filePath, maxBytes, signal);
  };

  const bot = new Bot<Context>(env.botToken, {
    botInfo: createTestBotInfo(options?.botUsername),
  });
  bot.api.config.use(
    createOfflineApiTransformer({
      apiCalls,
      sent,
      sentRichMessages,
      sentDocuments,
      sentPhotos,
      sentVideos,
      sentAudios,
      sentVoices,
      sentMediaGroups,
      answeredCallbacks,
      chatActions,
      reactions,
      getFileCalls,
      mockFiles: options?.mockFiles,
      onGetFile: options?.onGetFile,
      onSendMessage: options?.onSendMessage,
      onSendRichMessage: options?.onSendRichMessage,
      onSendDocument: options?.onSendDocument,
      onSendPhoto: options?.onSendPhoto,
      onSendVideo: options?.onSendVideo,
      onSendAudio: options?.onSendAudio,
      onSendVoice: options?.onSendVoice,
      onSendMediaGroup: options?.onSendMediaGroup,
      onAnswerCallbackQuery: options?.onAnswerCallbackQuery,
      onSendChatAction: options?.onSendChatAction,
      onSetMessageReaction: options?.onSetMessageReaction,
    }),
  );
  const deps: InstallFeaturesDeps = {
    env,
    paths,
    mode: options?.mode ?? "daemon",
    startedAt: options?.startedAt ?? nowUnixSeconds(),
    requestDaemonStop: () => {
      daemonStopCalls += 1;
      options?.onDaemonStop?.();
    },
    downloadFileBytes: wrappedDownloader,
    ...(options?.albumStager !== undefined
      ? { albumStager: options.albumStager }
      : {}),
  };
  return {
    bot,
    deps,
    paths,
    env,
    apiCalls,
    sent,
    sentMessages: sent,
    sentRichMessages,
    sentDocuments,
    sentPhotos,
    sentVideos,
    sentAudios,
    sentVoices,
    sentMediaGroups,
    answeredCallbacks,
    chatActions,
    reactions,
    getFileCalls,
    downloadCalls,
    getDaemonStopCalls: () => daemonStopCalls,
    cleanup: () => fs.rmSync(tempDir, { recursive: true, force: true }),
  };
}
