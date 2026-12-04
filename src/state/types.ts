import type { BotFullInfo } from "grammy/types";
import type { MediaAttachment } from "./media-types";

export type { BotFullInfo };
export type {
  ClearMediaStoresResult,
  MediaAttachment,
  MediaKind,
  MediaPruneLimits,
  MediaPruneResult,
  MediaStoresStats,
  MediaStoreStats,
  MessageMediaIndexEntry,
  SentMediaFileEntry,
  SentMediaFileInput,
  SentMediaManifest,
} from "./media-types";

/** Alias for grammy@1.48.0 getMe() return type (previously UserFromGetMe). */
export type UserFromGetMe = BotFullInfo;

export interface ReplyToContext {
  readonly message_id: number;
  readonly from_is_bot: boolean;
  readonly username: string | null;
  readonly text: string | null;
  readonly quote: string | null;
  readonly truncated: boolean;
  readonly media?: readonly MediaAttachment[];
}

export interface InboxRecord {
  readonly id: number;
  readonly telegram_update_id: number;
  readonly chat_id: number;
  readonly user_id: number;
  readonly username: string | null;
  readonly text: string;
  readonly ts: string;
  readonly message_id?: number;
  readonly reply_to?: ReplyToContext;
  readonly media?: readonly MediaAttachment[];
  readonly media_group_id?: string;
}

export interface QueueSnapshot {
  readonly inboxCount: number;
  readonly claimsCount: number;
  readonly deadCount: number;
}

export interface BotInfoCache {
  readonly botId: number;
  readonly botInfo: UserFromGetMe;
  readonly cachedAt: number;
}

export interface DaemonStatusSnapshot {
  readonly pid: number | null;
  readonly heartbeatAt: number | null;
}

export type SentArchiveDeliveryMode = "rich" | "plain" | "chunked" | "document";

export interface SentArchivePrimary {
  readonly message_id: number;
  readonly text: string;
  readonly created_at: number;
  readonly update_id?: number;
  readonly mode?: SentArchiveDeliveryMode;
  readonly is_rtl?: boolean;
}

export interface SentArchiveAlias {
  readonly message_id: number;
  readonly alias_of: number;
  readonly created_at: number;
}

export type SentArchiveRecord = SentArchivePrimary | SentArchiveAlias;
