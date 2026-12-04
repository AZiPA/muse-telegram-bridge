export type MediaKind =
  | "photo"
  | "document"
  | "voice"
  | "audio"
  | "video"
  | "video_note"
  | "animation"
  | "sticker";

export interface MediaAttachment {
  readonly kind: MediaKind;
  readonly path: string;
  readonly file_name: string;
  readonly mime_type: string | null;
  readonly file_size: number;
  readonly width?: number;
  readonly height?: number;
  readonly duration?: number;
  readonly is_animated?: boolean;
}

export interface MessageMediaIndexEntry {
  readonly message_id: number;
  readonly update_id: number;
  readonly media: readonly MediaAttachment[];
  readonly created_at: number;
}

export interface SentMediaFileEntry {
  readonly kind: MediaKind;
  readonly file_name: string;
  readonly path: string;
  readonly mime_type: string | null;
  readonly file_size: number;
}

export interface SentMediaManifest {
  readonly message_id: number;
  readonly files: readonly SentMediaFileEntry[];
  readonly created_at: number;
  readonly update_id?: number;
}

export interface SentMediaFileInput {
  readonly kind: MediaKind;
  readonly fileName: string;
  readonly mimeType: string | null;
  readonly bytes: Uint8Array;
}

export interface MediaPruneLimits {
  readonly retentionHours: number;
  readonly maxStorageMb: number;
  readonly maxEntries: number;
}

export interface MediaPruneResult {
  readonly removedInboundEntries: number;
  readonly removedOutboundEntries: number;
  readonly removedEntries: number;
  readonly removedOrphanIndices: number;
  readonly freedBytes: number;
}

export interface MediaStoreStats {
  readonly entryCount: number;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly oldestAgeSeconds: number | null;
}

export interface MediaStoresStats {
  readonly inbound: MediaStoreStats;
  readonly outbound: MediaStoreStats;
  readonly entryCount: number;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly oldestAgeSeconds: number | null;
}

export interface ClearMediaStoresResult {
  readonly removedEntries: number;
  readonly freedBytes: number;
}
