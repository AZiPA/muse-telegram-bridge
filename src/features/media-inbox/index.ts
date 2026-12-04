import type { Context, NextFunction } from "grammy";
import { resolveRuntimeConfig } from "../../config/load-runtime";
import type { RuntimeConfig } from "../../config/types";
import type { BridgeFeature, FeatureDeps } from "../../core/feature-contract";
import { logError } from "../../core/logger";
import { nowIsoUtc, nowUnixSeconds } from "../../core/time";
import { translateMessage } from "../../i18n/translate";
import type { MessageKey, MessageParams } from "../../i18n/types";
import { readInboxRecord, writeInboxRecord } from "../../state/inbox";
import { writeInboundMediaFile } from "../../state/media-inbound";
import { sanitizeMediaFilename } from "../../state/media-paths";
import { pruneMediaStores } from "../../state/media-prune";
import type { MediaAttachment } from "../../state/media-types";
import type { InboxRecord } from "../../state/types";
import { deliverOutboundMessage } from "../reply-sender/deliver-message";
import { createTelegramTransport } from "../reply-sender/transport";
import { extractReplyTo } from "../text-inbox/extract-reply-to";
import {
  findUnclaimedInboxByMediaGroup,
  hasMessageMediaIndexForUpdate,
  mergeMediaIntoInboxRecord,
  syncAlbumMessageMediaIndices,
} from "./album-inbox";
import { writeCommittedStagedAlbum } from "./commit-staged-album";
import {
  createTelegramFileDownloader,
  downloadInboundMediaFile,
} from "./download-file";
import { extractInboundMediaDescriptor } from "./extract-media";
import { resolveMediaFileMetadata } from "./resolve-metadata";

export {
  findUnclaimedInboxByMediaGroup,
  mergeMediaIntoInboxRecord,
} from "./album-inbox";
export {
  createTelegramFileDownloader,
  downloadInboundMediaFile,
  MediaDownloadHttpError,
  MediaTooLargeError,
  TELEGRAM_FILE_DOWNLOAD_TIMEOUT_MS,
} from "./download-file";
export type {
  DownloadInboundMediaParams,
  DownloadInboundMediaResult,
  FileBytesDownloader,
} from "./download-file";
export { extractInboundMediaDescriptor } from "./extract-media";
export type { InboundMediaDescriptor } from "./extract-media";
export { resolveMediaFileMetadata } from "./resolve-metadata";
export type { ResolvedMediaMetadata } from "./resolve-metadata";

const BYTES_PER_MB = 1024 * 1024;

async function sendMediaNotice(
  ctx: Context,
  deps: FeatureDeps,
  config: RuntimeConfig,
  chatId: number,
  key: MessageKey,
  params?: MessageParams,
): Promise<void> {
  const text = translateMessage(config.locale, key, params);
  const result = await deliverOutboundMessage({
    chatId,
    text,
    config,
    transport: createTelegramTransport(ctx.api),
    allowMdButton: false,
    isRtl: config.locale === "fa",
    botToken: deps.env.botToken,
  });
  if (!result.ok) {
    logError(
      "media-inbox",
      `Failed delivering ${key} notice: ${result.error}`,
      undefined,
      deps.env.botToken,
    );
  }
}

async function sendTypingBestEffort(
  ctx: Context,
  chatId: number,
  botToken: string,
): Promise<void> {
  try {
    await ctx.api.sendChatAction(chatId, "typing");
  } catch (error) {
    logError(
      "media-inbox",
      "Failed to send typing action",
      error,
      botToken,
    );
  }
}

function pruneMediaStoresBestEffort(
  deps: FeatureDeps,
  config: RuntimeConfig,
): void {
  try {
    pruneMediaStores(deps.paths.mediaDir, deps.paths.sentMediaDir, {
      retentionHours: config.mediaRetentionHours,
      maxStorageMb: config.mediaMaxStorageMb,
      maxEntries: config.mediaMaxEntries,
    });
  } catch (error) {
    logError(
      "media-inbox",
      "Failed pruning media stores after inbound download",
      error,
      deps.env.botToken,
    );
  }
}

async function handleMediaInbox(
  ctx: Context,
  next: NextFunction,
  deps: FeatureDeps,
): Promise<void> {
  const message = ctx.message;
  if (message === undefined) {
    await next();
    return;
  }

  const descriptor = extractInboundMediaDescriptor(message);
  if (descriptor === null) {
    await next();
    return;
  }

  const from = ctx.from;
  const chat = ctx.chat;
  const updateId = ctx.update.update_id;
  if (
    typeof from?.id !== "number" ||
    typeof chat?.id !== "number" ||
    !Number.isSafeInteger(updateId) ||
    updateId <= 0
  ) {
    return;
  }

  const stager = deps.albumStager;
  const mediaGroupId = descriptor.mediaGroupId;
  const isStaged =
    stager !== undefined &&
    mediaGroupId !== undefined &&
    stager.getStagedGroup(chat.id, mediaGroupId, updateId) !== null;
  const finishStagedUpdate = (): void => {
    if (isStaged && stager !== undefined) {
      stager.markUpdateFinished(updateId);
    }
  };

  const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
  if (!config.mediaEnabled) {
    await sendMediaNotice(ctx, deps, config, chat.id, "media.disabled");
    finishStagedUpdate();
    return;
  }

  if (readInboxRecord(deps.paths.inboxDir, updateId) !== null) {
    finishStagedUpdate();
    return;
  }

  if (
    isStaged &&
    stager !== undefined &&
    mediaGroupId !== undefined &&
    stager.hasStagedMessageId(chat.id, mediaGroupId, message.message_id)
  ) {
    finishStagedUpdate();
    return;
  }

  const preExistingAlbum =
    mediaGroupId !== undefined
      ? findUnclaimedInboxByMediaGroup(
          deps.paths,
          mediaGroupId,
          chat.id,
        )
      : null;
  if (
    preExistingAlbum !== null &&
    hasMessageMediaIndexForUpdate(
      deps.paths.mediaDir,
      message.message_id,
      preExistingAlbum.telegram_update_id,
    )
  ) {
    finishStagedUpdate();
    return;
  }

  const shouldSendTyping =
    config.typingEnabled &&
    (!isStaged ||
      (stager !== undefined &&
        mediaGroupId !== undefined &&
        stager.claimTypingForGroup(chat.id, mediaGroupId)));
  if (shouldSendTyping) {
    await sendTypingBestEffort(ctx, chat.id, deps.env.botToken);
  }

  const downloader =
    deps.downloadFileBytes ?? createTelegramFileDownloader(deps.env.botToken);
  const maxDownloadBytes = config.mediaMaxDownloadMb * BYTES_PER_MB;
  const downloadResult = await downloadInboundMediaFile({
    api: ctx.api,
    downloader,
    descriptor,
    maxDownloadBytes,
    botToken: deps.env.botToken,
  });

  if (!downloadResult.ok) {
    if (downloadResult.reason === "too_large") {
      await sendMediaNotice(ctx, deps, config, chat.id, "media.tooLarge", {
        maxMb: config.mediaMaxDownloadMb,
      });
      finishStagedUpdate();
      return;
    }
    if (downloadResult.reason === "permanent_error") {
      logError(
        "media-inbox",
        `Permanent media download error for update ${updateId}: ${downloadResult.detail}`,
        undefined,
        deps.env.botToken,
      );
      await sendMediaNotice(ctx, deps, config, chat.id, "media.downloadFailed");
      finishStagedUpdate();
      return;
    }
    logError(
      "media-inbox",
      `Transient media download error for update ${updateId}`,
      downloadResult.error,
      deps.env.botToken,
    );
    if (isStaged && stager !== undefined && mediaGroupId !== undefined) {
      stager.discardGroup(chat.id, mediaGroupId);
    }
    throw downloadResult.error;
  }

  const existingAlbum =
    mediaGroupId !== undefined
      ? findUnclaimedInboxByMediaGroup(
          deps.paths,
          mediaGroupId,
          chat.id,
        )
      : null;

  if (isStaged && stager !== undefined && mediaGroupId !== undefined) {
    const slot = stager.reserveFileSlot(chat.id, mediaGroupId, existingAlbum);
    if (slot !== null) {
      const metadata = resolveMediaFileMetadata(
        descriptor,
        downloadResult.telegramFilePath,
      );
      const sanitizedFileName = sanitizeMediaFilename(
        metadata.fileName,
        slot.fileIndex,
        metadata.defaultExt,
      );
      const savedPath = writeInboundMediaFile(
        deps.paths.mediaDir,
        slot.targetUpdateId,
        sanitizedFileName,
        downloadResult.bytes,
      );
      const attachment: MediaAttachment = {
        kind: descriptor.kind,
        path: savedPath,
        file_name: metadata.fileName,
        mime_type: metadata.mimeType,
        file_size: downloadResult.bytes.byteLength,
        ...(descriptor.width !== undefined ? { width: descriptor.width } : {}),
        ...(descriptor.height !== undefined ? { height: descriptor.height } : {}),
        ...(descriptor.duration !== undefined
          ? { duration: descriptor.duration }
          : {}),
        ...(descriptor.isAnimated !== undefined
          ? { is_animated: descriptor.isAnimated }
          : {}),
      };
      const replyTo = extractReplyTo(
        message,
        config.replyToMaxChars,
        deps.paths.mediaDir,
      );
      stager.addStagedItem(
        chat.id,
        mediaGroupId,
        {
          updateId,
          messageId: message.message_id,
          userId: from.id,
          username: from.username ?? null,
          caption: descriptor.caption,
          ts: nowIsoUtc(),
          attachment,
          ...(replyTo !== undefined ? { replyTo } : {}),
        },
        (snapshot) =>
          writeCommittedStagedAlbum(
            snapshot,
            deps,
            config,
            pruneMediaStoresBestEffort,
          ),
      );
      stager.markUpdateFinished(updateId);
      return;
    }
  }

  const targetUpdateId =
    existingAlbum !== null ? existingAlbum.telegram_update_id : updateId;
  const fileIndex =
    existingAlbum !== null ? (existingAlbum.media?.length ?? 0) + 1 : 1;

  const metadata = resolveMediaFileMetadata(
    descriptor,
    downloadResult.telegramFilePath,
  );
  const sanitizedFileName = sanitizeMediaFilename(
    metadata.fileName,
    fileIndex,
    metadata.defaultExt,
  );
  const savedPath = writeInboundMediaFile(
    deps.paths.mediaDir,
    targetUpdateId,
    sanitizedFileName,
    downloadResult.bytes,
  );

  const attachment: MediaAttachment = {
    kind: descriptor.kind,
    path: savedPath,
    file_name: metadata.fileName,
    mime_type: metadata.mimeType,
    file_size: downloadResult.bytes.byteLength,
    ...(descriptor.width !== undefined ? { width: descriptor.width } : {}),
    ...(descriptor.height !== undefined ? { height: descriptor.height } : {}),
    ...(descriptor.duration !== undefined
      ? { duration: descriptor.duration }
      : {}),
    ...(descriptor.isAnimated !== undefined
      ? { is_animated: descriptor.isAnimated }
      : {}),
  };

  let persistedRecord: InboxRecord;
  if (existingAlbum !== null) {
    persistedRecord = mergeMediaIntoInboxRecord(
      deps.paths.inboxDir,
      existingAlbum,
      attachment,
      descriptor.caption,
    );
  } else {
    const replyTo = extractReplyTo(
      message,
      config.replyToMaxChars,
      deps.paths.mediaDir,
    );
    persistedRecord = {
      id: updateId,
      telegram_update_id: updateId,
      chat_id: chat.id,
      user_id: from.id,
      username: from.username ?? null,
      text: descriptor.caption,
      ts: nowIsoUtc(),
      message_id: message.message_id,
      ...(replyTo !== undefined ? { reply_to: replyTo } : {}),
      media: [attachment],
      ...(descriptor.mediaGroupId !== undefined
        ? { media_group_id: descriptor.mediaGroupId }
        : {}),
    };
    writeInboxRecord(deps.paths.inboxDir, persistedRecord);
  }

  try {
    syncAlbumMessageMediaIndices(
      deps.paths.mediaDir,
      targetUpdateId,
      persistedRecord.message_id,
      message.message_id,
      persistedRecord.media ?? [attachment],
      nowUnixSeconds(),
    );
  } catch (error) {
    logError(
      "media-inbox",
      `Failed writing by-message media index for message ${message.message_id}`,
      error,
      deps.env.botToken,
    );
  }

  pruneMediaStoresBestEffort(deps, config);
}

export const mediaInboxFeature: BridgeFeature = {
  name: "media-inbox",
  order: 850,
  registerMiddleware(bot, deps) {
    bot.use(async (ctx, next) => {
      await handleMediaInbox(ctx, next, deps);
    });
  },
};
