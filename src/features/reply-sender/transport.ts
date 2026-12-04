import { InputFile } from "grammy";
import type { Api } from "grammy";
import type {
  InlineKeyboardMarkup,
  InputMediaDocument,
  InputRichMessage,
} from "grammy/types";

type GrammyAbortSignal = Parameters<Api["sendMessage"]>[3];

export interface MediaSendOptions {
  readonly caption?: string;
  readonly replyMarkup?: InlineKeyboardMarkup;
  readonly signal?: AbortSignal;
}

export interface DocumentMediaGroupItem {
  readonly filename: string;
  readonly bytes: Uint8Array;
  readonly caption?: string;
}

export interface DeliveryTransport {
  sendRichMessage(
    chatId: number,
    richMessage: InputRichMessage,
    replyMarkup?: InlineKeyboardMarkup,
    signal?: AbortSignal,
  ): Promise<{ readonly message_id: number }>;
  sendMessage(
    chatId: number,
    text: string,
    replyMarkup?: InlineKeyboardMarkup,
    signal?: AbortSignal,
  ): Promise<{ readonly message_id: number }>;
  sendDocument(
    chatId: number,
    filename: string,
    bytes: Uint8Array,
    caption: string,
    signal?: AbortSignal,
  ): Promise<{ readonly message_id: number }>;
  sendPhoto?(
    chatId: number,
    filename: string,
    bytes: Uint8Array,
    options?: MediaSendOptions,
  ): Promise<{ readonly message_id: number }>;
  sendVideo?(
    chatId: number,
    filename: string,
    bytes: Uint8Array,
    options?: MediaSendOptions,
  ): Promise<{ readonly message_id: number }>;
  sendAudio?(
    chatId: number,
    filename: string,
    bytes: Uint8Array,
    options?: MediaSendOptions,
  ): Promise<{ readonly message_id: number }>;
  sendVoice?(
    chatId: number,
    filename: string,
    bytes: Uint8Array,
    options?: MediaSendOptions,
  ): Promise<{ readonly message_id: number }>;
  sendMediaGroup?(
    chatId: number,
    documents: readonly DocumentMediaGroupItem[],
    signal?: AbortSignal,
  ): Promise<readonly { readonly message_id: number }[]>;
}

export type FullDeliveryTransport = Required<DeliveryTransport>;

function buildMediaOther(
  options?: MediaSendOptions,
): { readonly caption?: string; readonly reply_markup?: InlineKeyboardMarkup } | undefined {
  const hasCaption = options?.caption !== undefined && options.caption.length > 0;
  const hasMarkup = options?.replyMarkup !== undefined;
  if (!hasCaption && !hasMarkup) {
    return undefined;
  }
  return {
    ...(hasCaption ? { caption: options.caption } : {}),
    ...(hasMarkup ? { reply_markup: options.replyMarkup } : {}),
  };
}

export function createTelegramTransport(api: Api): FullDeliveryTransport {
  return {
    sendRichMessage(chatId, richMessage, replyMarkup, signal) {
      const other =
        replyMarkup === undefined ? undefined : { reply_markup: replyMarkup };
      return api.sendRichMessage(
        chatId,
        richMessage,
        other,
        signal as GrammyAbortSignal,
      );
    },
    sendMessage(chatId, text, replyMarkup, signal) {
      const other =
        replyMarkup === undefined ? undefined : { reply_markup: replyMarkup };
      return api.sendMessage(chatId, text, other, signal as GrammyAbortSignal);
    },
    sendDocument(chatId, filename, bytes, caption, signal) {
      const file = new InputFile(bytes, filename);
      const other = caption.length > 0 ? { caption } : undefined;
      return api.sendDocument(chatId, file, other, signal as GrammyAbortSignal);
    },
    sendPhoto(chatId, filename, bytes, options) {
      const file = new InputFile(bytes, filename);
      return api.sendPhoto(
        chatId,
        file,
        buildMediaOther(options),
        options?.signal as GrammyAbortSignal,
      );
    },
    sendVideo(chatId, filename, bytes, options) {
      const file = new InputFile(bytes, filename);
      return api.sendVideo(
        chatId,
        file,
        buildMediaOther(options),
        options?.signal as GrammyAbortSignal,
      );
    },
    sendAudio(chatId, filename, bytes, options) {
      const file = new InputFile(bytes, filename);
      return api.sendAudio(
        chatId,
        file,
        buildMediaOther(options),
        options?.signal as GrammyAbortSignal,
      );
    },
    sendVoice(chatId, filename, bytes, options) {
      const file = new InputFile(bytes, filename);
      return api.sendVoice(
        chatId,
        file,
        buildMediaOther(options),
        options?.signal as GrammyAbortSignal,
      );
    },
    sendMediaGroup(chatId, documents, signal) {
      const media: InputMediaDocument[] = documents.map((doc) => ({
        type: "document",
        media: new InputFile(doc.bytes, doc.filename),
        ...(doc.caption !== undefined && doc.caption.length > 0
          ? { caption: doc.caption }
          : {}),
      }));
      return api.sendMediaGroup(
        chatId,
        media,
        undefined,
        signal as GrammyAbortSignal,
      );
    },
  };
}
