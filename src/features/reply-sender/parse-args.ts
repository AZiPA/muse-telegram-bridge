import type { EmbedFileArg, OutboundMediaTypeArg, ReplyArgs } from "./types";

const DIGITS_ONLY_PATTERN = /^\d+$/;

export const EMBED_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_RICH_MEDIA_EMBEDS = 50;
export const MAX_TELEGRAM_CAPTION_CHARS = 1024;

export const OUTBOUND_MEDIA_TYPES: readonly OutboundMediaTypeArg[] = [
  "auto",
  "photo",
  "document",
  "video",
  "audio",
  "voice",
];

const OUTBOUND_MEDIA_TYPE_SET: ReadonlySet<string> = new Set(OUTBOUND_MEDIA_TYPES);

export function isOutboundMediaTypeArg(value: string): value is OutboundMediaTypeArg {
  return OUTBOUND_MEDIA_TYPE_SET.has(value);
}

function parsePositiveUpdateId(raw: string): number | null {
  if (!DIGITS_ONLY_PATTERN.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseEmbedSpec(raw: string): EmbedFileArg | null {
  const eqIndex = raw.indexOf("=");
  if (eqIndex <= 0) {
    return null;
  }
  const id = raw.slice(0, eqIndex);
  const filePath = raw.slice(eqIndex + 1);
  if (!EMBED_ID_PATTERN.test(id) || filePath.trim().length === 0) {
    return null;
  }
  return { id, path: filePath };
}

function readFlagValue(
  argv: readonly string[],
  index: number,
  prefix: string,
): { readonly value: string; readonly nextIndex: number } | null {
  const token = argv[index];
  if (token === undefined) return null;
  if (token === prefix) {
    const next = argv[index + 1];
    return next === undefined ? null : { value: next, nextIndex: index + 2 };
  }
  if (token.startsWith(`${prefix}=`)) {
    return { value: token.slice(prefix.length + 1), nextIndex: index + 1 };
  }
  return null;
}

export function parseReplyArgs(argv: readonly string[]): ReplyArgs | null {
  let updateId: number | null = null;
  let react: string | undefined;
  let reactOnly: string | undefined;
  const embeds: EmbedFileArg[] = [];
  const seenEmbedIds = new Set<string>();
  const files: string[] = [];
  let mediaType: OutboundMediaTypeArg | undefined;
  let caption: string | undefined;

  let i = 0;
  while (i < argv.length) {
    const idFlag = readFlagValue(argv, i, "--update-id");
    if (idFlag !== null) {
      if (updateId !== null) return null;
      updateId = parsePositiveUpdateId(idFlag.value);
      if (updateId === null) return null;
      i = idFlag.nextIndex;
      continue;
    }
    const reactFlag = readFlagValue(argv, i, "--react");
    if (reactFlag !== null) {
      const trimmed = reactFlag.value.trim();
      if (react !== undefined || trimmed.length === 0) return null;
      react = trimmed;
      i = reactFlag.nextIndex;
      continue;
    }
    const reactOnlyFlag = readFlagValue(argv, i, "--react-only");
    if (reactOnlyFlag !== null) {
      const trimmed = reactOnlyFlag.value.trim();
      if (reactOnly !== undefined || trimmed.length === 0) return null;
      reactOnly = trimmed;
      i = reactOnlyFlag.nextIndex;
      continue;
    }
    const embedFlag = readFlagValue(argv, i, "--embed");
    if (embedFlag !== null) {
      const parsed = parseEmbedSpec(embedFlag.value);
      if (
        parsed === null ||
        seenEmbedIds.has(parsed.id) ||
        embeds.length >= MAX_RICH_MEDIA_EMBEDS
      ) {
        return null;
      }
      seenEmbedIds.add(parsed.id);
      embeds.push(parsed);
      i = embedFlag.nextIndex;
      continue;
    }
    const fileFlag = readFlagValue(argv, i, "--file");
    if (fileFlag !== null) {
      if (fileFlag.value.trim().length === 0) return null;
      files.push(fileFlag.value);
      i = fileFlag.nextIndex;
      continue;
    }
    const mediaTypeFlag = readFlagValue(argv, i, "--media-type");
    if (mediaTypeFlag !== null) {
      if (!isOutboundMediaTypeArg(mediaTypeFlag.value)) return null;
      if (mediaType !== undefined && mediaType !== mediaTypeFlag.value) return null;
      mediaType = mediaTypeFlag.value;
      i = mediaTypeFlag.nextIndex;
      continue;
    }
    const captionFlag = readFlagValue(argv, i, "--caption");
    if (captionFlag !== null) {
      if (caption !== undefined || captionFlag.value.length > MAX_TELEGRAM_CAPTION_CHARS) {
        return null;
      }
      caption = captionFlag.value;
      i = captionFlag.nextIndex;
      continue;
    }
    return null;
  }

  if (updateId === null || (react !== undefined && reactOnly !== undefined)) {
    return null;
  }
  const hasMediaFlags =
    embeds.length > 0 ||
    files.length > 0 ||
    mediaType !== undefined ||
    caption !== undefined;
  if (reactOnly !== undefined && hasMediaFlags) {
    return null;
  }
  if ((mediaType !== undefined || caption !== undefined) && files.length === 0) {
    return null;
  }

  return {
    updateId,
    ...(react !== undefined ? { react } : {}),
    ...(reactOnly !== undefined ? { reactOnly } : {}),
    ...(embeds.length > 0 ? { embeds } : {}),
    ...(files.length > 0 ? { files } : {}),
    ...(mediaType !== undefined ? { mediaType } : {}),
    ...(caption !== undefined ? { caption } : {}),
  };
}
