import type { InlineKeyboardMarkup } from "grammy/types";
import type { RuntimeConfig } from "../../config";
import { redactSecrets } from "../../core";
import { translateMessage } from "../../i18n";
import { archiveSentMediaBestEffort } from "./archive-sent-media";
import type { SentMediaArchiveConfig } from "./archive-sent-media";
import { classifyTelegramError } from "./classify-error";
import { buildActionReplyMarkup } from "./md-button";
import { MAX_TELEGRAM_CAPTION_CHARS } from "./parse-args";
import {
  callWithDeadlineRetry,
  createDeliveryDeadline,
  DEFAULT_DELIVERY_DEADLINE_MS,
  getRemainingDeadlineMs,
} from "./retry-call";
import type { DeliveryDeadline } from "./retry-call";
import type { DeliveryTransport, MediaSendOptions } from "./transport";
import type { OutboundMediaTypeArg, SleepFn } from "./types";
import { MAX_TELEGRAM_PHOTO_BYTES } from "./validate-outbound-file";
import type {
  OutboundMediaKind,
  ValidatedOutboundFile,
} from "./validate-outbound-file";

export interface DeliverOutboundFilesParams {
  readonly chatId: number;
  readonly files: readonly ValidatedOutboundFile[];
  readonly mediaType: OutboundMediaTypeArg;
  readonly caption?: string;
  readonly config: Pick<RuntimeConfig, "locale" | "fileButtonEnabled">;
  readonly fileButtonLabel?: string;
  readonly transport: DeliveryTransport;
  readonly sleep?: SleepFn;
  readonly now?: () => number;
  readonly deliveryDeadlineMs?: number;
  readonly deadline?: DeliveryDeadline;
  readonly sentMediaArchive?: SentMediaArchiveConfig;
  readonly botToken?: string;
}

export type DeliverOutboundFilesResult =
  | { readonly ok: true; readonly message_ids: number[] }
  | {
      readonly ok: false;
      readonly error: string;
      readonly sent_message_ids?: readonly number[];
    };

type NonDocumentMediaKind = Exclude<OutboundMediaKind, "document">;

function sleepDefault(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatRedactedError(error: unknown, botToken?: string): string {
  const detail = error instanceof Error ? error.message : String(error);
  return redactSecrets(detail, botToken);
}

function buildFailure(
  error: unknown,
  botToken: string | undefined,
  sentIds: readonly number[],
): DeliverOutboundFilesResult {
  return {
    ok: false,
    error: formatRedactedError(error, botToken),
    ...(sentIds.length > 0 ? { sent_message_ids: sentIds } : {}),
  };
}

function resolvePrimarySender(
  transport: DeliveryTransport,
  kind: NonDocumentMediaKind,
):
  | ((
      chatId: number,
      filename: string,
      bytes: Uint8Array,
      options?: MediaSendOptions,
    ) => Promise<{ readonly message_id: number }>)
  | null {
  switch (kind) {
    case "photo":
      return transport.sendPhoto?.bind(transport) ?? null;
    case "video":
      return transport.sendVideo?.bind(transport) ?? null;
    case "audio":
      return transport.sendAudio?.bind(transport) ?? null;
    case "voice":
      return transport.sendVoice?.bind(transport) ?? null;
  }
}

function canFallbackToDocument(
  error: unknown,
  deadline: DeliveryDeadline,
): boolean {
  return (
    getRemainingDeadlineMs(deadline) > 0 &&
    classifyTelegramError(error).kind === "fallback_400"
  );
}

async function sendFileAsDocument(
  transport: DeliveryTransport,
  chatId: number,
  file: ValidatedOutboundFile,
  caption: string,
  sleep: SleepFn,
  deadline: DeliveryDeadline,
): Promise<{ readonly message_id: number }> {
  return callWithDeadlineRetry(
    (signal) =>
      transport.sendDocument(chatId, file.fileName, file.bytes, caption, signal),
    sleep,
    deadline,
  );
}

async function deliverSingleNonDocumentFile(
  transport: DeliveryTransport,
  chatId: number,
  file: ValidatedOutboundFile,
  kind: NonDocumentMediaKind,
  caption: string,
  replyMarkup: InlineKeyboardMarkup | undefined,
  sleep: SleepFn,
  deadline: DeliveryDeadline,
): Promise<{ readonly message_id: number; readonly sentAsDocument: boolean }> {
  const sender = resolvePrimarySender(transport, kind);
  if (sender === null) {
    throw new Error(`DeliveryTransport does not support sending ${kind}`);
  }

  try {
    const sent = await callWithDeadlineRetry(
      (signal) =>
        sender(chatId, file.fileName, file.bytes, {
          ...(caption.length > 0 ? { caption } : {}),
          ...(replyMarkup !== undefined ? { replyMarkup } : {}),
          signal,
        }),
      sleep,
      deadline,
    );
    return { message_id: sent.message_id, sentAsDocument: false };
  } catch (primaryError) {
    if (!canFallbackToDocument(primaryError, deadline)) {
      throw primaryError;
    }
    const fallback = await sendFileAsDocument(
      transport,
      chatId,
      file,
      caption,
      sleep,
      deadline,
    );
    return { message_id: fallback.message_id, sentAsDocument: true };
  }
}

export async function deliverOutboundFiles(
  params: DeliverOutboundFilesParams,
): Promise<DeliverOutboundFilesResult> {
  if (params.files.length === 0) {
    return { ok: true, message_ids: [] };
  }

  const now = params.now ?? Date.now;
  const deadlineMs = params.deliveryDeadlineMs ?? DEFAULT_DELIVERY_DEADLINE_MS;
  const deadline = params.deadline ?? createDeliveryDeadline(deadlineMs, now);
  const sleep = params.sleep ?? sleepDefault;
  const fileLabel =
    params.fileButtonLabel ??
    translateMessage(params.config.locale, "fileButtonLabel");
  const fileReplyMarkup = buildActionReplyMarkup({
    includeMd: false,
    includeFile: params.config.fileButtonEnabled,
    fileLabel,
  });

  const sentIds: number[] = [];

  for (let i = 0; i < params.files.length; i += 1) {
    const file = params.files[i];
    if (file === undefined) continue;

    const targetKind: OutboundMediaKind =
      params.mediaType === "auto" ? file.inferredKind : params.mediaType;
    const fileCaption =
      i === 0 && params.caption !== undefined && params.caption.length > 0
        ? params.caption.slice(0, MAX_TELEGRAM_CAPTION_CHARS)
        : "";

    const forceDocument =
      targetKind === "document" ||
      (targetKind === "photo" && file.fileSize > MAX_TELEGRAM_PHOTO_BYTES);

    try {
      if (forceDocument) {
        const sent = await sendFileAsDocument(
          params.transport,
          params.chatId,
          file,
          fileCaption,
          sleep,
          deadline,
        );
        sentIds.push(sent.message_id);
      } else {
        const outcome = await deliverSingleNonDocumentFile(
          params.transport,
          params.chatId,
          file,
          targetKind,
          fileCaption,
          fileReplyMarkup,
          sleep,
          deadline,
        );
        sentIds.push(outcome.message_id);
        if (!outcome.sentAsDocument) {
          archiveSentMediaBestEffort(
            params.sentMediaArchive,
            outcome.message_id,
            [
              {
                kind: targetKind,
                fileName: file.fileName,
                mimeType: file.mimeType,
                bytes: file.bytes,
              },
            ],
            params.botToken,
          );
        }
      }
    } catch (error) {
      return buildFailure(error, params.botToken, sentIds);
    }
  }

  return { ok: true, message_ids: sentIds };
}
