import path from "node:path";
import { InputFile } from "grammy";
import type { InputRichMessage, InputRichMessageMedia } from "grammy/types";
import type { RuntimeConfig } from "../../config";
import { redactSecrets } from "../../core";
import { translateMessage } from "../../i18n";
import type { MediaKind, SentMediaFileInput } from "../../state";
import { archiveSentMediaBestEffort } from "./archive-sent-media";
import type { SentMediaArchiveConfig } from "./archive-sent-media";
import { classifyTelegramError } from "./classify-error";
import { countUnicodeChars } from "./count-chars";
import {
  deliverOutboundMessage,
  persistSentArchiveBestEffort,
} from "./deliver-message";
import type {
  DeliverOutboundFailureResult,
  DeliverOutboundMessageResult,
  DeliveryArchiveOptions,
} from "./deliver-message";
import { detectRtlText } from "./detect-rtl";
import { buildActionReplyMarkup, shouldAttachMdButton } from "./md-button";
import {
  callWithDeadlineRetry,
  createDeliveryDeadline,
  DEFAULT_DELIVERY_DEADLINE_MS,
  getRemainingDeadlineMs,
} from "./retry-call";
import type { DeliveryDeadline } from "./retry-call";
import { sendFilesAsDocumentAlbums } from "./send-document-albums";
import type { SendDocumentAlbumGroupFn } from "./send-document-albums";
import type { DeliveryTransport } from "./transport";
import type { SleepFn } from "./types";
import { MAX_TELEGRAM_PHOTO_BYTES } from "./validate-outbound-file";
import type { ValidatedOutboundFile } from "./validate-outbound-file";

export type RichEmbedMediaType =
  | "photo"
  | "video"
  | "animation"
  | "audio"
  | "voice_note"
  | "document";

export interface EmbeddedRichFile {
  readonly id: string;
  readonly file: ValidatedOutboundFile;
}

export interface DeliverEmbeddedRichParams {
  readonly chatId: number;
  readonly text: string;
  readonly embeds: readonly EmbeddedRichFile[];
  readonly config: Pick<
    RuntimeConfig,
    | "locale"
    | "maxChunkLength"
    | "richMessagesEnabled"
    | "richMessageMaxChars"
    | "mdButtonEnabled"
    | "mdButtonMinChars"
    | "fileButtonEnabled"
  >;
  readonly transport: DeliveryTransport;
  readonly sleep?: SleepFn;
  readonly now?: () => number;
  readonly deliveryDeadlineMs?: number;
  readonly deadline?: DeliveryDeadline;
  readonly allowMdButton?: boolean;
  readonly isRtl?: boolean;
  readonly filename?: string;
  readonly caption?: string;
  readonly mdButtonLabel?: string;
  readonly fileButtonLabel?: string;
  readonly archive?: DeliveryArchiveOptions;
  readonly sentMediaArchive?: SentMediaArchiveConfig;
  readonly botToken?: string;
}

const TG_EMBED_LINK_PATTERN =
  /tg:\/\/(photo|video|document|audio|animation|voice_note|voice)\?id=([A-Za-z0-9_-]{1,64})(?![A-Za-z0-9_-])/gi;

function sleepDefault(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatRedactedError(error: unknown, botToken?: string): string {
  const detail = error instanceof Error ? error.message : String(error);
  return redactSecrets(detail, botToken);
}

function buildFailureResult(
  error: unknown,
  botToken?: string,
  sentMessageIds?: readonly number[],
): DeliverOutboundFailureResult {
  return {
    ok: false,
    error: formatRedactedError(error, botToken),
    ...(sentMessageIds !== undefined && sentMessageIds.length > 0
      ? { sent_message_ids: sentMessageIds }
      : {}),
  };
}

function extractTelegramMediaSchemes(markdown: string): ReadonlyMap<string, string> {
  const schemes = new Map<string, string>();
  const pattern = new RegExp(TG_EMBED_LINK_PATTERN.source, TG_EMBED_LINK_PATTERN.flags);
  let match: RegExpExecArray | null = pattern.exec(markdown);
  while (match !== null) {
    const scheme = match[1]?.toLowerCase();
    const id = match[2];
    if (scheme !== undefined && id !== undefined && !schemes.has(id)) {
      schemes.set(id, scheme);
    }
    match = pattern.exec(markdown);
  }
  return schemes;
}

export function resolveEmbedMediaType(
  id: string,
  file: ValidatedOutboundFile,
  markdownSchemes: ReadonlyMap<string, string>,
): RichEmbedMediaType {
  const scheme = markdownSchemes.get(id);
  const ext = path.extname(file.fileName).toLowerCase();

  if (scheme === "photo") {
    return file.fileSize > MAX_TELEGRAM_PHOTO_BYTES ? "document" : "photo";
  }
  if (scheme === "video") {
    return ext === ".gif" ? "animation" : "video";
  }
  if (scheme === "animation") {
    return "animation";
  }
  if (scheme === "audio") {
    return file.inferredKind === "voice" ? "voice_note" : "audio";
  }
  if (scheme === "voice" || scheme === "voice_note") {
    return "voice_note";
  }
  if (scheme === "document") {
    return "document";
  }

  switch (file.inferredKind) {
    case "photo":
      return file.fileSize > MAX_TELEGRAM_PHOTO_BYTES ? "document" : "photo";
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "voice":
      return "voice_note";
    case "document":
      return "document";
  }
}

function buildInputRichMediaEntry(
  id: string,
  mediaType: RichEmbedMediaType,
  file: ValidatedOutboundFile,
): InputRichMessageMedia {
  const inputFile = new InputFile(file.bytes, file.fileName);
  switch (mediaType) {
    case "photo":
      return { id, media: { type: "photo", media: inputFile } };
    case "video":
      return { id, media: { type: "video", media: inputFile } };
    case "animation":
      return { id, media: { type: "animation", media: inputFile } };
    case "audio":
      return { id, media: { type: "audio", media: inputFile } };
    case "voice_note":
      return { id, media: { type: "voice_note", media: inputFile } };
    case "document":
      return { id, media: { type: "document", media: inputFile } };
  }
}

function toArchiveMediaKind(mediaType: RichEmbedMediaType): MediaKind {
  return mediaType === "voice_note" ? "voice" : mediaType;
}

export function buildEmbeddedRichMedia(
  markdown: string,
  embeds: readonly EmbeddedRichFile[],
): InputRichMessageMedia[] {
  const schemes = extractTelegramMediaSchemes(markdown);
  return embeds.map((embed) => {
    const mediaType = resolveEmbedMediaType(embed.id, embed.file, schemes);
    return buildInputRichMediaEntry(embed.id, mediaType, embed.file);
  });
}

function buildArchiveFileInputs(
  markdown: string,
  embeds: readonly EmbeddedRichFile[],
): SentMediaFileInput[] {
  const schemes = extractTelegramMediaSchemes(markdown);
  return embeds.map((embed) => {
    const mediaType = resolveEmbedMediaType(embed.id, embed.file, schemes);
    return {
      kind: toArchiveMediaKind(mediaType),
      fileName: embed.file.fileName,
      mimeType: embed.file.mimeType,
      bytes: embed.file.bytes,
    };
  });
}

function resolveSendMediaGroup(transport: DeliveryTransport): SendDocumentAlbumGroupFn {
  if (transport.sendMediaGroup !== undefined) {
    return (chatId, documents, signal) =>
      transport.sendMediaGroup!(chatId, documents, signal);
  }
  return () =>
    Promise.reject(new Error("DeliveryTransport does not support sendMediaGroup"));
}

async function deliverEmbeddedFallback(
  params: DeliverEmbeddedRichParams,
  resolvedRtl: boolean,
  sleep: SleepFn,
  now: () => number,
  deadline: DeliveryDeadline,
): Promise<DeliverOutboundMessageResult> {
  const textResult = await deliverOutboundMessage({
    chatId: params.chatId,
    text: params.text,
    config: params.config,
    transport: params.transport,
    sleep,
    now,
    deadline,
    isRtl: resolvedRtl,
    ...(params.allowMdButton !== undefined
      ? { allowMdButton: params.allowMdButton }
      : {}),
    ...(params.filename !== undefined ? { filename: params.filename } : {}),
    ...(params.caption !== undefined ? { caption: params.caption } : {}),
    ...(params.mdButtonLabel !== undefined
      ? { mdButtonLabel: params.mdButtonLabel }
      : {}),
    ...(params.archive !== undefined ? { archive: params.archive } : {}),
    ...(params.botToken !== undefined ? { botToken: params.botToken } : {}),
  });

  if (!textResult.ok) {
    return textResult;
  }

  const albumResult = await sendFilesAsDocumentAlbums({
    chatId: params.chatId,
    files: params.embeds.map((embed) => ({
      fileName: embed.file.fileName,
      bytes: embed.file.bytes,
    })),
    sendDocument: (chatId, filename, bytes, caption, signal) =>
      params.transport.sendDocument(chatId, filename, bytes, caption, signal),
    sendMediaGroup: resolveSendMediaGroup(params.transport),
    callWithRetry: (fn) =>
      callWithDeadlineRetry((signal) => fn(signal), sleep, deadline),
  });

  if (!albumResult.ok) {
    const partialIds = [...textResult.message_ids, ...albumResult.sent_message_ids];
    return buildFailureResult(albumResult.error, params.botToken, partialIds);
  }

  return {
    ok: true,
    mode: textResult.mode,
    message_ids: [...textResult.message_ids, ...albumResult.message_ids],
  };
}

export async function deliverEmbeddedRichMessage(
  params: DeliverEmbeddedRichParams,
): Promise<DeliverOutboundMessageResult> {
  if (params.text.trim().length === 0) {
    return { ok: false, error: "empty_text" };
  }

  const now = params.now ?? Date.now;
  const deadlineMs = params.deliveryDeadlineMs ?? DEFAULT_DELIVERY_DEADLINE_MS;
  const deadline = params.deadline ?? createDeliveryDeadline(deadlineMs, now);
  const sleep = params.sleep ?? sleepDefault;
  const resolvedRtl = params.isRtl ?? detectRtlText(params.text);

  const canAttemptRich =
    params.config.richMessagesEnabled &&
    countUnicodeChars(params.text) <= params.config.richMessageMaxChars;

  if (!canAttemptRich) {
    return deliverEmbeddedFallback(params, resolvedRtl, sleep, now, deadline);
  }

  const mdLabel =
    params.mdButtonLabel ?? translateMessage(params.config.locale, "mdButtonLabel");
  const fileLabel =
    params.fileButtonLabel ??
    translateMessage(params.config.locale, "fileButtonLabel");
  const replyMarkup = buildActionReplyMarkup({
    includeMd: shouldAttachMdButton(
      params.text,
      params.config,
      params.allowMdButton,
    ),
    mdLabel,
    includeFile: params.config.fileButtonEnabled && params.embeds.length > 0,
    fileLabel,
  });

  try {
    const sent = await callWithDeadlineRetry(
      (signal) => {
        const media = buildEmbeddedRichMedia(params.text, params.embeds);
        const richMessage: InputRichMessage = resolvedRtl
          ? { markdown: params.text, media, is_rtl: true }
          : { markdown: params.text, media };
        return params.transport.sendRichMessage(
          params.chatId,
          richMessage,
          replyMarkup,
          signal,
        );
      },
      sleep,
      deadline,
    );

    persistSentArchiveBestEffort(
      params.archive,
      [sent.message_id],
      params.text,
      "rich",
      resolvedRtl,
      params.botToken,
    );
    archiveSentMediaBestEffort(
      params.sentMediaArchive,
      sent.message_id,
      buildArchiveFileInputs(params.text, params.embeds),
      params.botToken,
    );
    return { ok: true, mode: "rich", message_ids: [sent.message_id] };
  } catch (richError) {
    const canFallback =
      getRemainingDeadlineMs(deadline) > 0 &&
      classifyTelegramError(richError).kind === "fallback_400";
    if (!canFallback) {
      return buildFailureResult(richError, params.botToken);
    }
  }

  return deliverEmbeddedFallback(params, resolvedRtl, sleep, now, deadline);
}
