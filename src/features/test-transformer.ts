import { InputFile } from "grammy";
import type { Transformer } from "grammy";
import type { InputRichMessage, InputRichMessageMedia } from "grammy/types";
import { nowUnixSeconds } from "../core/time";

export interface ApiCallRecord {
  readonly method: string;
  readonly payload: unknown;
}

export interface SentMessage {
  readonly chat_id: number | string;
  readonly text: string;
  readonly reply_markup?: unknown;
}

export interface SentRichMessage {
  readonly chat_id: number | string;
  readonly rich_message: InputRichMessage;
  readonly reply_markup?: unknown;
}

export interface SentDocument {
  readonly chat_id: number | string;
  readonly filename: string | undefined;
  readonly content: string | undefined;
  readonly bytes?: Uint8Array;
  readonly caption?: string;
  readonly reply_markup?: unknown;
  readonly document: unknown;
}

export type SingleMediaMethod =
  | "sendPhoto"
  | "sendVideo"
  | "sendAudio"
  | "sendVoice";

export interface SentMediaItem {
  readonly method: SingleMediaMethod;
  readonly chat_id: number | string;
  readonly filename: string | undefined;
  readonly bytes: Uint8Array | undefined;
  readonly caption?: string;
  readonly reply_markup?: unknown;
  readonly media: unknown;
}

export interface SentMediaGroupItem {
  readonly type: string | undefined;
  readonly filename: string | undefined;
  readonly bytes: Uint8Array | undefined;
  readonly content: string | undefined;
  readonly caption?: string;
  readonly media: unknown;
}

export interface SentMediaGroup {
  readonly chat_id: number | string;
  readonly items: readonly SentMediaGroupItem[];
}

export interface AnsweredCallback {
  readonly callback_query_id: string;
  readonly text?: string;
  readonly show_alert?: boolean;
}

export interface SentChatAction {
  readonly chat_id: number | string;
  readonly action: string;
}

export interface SentReaction {
  readonly chat_id: number | string;
  readonly message_id: number;
  readonly reaction: unknown;
}

export interface MockTelegramFileEntry {
  readonly file_path?: string;
  readonly file_size?: number;
  readonly file_unique_id?: string;
  readonly error?: Error;
}

export type MockGetFileResolver = (
  fileId: string,
) => MockTelegramFileEntry | Promise<MockTelegramFileEntry>;

export interface OfflineTransformerCaptures {
  readonly apiCalls: ApiCallRecord[];
  readonly sent: SentMessage[];
  readonly sentRichMessages: SentRichMessage[];
  readonly sentDocuments: SentDocument[];
  readonly sentPhotos?: SentMediaItem[];
  readonly sentVideos?: SentMediaItem[];
  readonly sentAudios?: SentMediaItem[];
  readonly sentVoices?: SentMediaItem[];
  readonly sentMediaGroups?: SentMediaGroup[];
  readonly answeredCallbacks: AnsweredCallback[];
  readonly chatActions: SentChatAction[];
  readonly reactions: SentReaction[];
  readonly getFileCalls?: string[];
  readonly mockFiles?: Readonly<Record<string, MockTelegramFileEntry>> | undefined;
  readonly onGetFile?: MockGetFileResolver | undefined;
  readonly onSendMessage?: ((message: SentMessage) => void) | undefined;
  readonly onSendRichMessage?: ((message: SentRichMessage) => void) | undefined;
  readonly onSendDocument?: ((doc: SentDocument) => void) | undefined;
  readonly onSendPhoto?: ((item: SentMediaItem) => void) | undefined;
  readonly onSendVideo?: ((item: SentMediaItem) => void) | undefined;
  readonly onSendAudio?: ((item: SentMediaItem) => void) | undefined;
  readonly onSendVoice?: ((item: SentMediaItem) => void) | undefined;
  readonly onSendMediaGroup?: ((group: SentMediaGroup) => void) | undefined;
  readonly onAnswerCallbackQuery?: ((callback: AnsweredCallback) => void) | undefined;
  readonly onSendChatAction?: ((action: SentChatAction) => void) | undefined;
  readonly onSetMessageReaction?: ((reaction: SentReaction) => void) | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readChatId(record: Record<string, unknown>): number | string {
  const value = record.chat_id;
  return typeof value === "number" || typeof value === "string" ? value : 0;
}

function parseRichMediaArray(raw: unknown): InputRichMessageMedia[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items: InputRichMessageMedia[] = [];
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !isRecord(entry.media)) {
      continue;
    }
    const mediaType = entry.media.type;
    const mediaValue = entry.media.media;
    if (!(mediaValue instanceof InputFile) && typeof mediaValue !== "string") {
      continue;
    }
    if (
      mediaType === "photo" ||
      mediaType === "video" ||
      mediaType === "animation" ||
      mediaType === "audio" ||
      mediaType === "voice_note" ||
      mediaType === "document"
    ) {
      items.push({
        id: entry.id,
        media: { type: mediaType, media: mediaValue },
      });
    }
  }
  return items;
}

function readRichMessage(value: unknown): InputRichMessage {
  if (!isRecord(value)) return {};
  const result: {
    markdown?: string;
    html?: string;
    is_rtl?: boolean;
    media?: InputRichMessageMedia[];
  } = {};
  if (typeof value.markdown === "string") result.markdown = value.markdown;
  if (typeof value.html === "string") result.html = value.html;
  if (typeof value.is_rtl === "boolean") result.is_rtl = value.is_rtl;
  const parsedMedia = parseRichMediaArray(value.media);
  if (parsedMedia !== undefined) result.media = parsedMedia;
  return result;
}

async function extractInputFileDetails(
  file: unknown,
): Promise<{
  readonly filename: string | undefined;
  readonly bytes: Uint8Array | undefined;
  readonly content: string | undefined;
}> {
  if (!(file instanceof InputFile)) {
    return { filename: undefined, bytes: undefined, content: undefined };
  }
  const raw = await file.toRaw();
  if (raw instanceof Uint8Array) {
    return {
      filename: file.filename,
      bytes: raw,
      content: Buffer.from(raw).toString("utf8"),
    };
  }
  return { filename: file.filename, bytes: undefined, content: undefined };
}

export function createOfflineApiTransformer(
  captures: OfflineTransformerCaptures,
): Transformer {
  let nextMessageId = 0;

  return async (_prev, method, payload) => {
    captures.apiCalls.push({ method, payload });
    const record: Record<string, unknown> = isRecord(payload) ? payload : {};

    if (method === "sendMessage") {
      const chat_id = readChatId(record);
      const text = typeof record.text === "string" ? record.text : "";
      const entry: SentMessage = {
        chat_id,
        text,
        ...(record.reply_markup !== undefined
          ? { reply_markup: record.reply_markup }
          : {}),
      };
      captures.sent.push(entry);
      captures.onSendMessage?.(entry);
      nextMessageId += 1;
      return {
        ok: true,
        result: {
          message_id: nextMessageId,
          date: nowUnixSeconds(),
          chat: { id: Number(chat_id), type: "private", first_name: "Owner" },
          text,
        },
      } as never;
    }

    if (method === "sendRichMessage") {
      const chat_id = readChatId(record);
      const rich_message = readRichMessage(record.rich_message);
      const richEntry: SentRichMessage = {
        chat_id,
        rich_message,
        ...(record.reply_markup !== undefined
          ? { reply_markup: record.reply_markup }
          : {}),
      };
      const deliveredText = rich_message.markdown ?? rich_message.html ?? "";
      const sentEntry: SentMessage = {
        chat_id,
        text: deliveredText,
        ...(record.reply_markup !== undefined
          ? { reply_markup: record.reply_markup }
          : {}),
      };
      captures.sentRichMessages.push(richEntry);
      captures.sent.push(sentEntry);
      captures.onSendRichMessage?.(richEntry);
      captures.onSendMessage?.(sentEntry);
      nextMessageId += 1;
      return {
        ok: true,
        result: {
          message_id: nextMessageId,
          date: nowUnixSeconds(),
          chat: { id: Number(chat_id), type: "private", first_name: "Owner" },
          text: deliveredText,
        },
      } as never;
    }

    if (method === "sendDocument") {
      const chat_id = readChatId(record);
      const { filename, bytes, content } = await extractInputFileDetails(
        record.document,
      );
      const caption =
        typeof record.caption === "string" ? record.caption : undefined;
      const docEntry: SentDocument = {
        chat_id,
        filename,
        content,
        ...(bytes !== undefined ? { bytes } : {}),
        ...(caption !== undefined ? { caption } : {}),
        ...(record.reply_markup !== undefined
          ? { reply_markup: record.reply_markup }
          : {}),
        document: record.document,
      };
      captures.sentDocuments.push(docEntry);
      captures.onSendDocument?.(docEntry);
      nextMessageId += 1;
      return {
        ok: true,
        result: {
          message_id: nextMessageId,
          date: nowUnixSeconds(),
          chat: { id: Number(chat_id), type: "private", first_name: "Owner" },
          ...(caption !== undefined ? { caption } : {}),
        },
      } as never;
    }

    if (
      method === "sendPhoto" ||
      method === "sendVideo" ||
      method === "sendAudio" ||
      method === "sendVoice"
    ) {
      const chat_id = readChatId(record);
      const mediaField =
        method === "sendPhoto"
          ? record.photo
          : method === "sendVideo"
            ? record.video
            : method === "sendAudio"
              ? record.audio
              : record.voice;
      const { filename, bytes } = await extractInputFileDetails(mediaField);
      const caption =
        typeof record.caption === "string" ? record.caption : undefined;
      const item: SentMediaItem = {
        method,
        chat_id,
        filename,
        bytes,
        ...(caption !== undefined ? { caption } : {}),
        ...(record.reply_markup !== undefined
          ? { reply_markup: record.reply_markup }
          : {}),
        media: mediaField,
      };
      if (method === "sendPhoto") {
        captures.sentPhotos?.push(item);
        captures.onSendPhoto?.(item);
      } else if (method === "sendVideo") {
        captures.sentVideos?.push(item);
        captures.onSendVideo?.(item);
      } else if (method === "sendAudio") {
        captures.sentAudios?.push(item);
        captures.onSendAudio?.(item);
      } else {
        captures.sentVoices?.push(item);
        captures.onSendVoice?.(item);
      }
      nextMessageId += 1;
      return {
        ok: true,
        result: {
          message_id: nextMessageId,
          date: nowUnixSeconds(),
          chat: { id: Number(chat_id), type: "private", first_name: "Owner" },
          ...(caption !== undefined ? { caption } : {}),
        },
      } as never;
    }

    if (method === "sendMediaGroup") {
      const chat_id = readChatId(record);
      const rawItems = Array.isArray(record.media) ? record.media : [];
      const parsedItems: SentMediaGroupItem[] = [];
      for (const rawItem of rawItems) {
        if (!isRecord(rawItem)) continue;
        const { filename, bytes, content } = await extractInputFileDetails(
          rawItem.media,
        );
        const caption =
          typeof rawItem.caption === "string" ? rawItem.caption : undefined;
        parsedItems.push({
          type: typeof rawItem.type === "string" ? rawItem.type : undefined,
          filename,
          bytes,
          content,
          ...(caption !== undefined ? { caption } : {}),
          media: rawItem.media,
        });
      }
      const group: SentMediaGroup = { chat_id, items: parsedItems };
      captures.sentMediaGroups?.push(group);
      captures.onSendMediaGroup?.(group);
      const messages = parsedItems.map((item) => {
        nextMessageId += 1;
        return {
          message_id: nextMessageId,
          date: nowUnixSeconds(),
          chat: { id: Number(chat_id), type: "private", first_name: "Owner" },
          ...(item.caption !== undefined ? { caption: item.caption } : {}),
        };
      });
      return {
        ok: true,
        result: messages,
      } as never;
    }

    if (method === "answerCallbackQuery") {
      const callback_query_id =
        typeof record.callback_query_id === "string"
          ? record.callback_query_id
          : "";
      const text = typeof record.text === "string" ? record.text : undefined;
      const show_alert =
        typeof record.show_alert === "boolean" ? record.show_alert : undefined;
      const callbackEntry: AnsweredCallback = {
        callback_query_id,
        ...(text !== undefined ? { text } : {}),
        ...(show_alert !== undefined ? { show_alert } : {}),
      };
      captures.answeredCallbacks.push(callbackEntry);
      captures.onAnswerCallbackQuery?.(callbackEntry);
      return { ok: true, result: true } as never;
    }

    if (method === "sendChatAction") {
      const chat_id = readChatId(record);
      const action = typeof record.action === "string" ? record.action : "";
      const entry: SentChatAction = { chat_id, action };
      captures.chatActions.push(entry);
      captures.onSendChatAction?.(entry);
      return { ok: true, result: true } as never;
    }

    if (method === "setMessageReaction") {
      const chat_id = readChatId(record);
      const message_id =
        typeof record.message_id === "number" ? record.message_id : 0;
      const entry: SentReaction = {
        chat_id,
        message_id,
        reaction: record.reaction,
      };
      captures.reactions.push(entry);
      captures.onSetMessageReaction?.(entry);
      return { ok: true, result: true } as never;
    }

    if (method === "getFile") {
      const fileId = typeof record.file_id === "string" ? record.file_id : "";
      captures.getFileCalls?.push(fileId);
      const resolved = captures.onGetFile
        ? await captures.onGetFile(fileId)
        : captures.mockFiles?.[fileId];
      if (resolved?.error !== undefined) {
        throw resolved.error;
      }
      const filePath =
        resolved !== undefined ? resolved.file_path : `files/${fileId}.bin`;
      const fileUniqueId = resolved?.file_unique_id ?? `unique-${fileId}`;
      return {
        ok: true,
        result: {
          file_id: fileId,
          file_unique_id: fileUniqueId,
          ...(resolved?.file_size !== undefined
            ? { file_size: resolved.file_size }
            : {}),
          ...(filePath !== undefined ? { file_path: filePath } : {}),
        },
      } as never;
    }

    throw new Error(`Unexpected offline Telegram API call: ${method}`);
  };
}
