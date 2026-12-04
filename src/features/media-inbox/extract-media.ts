import type { Message, PhotoSize } from "grammy/types";
import type { MediaKind } from "../../state/media-types";

export interface InboundMediaDescriptor {
  readonly kind: MediaKind;
  readonly fileId: string;
  readonly fileName: string | null;
  readonly defaultFileName: string;
  readonly defaultExt: string;
  readonly mimeType: string | null;
  readonly declaredFileSize?: number;
  readonly width?: number;
  readonly height?: number;
  readonly duration?: number;
  readonly isAnimated?: boolean;
  readonly caption: string;
  readonly mediaGroupId?: string;
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function normalizeOptionalString(value: string | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function selectHighestResolutionPhoto(
  photos: readonly PhotoSize[],
): PhotoSize | null {
  let best: PhotoSize | null = null;
  let bestArea = -1;
  for (const photo of photos) {
    const area = Math.max(0, photo.width) * Math.max(0, photo.height);
    if (best === null || area >= bestArea) {
      best = photo;
      bestArea = area;
    }
  }
  return best;
}

function buildCommonMessageMeta(message: Message): {
  readonly caption: string;
  readonly mediaGroupId?: string;
} {
  const caption = typeof message.caption === "string" ? message.caption : "";
  const groupId =
    typeof message.media_group_id === "string" && message.media_group_id.length > 0
      ? message.media_group_id
      : undefined;
  return {
    caption,
    ...(groupId !== undefined ? { mediaGroupId: groupId } : {}),
  };
}

/**
 * Extracts a normalized media descriptor from an inbound Telegram message.
 * Precedence is strictly:
 * photo -> animation -> video -> video_note -> voice -> audio -> sticker -> document
 * so GIFs (which set both animation and document) are always classified as animation.
 */
export function extractInboundMediaDescriptor(
  message: Message,
): InboundMediaDescriptor | null {
  const common = buildCommonMessageMeta(message);

  if (Array.isArray(message.photo) && message.photo.length > 0) {
    const best = selectHighestResolutionPhoto(message.photo);
    if (best !== null) {
      return {
        kind: "photo",
        fileId: best.file_id,
        fileName: null,
        defaultFileName: "photo.jpg",
        defaultExt: ".jpg",
        mimeType: null,
        ...(isNonNegativeSafeInt(best.file_size)
          ? { declaredFileSize: best.file_size }
          : {}),
        ...(isNonNegativeSafeInt(best.width) ? { width: best.width } : {}),
        ...(isNonNegativeSafeInt(best.height) ? { height: best.height } : {}),
        ...common,
      };
    }
  }

  if (message.animation !== undefined) {
    const animation = message.animation;
    return {
      kind: "animation",
      fileId: animation.file_id,
      fileName: normalizeOptionalString(animation.file_name),
      defaultFileName: "animation.mp4",
      defaultExt: ".mp4",
      mimeType: normalizeOptionalString(animation.mime_type),
      ...(isNonNegativeSafeInt(animation.file_size)
        ? { declaredFileSize: animation.file_size }
        : {}),
      ...(isNonNegativeSafeInt(animation.width) ? { width: animation.width } : {}),
      ...(isNonNegativeSafeInt(animation.height) ? { height: animation.height } : {}),
      ...(isNonNegativeSafeInt(animation.duration)
        ? { duration: animation.duration }
        : {}),
      ...common,
    };
  }

  if (message.video !== undefined) {
    const video = message.video;
    return {
      kind: "video",
      fileId: video.file_id,
      fileName: normalizeOptionalString(video.file_name),
      defaultFileName: "video.mp4",
      defaultExt: ".mp4",
      mimeType: normalizeOptionalString(video.mime_type),
      ...(isNonNegativeSafeInt(video.file_size)
        ? { declaredFileSize: video.file_size }
        : {}),
      ...(isNonNegativeSafeInt(video.width) ? { width: video.width } : {}),
      ...(isNonNegativeSafeInt(video.height) ? { height: video.height } : {}),
      ...(isNonNegativeSafeInt(video.duration) ? { duration: video.duration } : {}),
      ...common,
    };
  }

  if (message.video_note !== undefined) {
    const videoNote = message.video_note;
    return {
      kind: "video_note",
      fileId: videoNote.file_id,
      fileName: null,
      defaultFileName: "video-note.mp4",
      defaultExt: ".mp4",
      mimeType: null,
      ...(isNonNegativeSafeInt(videoNote.file_size)
        ? { declaredFileSize: videoNote.file_size }
        : {}),
      ...(isNonNegativeSafeInt(videoNote.length)
        ? { width: videoNote.length, height: videoNote.length }
        : {}),
      ...(isNonNegativeSafeInt(videoNote.duration)
        ? { duration: videoNote.duration }
        : {}),
      ...common,
    };
  }

  if (message.voice !== undefined) {
    const voice = message.voice;
    return {
      kind: "voice",
      fileId: voice.file_id,
      fileName: null,
      defaultFileName: "voice.ogg",
      defaultExt: ".ogg",
      mimeType: normalizeOptionalString(voice.mime_type),
      ...(isNonNegativeSafeInt(voice.file_size)
        ? { declaredFileSize: voice.file_size }
        : {}),
      ...(isNonNegativeSafeInt(voice.duration) ? { duration: voice.duration } : {}),
      ...common,
    };
  }

  if (message.audio !== undefined) {
    const audio = message.audio;
    return {
      kind: "audio",
      fileId: audio.file_id,
      fileName: normalizeOptionalString(audio.file_name),
      defaultFileName: "audio.mp3",
      defaultExt: ".mp3",
      mimeType: normalizeOptionalString(audio.mime_type),
      ...(isNonNegativeSafeInt(audio.file_size)
        ? { declaredFileSize: audio.file_size }
        : {}),
      ...(isNonNegativeSafeInt(audio.duration) ? { duration: audio.duration } : {}),
      ...common,
    };
  }

  if (message.sticker !== undefined) {
    const sticker = message.sticker;
    const isAnimated = sticker.is_animated || sticker.is_video;
    const defaultExt = sticker.is_animated
      ? ".tgs"
      : sticker.is_video
        ? ".webm"
        : ".webp";
    return {
      kind: "sticker",
      fileId: sticker.file_id,
      fileName: null,
      defaultFileName: `sticker${defaultExt}`,
      defaultExt,
      mimeType: null,
      ...(isNonNegativeSafeInt(sticker.file_size)
        ? { declaredFileSize: sticker.file_size }
        : {}),
      ...(isNonNegativeSafeInt(sticker.width) ? { width: sticker.width } : {}),
      ...(isNonNegativeSafeInt(sticker.height) ? { height: sticker.height } : {}),
      isAnimated,
      ...common,
    };
  }

  if (message.document !== undefined) {
    const document = message.document;
    return {
      kind: "document",
      fileId: document.file_id,
      fileName: normalizeOptionalString(document.file_name),
      defaultFileName: "document.bin",
      defaultExt: ".bin",
      mimeType: normalizeOptionalString(document.mime_type),
      ...(isNonNegativeSafeInt(document.file_size)
        ? { declaredFileSize: document.file_size }
        : {}),
      ...common,
    };
  }

  return null;
}
