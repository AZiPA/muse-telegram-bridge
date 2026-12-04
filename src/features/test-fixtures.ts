import type {
  MaybeInaccessibleMessage,
  Message,
  PhotoSize,
  Update,
} from "grammy/types";
import { nowUnixSeconds } from "../core/time";
import type { BotFullInfo } from "../state/types";

export { createOfflineApiTransformer } from "./test-transformer";
export type {
  AnsweredCallback,
  ApiCallRecord,
  MockGetFileResolver,
  MockTelegramFileEntry,
  OfflineTransformerCaptures,
  SentChatAction,
  SentDocument,
  SentMediaGroup,
  SentMediaGroupItem,
  SentMediaItem,
  SentMessage,
  SentReaction,
  SentRichMessage,
  SingleMediaMethod,
} from "./test-transformer";

export interface TextUpdateOverrides {
  readonly updateId?: number;
  readonly messageId?: number;
  readonly userId?: number;
  readonly chatId?: number;
  readonly username?: string | null;
  readonly replyToMessage?: Omit<Message, "reply_to_message">;
  readonly quoteText?: string;
}

export interface MediaUpdateBaseOverrides extends TextUpdateOverrides {
  readonly caption?: string;
  readonly mediaGroupId?: string;
}

export interface PhotoUpdateOverrides extends MediaUpdateBaseOverrides {
  readonly photos?: readonly PhotoSize[];
}

export interface DocumentUpdateOverrides extends MediaUpdateBaseOverrides {
  readonly fileId?: string;
  readonly fileUniqueId?: string;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly fileSize?: number;
}

export interface AnimationUpdateOverrides extends MediaUpdateBaseOverrides {
  readonly fileId?: string;
  readonly fileUniqueId?: string;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly fileSize?: number;
  readonly width?: number;
  readonly height?: number;
  readonly duration?: number;
  readonly includeCompatDocument?: boolean;
}

export interface VoiceUpdateOverrides extends MediaUpdateBaseOverrides {
  readonly fileId?: string;
  readonly fileUniqueId?: string;
  readonly duration?: number;
  readonly mimeType?: string;
  readonly fileSize?: number;
}

export interface AudioUpdateOverrides extends MediaUpdateBaseOverrides {
  readonly fileId?: string;
  readonly fileUniqueId?: string;
  readonly duration?: number;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly fileSize?: number;
}

export interface VideoUpdateOverrides extends MediaUpdateBaseOverrides {
  readonly fileId?: string;
  readonly fileUniqueId?: string;
  readonly width?: number;
  readonly height?: number;
  readonly duration?: number;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly fileSize?: number;
}

export interface VideoNoteUpdateOverrides extends MediaUpdateBaseOverrides {
  readonly fileId?: string;
  readonly fileUniqueId?: string;
  readonly length?: number;
  readonly duration?: number;
  readonly fileSize?: number;
}

export interface StickerUpdateOverrides extends MediaUpdateBaseOverrides {
  readonly fileId?: string;
  readonly fileUniqueId?: string;
  readonly width?: number;
  readonly height?: number;
  readonly isAnimated?: boolean;
  readonly isVideo?: boolean;
  readonly fileSize?: number;
}

export interface CallbackQueryUpdateOverrides {
  readonly updateId?: number;
  readonly callbackQueryId?: string;
  readonly userId?: number;
  readonly chatId?: number;
  readonly username?: string | null;
  readonly messageId?: number;
  readonly messageText?: string;
  readonly messageCaption?: string;
  readonly inaccessible?: boolean;
  readonly omitMessage?: boolean;
  readonly chatInstance?: string;
}

export function createTestBotInfo(username = "muse_bridge_bot"): BotFullInfo {
  return {
    id: 123456,
    is_bot: true,
    first_name: "MuseBridgeBot",
    username,
    can_join_groups: false,
    can_read_all_group_messages: false,
    supports_guest_queries: false,
    supports_inline_queries: false,
    needs_inline_query_location: false,
    can_connect_to_business: false,
    has_main_web_app: false,
    has_topics_enabled: false,
    allows_users_to_create_topics: false,
    has_topic_sidebar: false,
    can_manage_bots: false,
    supports_join_request_queries: false,
  };
}

function buildTestUser(
  userId: number,
  username: string | null | undefined,
): NonNullable<Message["from"]> {
  return username === null
    ? { id: userId, is_bot: false, first_name: "Owner" }
    : {
        id: userId,
        is_bot: false,
        first_name: "Owner",
        username: username ?? "owner",
      };
}

function buildBaseMessage(overrides?: MediaUpdateBaseOverrides) {
  const userId = overrides?.userId ?? 7001;
  const chatId = overrides?.chatId ?? 7001;
  return {
    message_id: overrides?.messageId ?? 1,
    date: nowUnixSeconds(),
    from: buildTestUser(userId, overrides?.username),
    chat: { id: chatId, type: "private" as const, first_name: "Owner" },
    ...(overrides?.replyToMessage !== undefined
      ? {
          reply_to_message: overrides.replyToMessage as NonNullable<
            Message["reply_to_message"]
          >,
        }
      : {}),
    ...(overrides?.quoteText !== undefined
      ? { quote: { text: overrides.quoteText, position: 0 } }
      : {}),
    ...(overrides?.caption !== undefined ? { caption: overrides.caption } : {}),
    ...(overrides?.mediaGroupId !== undefined
      ? { media_group_id: overrides.mediaGroupId }
      : {}),
  };
}

export function createTextUpdate(
  text: string,
  overrides?: TextUpdateOverrides,
): Update {
  return {
    update_id: overrides?.updateId ?? 1001,
    message: {
      ...buildBaseMessage(overrides),
      text,
    },
  };
}

export function createPhotoUpdate(overrides?: PhotoUpdateOverrides): Update {
  const photos: PhotoSize[] =
    overrides?.photos !== undefined
      ? [...overrides.photos]
      : [
          {
            file_id: "photo-thumb",
            file_unique_id: "u-photo-thumb",
            width: 90,
            height: 60,
            file_size: 1200,
          },
          {
            file_id: "photo-mid",
            file_unique_id: "u-photo-mid",
            width: 800,
            height: 600,
            file_size: 42_000,
          },
          {
            file_id: "photo-hd",
            file_unique_id: "u-photo-hd",
            width: 1920,
            height: 1080,
            file_size: 185_000,
          },
        ];
  return {
    update_id: overrides?.updateId ?? 1101,
    message: {
      ...buildBaseMessage(overrides),
      photo: photos,
    },
  };
}

export function createDocumentUpdate(
  overrides?: DocumentUpdateOverrides,
): Update {
  const fileId = overrides?.fileId ?? "doc-1";
  return {
    update_id: overrides?.updateId ?? 1102,
    message: {
      ...buildBaseMessage(overrides),
      document: {
        file_id: fileId,
        file_unique_id: overrides?.fileUniqueId ?? `u-${fileId}`,
        ...(overrides?.fileName !== undefined
          ? { file_name: overrides.fileName }
          : { file_name: "report.pdf" }),
        ...(overrides?.mimeType !== undefined
          ? { mime_type: overrides.mimeType }
          : { mime_type: "application/pdf" }),
        ...(overrides?.fileSize !== undefined
          ? { file_size: overrides.fileSize }
          : {}),
      },
    },
  };
}

export function createAnimationUpdate(
  overrides?: AnimationUpdateOverrides,
): Update {
  const fileId = overrides?.fileId ?? "anim-1";
  const fileUniqueId = overrides?.fileUniqueId ?? `u-${fileId}`;
  const fileName = overrides?.fileName ?? "funny.mp4";
  const mimeType = overrides?.mimeType ?? "video/mp4";
  const includeCompatDocument = overrides?.includeCompatDocument ?? true;

  return {
    update_id: overrides?.updateId ?? 1103,
    message: {
      ...buildBaseMessage(overrides),
      animation: {
        file_id: fileId,
        file_unique_id: fileUniqueId,
        width: overrides?.width ?? 480,
        height: overrides?.height ?? 320,
        duration: overrides?.duration ?? 4,
        file_name: fileName,
        mime_type: mimeType,
        ...(overrides?.fileSize !== undefined
          ? { file_size: overrides.fileSize }
          : {}),
      },
      ...(includeCompatDocument
        ? {
            document: {
              file_id: fileId,
              file_unique_id: fileUniqueId,
              file_name: fileName,
              mime_type: mimeType,
              ...(overrides?.fileSize !== undefined
                ? { file_size: overrides.fileSize }
                : {}),
            },
          }
        : {}),
    },
  };
}

export function createVoiceUpdate(overrides?: VoiceUpdateOverrides): Update {
  const fileId = overrides?.fileId ?? "voice-1";
  return {
    update_id: overrides?.updateId ?? 1104,
    message: {
      ...buildBaseMessage(overrides),
      voice: {
        file_id: fileId,
        file_unique_id: overrides?.fileUniqueId ?? `u-${fileId}`,
        duration: overrides?.duration ?? 12,
        ...(overrides?.mimeType !== undefined
          ? { mime_type: overrides.mimeType }
          : { mime_type: "audio/ogg" }),
        ...(overrides?.fileSize !== undefined
          ? { file_size: overrides.fileSize }
          : {}),
      },
    },
  };
}

export function createAudioUpdate(overrides?: AudioUpdateOverrides): Update {
  const fileId = overrides?.fileId ?? "audio-1";
  return {
    update_id: overrides?.updateId ?? 1105,
    message: {
      ...buildBaseMessage(overrides),
      audio: {
        file_id: fileId,
        file_unique_id: overrides?.fileUniqueId ?? `u-${fileId}`,
        duration: overrides?.duration ?? 180,
        ...(overrides?.fileName !== undefined
          ? { file_name: overrides.fileName }
          : { file_name: "track.mp3" }),
        ...(overrides?.mimeType !== undefined
          ? { mime_type: overrides.mimeType }
          : { mime_type: "audio/mpeg" }),
        ...(overrides?.fileSize !== undefined
          ? { file_size: overrides.fileSize }
          : {}),
      },
    },
  };
}

export function createVideoUpdate(overrides?: VideoUpdateOverrides): Update {
  const fileId = overrides?.fileId ?? "video-1";
  return {
    update_id: overrides?.updateId ?? 1106,
    message: {
      ...buildBaseMessage(overrides),
      video: {
        file_id: fileId,
        file_unique_id: overrides?.fileUniqueId ?? `u-${fileId}`,
        width: overrides?.width ?? 1280,
        height: overrides?.height ?? 720,
        duration: overrides?.duration ?? 30,
        ...(overrides?.fileName !== undefined
          ? { file_name: overrides.fileName }
          : { file_name: "clip.mp4" }),
        ...(overrides?.mimeType !== undefined
          ? { mime_type: overrides.mimeType }
          : { mime_type: "video/mp4" }),
        ...(overrides?.fileSize !== undefined
          ? { file_size: overrides.fileSize }
          : {}),
      },
    },
  };
}

export function createVideoNoteUpdate(
  overrides?: VideoNoteUpdateOverrides,
): Update {
  const fileId = overrides?.fileId ?? "videonote-1";
  return {
    update_id: overrides?.updateId ?? 1107,
    message: {
      ...buildBaseMessage(overrides),
      video_note: {
        file_id: fileId,
        file_unique_id: overrides?.fileUniqueId ?? `u-${fileId}`,
        length: overrides?.length ?? 384,
        duration: overrides?.duration ?? 9,
        ...(overrides?.fileSize !== undefined
          ? { file_size: overrides.fileSize }
          : {}),
      },
    },
  };
}

export function createStickerUpdate(
  overrides?: StickerUpdateOverrides,
): Update {
  const fileId = overrides?.fileId ?? "sticker-1";
  return {
    update_id: overrides?.updateId ?? 1108,
    message: {
      ...buildBaseMessage(overrides),
      sticker: {
        file_id: fileId,
        file_unique_id: overrides?.fileUniqueId ?? `u-${fileId}`,
        type: "regular",
        width: overrides?.width ?? 512,
        height: overrides?.height ?? 512,
        is_animated: overrides?.isAnimated ?? false,
        is_video: overrides?.isVideo ?? false,
        ...(overrides?.fileSize !== undefined
          ? { file_size: overrides.fileSize }
          : {}),
      },
    },
  };
}

export function createAlbumPhotoUpdates(
  mediaGroupId: string,
  count: number,
  options?: {
    readonly startUpdateId?: number;
    readonly startMessageId?: number;
    readonly firstCaption?: string;
    readonly userId?: number;
    readonly chatId?: number;
  },
): Update[] {
  const startUpdateId = options?.startUpdateId ?? 1201;
  const startMessageId = options?.startMessageId ?? 501;
  const updates: Update[] = [];
  for (let i = 0; i < count; i += 1) {
    const fileId = `album-${mediaGroupId}-${i + 1}`;
    updates.push(
      createPhotoUpdate({
        updateId: startUpdateId + i,
        messageId: startMessageId + i,
        mediaGroupId,
        ...(options?.userId !== undefined ? { userId: options.userId } : {}),
        ...(options?.chatId !== undefined ? { chatId: options.chatId } : {}),
        ...(i === 0 && options?.firstCaption !== undefined
          ? { caption: options.firstCaption }
          : {}),
        photos: [
          {
            file_id: `${fileId}-sm`,
            file_unique_id: `u-${fileId}-sm`,
            width: 320,
            height: 240,
            file_size: 4000,
          },
          {
            file_id: fileId,
            file_unique_id: `u-${fileId}`,
            width: 1600,
            height: 1200,
            file_size: 64_000,
          },
        ],
      }),
    );
  }
  return updates;
}

export function createCallbackQueryUpdate(
  data?: string,
  overrides?: CallbackQueryUpdateOverrides,
): Update {
  const userId = overrides?.userId ?? 7001;
  const chatId = overrides?.chatId ?? 7001;
  const from = buildTestUser(userId, overrides?.username);
  const chat = { id: chatId, type: "private" as const, first_name: "Owner" };
  const messageId = overrides?.messageId ?? 100;

  const message: MaybeInaccessibleMessage | undefined = overrides?.omitMessage
    ? undefined
    : overrides?.inaccessible
      ? {
          message_id: messageId,
          date: 0,
          chat,
        }
      : {
          message_id: messageId,
          date: nowUnixSeconds(),
          chat,
          from: {
            id: 123456,
            is_bot: true,
            first_name: "MuseBridgeBot",
            username: "muse_bridge_bot",
          },
          ...(overrides?.messageText !== undefined
            ? { text: overrides.messageText }
            : {}),
          ...(overrides?.messageCaption !== undefined
            ? { caption: overrides.messageCaption }
            : {}),
        };

  return {
    update_id: overrides?.updateId ?? 2001,
    callback_query: {
      id: overrides?.callbackQueryId ?? "cbq-1",
      from,
      chat_instance: overrides?.chatInstance ?? "chat-inst-1",
      ...(data !== undefined ? { data } : {}),
      ...(message !== undefined ? { message } : {}),
    },
  };
}
