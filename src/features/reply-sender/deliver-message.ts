import type { InlineKeyboardMarkup, InputRichMessage } from "grammy/types";
import type { RuntimeConfig } from "../../config";
import { logError, redactSecrets } from "../../core";
import { translateMessage } from "../../i18n";
import { writeSentArchiveBatch } from "../../state";
import { splitTelegramText } from "./chunk-text";
import { classifyTelegramError } from "./classify-error";
import { countUnicodeChars } from "./count-chars";
import { detectRtlText } from "./detect-rtl";
import { buildMdReplyMarkup, shouldAttachMdButton } from "./md-button";
import {
  callWithDeadlineRetry,
  createDeliveryDeadline,
  DEFAULT_DELIVERY_DEADLINE_MS,
  getRemainingDeadlineMs,
} from "./retry-call";
import type { DeliveryDeadline } from "./retry-call";
import type { DeliveryTransport } from "./transport";
import type { SleepFn } from "./types";

export type DeliveryMode = "rich" | "plain" | "chunked" | "document";

export interface DeliveryArchiveOptions {
  readonly archiveDir: string;
  readonly maxEntries: number;
  readonly updateId?: number;
}

export interface DeliverOutboundMessageParams {
  readonly chatId: number;
  readonly text: string;
  readonly config: Pick<
    RuntimeConfig,
    | "locale"
    | "maxChunkLength"
    | "richMessagesEnabled"
    | "richMessageMaxChars"
    | "mdButtonEnabled"
    | "mdButtonMinChars"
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
  readonly archive?: DeliveryArchiveOptions;
  readonly botToken?: string;
}

export interface DeliverOutboundSuccessResult {
  readonly ok: true;
  readonly mode: DeliveryMode;
  readonly message_ids: number[];
}

export interface DeliverOutboundFailureResult {
  readonly ok: false;
  readonly error: string;
  readonly sent_message_ids?: readonly number[];
}

export type DeliverOutboundMessageResult =
  | DeliverOutboundSuccessResult
  | DeliverOutboundFailureResult;

interface DeliveryContext {
  readonly chatId: number;
  readonly text: string;
  readonly richMessage: InputRichMessage;
  readonly replyMarkup: InlineKeyboardMarkup | undefined;
  readonly filename: string;
  readonly documentBytes: Buffer;
  readonly caption: string;
  readonly maxChunkLength: number;
  readonly transport: DeliveryTransport;
  readonly sleep: SleepFn;
  readonly deadline: DeliveryDeadline;
  readonly botToken: string | undefined;
}

const MAX_SAFE_CAPTION_LENGTH = 200;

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

function canCascadeAfter400(error: unknown, deadline: DeliveryDeadline): boolean {
  return (
    getRemainingDeadlineMs(deadline) > 0 &&
    classifyTelegramError(error).kind === "fallback_400"
  );
}

function resolveDocumentFilename(
  explicitFilename: string | undefined,
  archive: DeliveryArchiveOptions | undefined,
): string {
  if (explicitFilename !== undefined && explicitFilename.trim().length > 0) {
    return explicitFilename;
  }
  if (archive?.updateId !== undefined) {
    return `muse-${archive.updateId}.md`;
  }
  return "muse-reply.md";
}

export function persistSentArchiveBestEffort(
  archive: DeliveryArchiveOptions | undefined,
  messageIds: readonly number[],
  rawText: string,
  mode: DeliveryMode,
  resolvedRtl: boolean,
  botToken: string | undefined,
): void {
  if (archive === undefined) return;
  try {
    writeSentArchiveBatch(
      archive.archiveDir,
      messageIds,
      rawText,
      archive.maxEntries,
      {
        ...(archive.updateId !== undefined ? { updateId: archive.updateId } : {}),
        mode,
        ...(mode === "rich" ? { isRtl: resolvedRtl } : {}),
      },
    );
  } catch (error) {
    logError(
      "reply-sender",
      "Failed persisting sent-archive entry after successful delivery",
      error,
      botToken,
    );
  }
}

async function sendRichStep(
  ctx: DeliveryContext,
): Promise<DeliverOutboundSuccessResult> {
  const sent = await callWithDeadlineRetry(
    (signal) =>
      ctx.transport.sendRichMessage(
        ctx.chatId,
        ctx.richMessage,
        ctx.replyMarkup,
        signal,
      ),
    ctx.sleep,
    ctx.deadline,
  );
  return { ok: true, mode: "rich", message_ids: [sent.message_id] };
}

async function sendSinglePlainStep(
  ctx: DeliveryContext,
): Promise<DeliverOutboundSuccessResult> {
  const sent = await callWithDeadlineRetry(
    (signal) =>
      ctx.transport.sendMessage(ctx.chatId, ctx.text, ctx.replyMarkup, signal),
    ctx.sleep,
    ctx.deadline,
  );
  return { ok: true, mode: "plain", message_ids: [sent.message_id] };
}

async function sendDocumentStep(
  ctx: DeliveryContext,
): Promise<DeliverOutboundSuccessResult> {
  const sent = await callWithDeadlineRetry(
    (signal) =>
      ctx.transport.sendDocument(
        ctx.chatId,
        ctx.filename,
        ctx.documentBytes,
        ctx.caption,
        signal,
      ),
    ctx.sleep,
    ctx.deadline,
  );
  return { ok: true, mode: "document", message_ids: [sent.message_id] };
}

async function sendChunkedPlainStep(
  ctx: DeliveryContext,
): Promise<DeliverOutboundMessageResult> {
  const chunks = splitTelegramText(ctx.text, ctx.maxChunkLength);
  const sentIds: number[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]!;
    const markup = i === chunks.length - 1 ? ctx.replyMarkup : undefined;
    try {
      const sent = await callWithDeadlineRetry(
        (signal) => ctx.transport.sendMessage(ctx.chatId, chunk, markup, signal),
        ctx.sleep,
        ctx.deadline,
      );
      sentIds.push(sent.message_id);
    } catch (error) {
      return buildFailureResult(error, ctx.botToken, sentIds);
    }
  }
  const mode: DeliveryMode = chunks.length > 1 ? "chunked" : "plain";
  return { ok: true, mode, message_ids: sentIds };
}

async function deliverShortBucket(
  ctx: DeliveryContext,
): Promise<DeliverOutboundMessageResult> {
  try {
    return await sendRichStep(ctx);
  } catch (richError) {
    if (!canCascadeAfter400(richError, ctx.deadline)) {
      return buildFailureResult(richError, ctx.botToken);
    }
  }
  try {
    return await sendSinglePlainStep(ctx);
  } catch (plainError) {
    if (!canCascadeAfter400(plainError, ctx.deadline)) {
      return buildFailureResult(plainError, ctx.botToken);
    }
  }
  try {
    return await sendDocumentStep(ctx);
  } catch (docError) {
    return buildFailureResult(docError, ctx.botToken);
  }
}

async function deliverMediumBucket(
  ctx: DeliveryContext,
): Promise<DeliverOutboundMessageResult> {
  try {
    return await sendRichStep(ctx);
  } catch (richError) {
    if (!canCascadeAfter400(richError, ctx.deadline)) {
      return buildFailureResult(richError, ctx.botToken);
    }
  }
  try {
    return await sendDocumentStep(ctx);
  } catch (docError) {
    if (!canCascadeAfter400(docError, ctx.deadline)) {
      return buildFailureResult(docError, ctx.botToken);
    }
  }
  return sendChunkedPlainStep(ctx);
}

async function deliverOversizeBucket(
  ctx: DeliveryContext,
): Promise<DeliverOutboundMessageResult> {
  try {
    return await sendDocumentStep(ctx);
  } catch (docError) {
    if (!canCascadeAfter400(docError, ctx.deadline)) {
      return buildFailureResult(docError, ctx.botToken);
    }
  }
  return sendChunkedPlainStep(ctx);
}

export async function deliverOutboundMessage(
  params: DeliverOutboundMessageParams,
): Promise<DeliverOutboundMessageResult> {
  if (params.text.trim().length === 0) {
    return { ok: false, error: "empty_text" };
  }

  const now = params.now ?? Date.now;
  const deadlineMs = params.deliveryDeadlineMs ?? DEFAULT_DELIVERY_DEADLINE_MS;
  const deadline = params.deadline ?? createDeliveryDeadline(deadlineMs, now);
  const sleep = params.sleep ?? sleepDefault;
  const resolvedRtl = params.isRtl ?? detectRtlText(params.text);
  const richMessage: InputRichMessage = resolvedRtl
    ? { markdown: params.text, is_rtl: true }
    : { markdown: params.text };
  const buttonLabel =
    params.mdButtonLabel ?? translateMessage(params.config.locale, "mdButtonLabel");
  const replyMarkup = shouldAttachMdButton(
    params.text,
    params.config,
    params.allowMdButton,
  )
    ? buildMdReplyMarkup(buttonLabel)
    : undefined;
  const rawCaption =
    params.caption ?? translateMessage(params.config.locale, "mdAutoCaption");

  const ctx: DeliveryContext = {
    chatId: params.chatId,
    text: params.text,
    richMessage,
    replyMarkup,
    filename: resolveDocumentFilename(params.filename, params.archive),
    documentBytes: Buffer.from(params.text, "utf8"),
    caption: rawCaption.slice(0, MAX_SAFE_CAPTION_LENGTH),
    maxChunkLength: params.config.maxChunkLength,
    transport: params.transport,
    sleep,
    deadline,
    botToken: params.botToken,
  };

  let result: DeliverOutboundMessageResult;
  if (!params.config.richMessagesEnabled) {
    result = await sendChunkedPlainStep(ctx);
  } else {
    const unicodeChars = countUnicodeChars(params.text);
    if (unicodeChars > params.config.richMessageMaxChars) {
      result = await deliverOversizeBucket(ctx);
    } else if (params.text.length <= params.config.maxChunkLength) {
      result = await deliverShortBucket(ctx);
    } else {
      result = await deliverMediumBucket(ctx);
    }
  }

  if (result.ok) {
    persistSentArchiveBestEffort(
      params.archive,
      result.message_ids,
      params.text,
      result.mode,
      resolvedRtl,
      params.botToken,
    );
  }
  return result;
}
