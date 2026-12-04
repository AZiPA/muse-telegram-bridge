import { MAX_TELEGRAM_CAPTION_CHARS } from "./parse-args";
import type { DocumentMediaGroupItem } from "./transport";

export const MAX_TELEGRAM_MEDIA_GROUP_ITEMS = 10;

export interface DocumentAlbumFile {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

export type SendDocumentAlbumSingleFn = (
  chatId: number,
  filename: string,
  bytes: Uint8Array,
  caption: string,
  signal?: AbortSignal,
) => Promise<{ readonly message_id: number }>;

export type SendDocumentAlbumGroupFn = (
  chatId: number,
  documents: readonly DocumentMediaGroupItem[],
  signal?: AbortSignal,
) => Promise<readonly { readonly message_id: number }[]>;

export type DocumentAlbumCallWrapper = <T>(
  fn: (signal?: AbortSignal) => Promise<T>,
) => Promise<T>;

export interface SendDocumentAlbumsParams {
  readonly chatId: number;
  readonly files: readonly DocumentAlbumFile[];
  readonly sendDocument: SendDocumentAlbumSingleFn;
  readonly sendMediaGroup: SendDocumentAlbumGroupFn;
  readonly callWithRetry?: DocumentAlbumCallWrapper;
  readonly captionForSingle?: (
    file: DocumentAlbumFile,
    part: number,
    totalParts: number,
  ) => string;
  readonly captionForAlbum?: (
    count: number,
    part: number,
    totalParts: number,
  ) => string;
}

export type SendDocumentAlbumsResult =
  | { readonly ok: true; readonly message_ids: number[] }
  | {
      readonly ok: false;
      readonly error: unknown;
      readonly sent_message_ids: readonly number[];
    };

function truncateCaption(raw: string | undefined): string {
  if (raw === undefined || raw.length === 0) return "";
  return raw.slice(0, MAX_TELEGRAM_CAPTION_CHARS);
}

function splitIntoChunks<T>(
  items: readonly T[],
  chunkSize: number,
): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

export async function sendFilesAsDocumentAlbums(
  params: SendDocumentAlbumsParams,
): Promise<SendDocumentAlbumsResult> {
  if (params.files.length === 0) {
    return { ok: true, message_ids: [] };
  }

  const runCall: DocumentAlbumCallWrapper =
    params.callWithRetry ?? ((fn) => fn(undefined));
  const chunks = splitIntoChunks(params.files, MAX_TELEGRAM_MEDIA_GROUP_ITEMS);
  const totalParts = chunks.length;
  const sentIds: number[] = [];

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    if (chunk === undefined || chunk.length === 0) continue;
    const part = i + 1;

    try {
      if (chunk.length === 1) {
        const single = chunk[0]!;
        const caption = truncateCaption(
          params.captionForSingle?.(single, part, totalParts),
        );
        const sent = await runCall((signal) =>
          params.sendDocument(
            params.chatId,
            single.fileName,
            single.bytes,
            caption,
            signal,
          ),
        );
        sentIds.push(sent.message_id);
      } else {
        const albumCaption = truncateCaption(
          params.captionForAlbum?.(chunk.length, part, totalParts),
        );
        const documents: DocumentMediaGroupItem[] = chunk.map((file, idx) => ({
          filename: file.fileName,
          bytes: file.bytes,
          ...(idx === chunk.length - 1 && albumCaption.length > 0
            ? { caption: albumCaption }
            : {}),
        }));
        const sentMessages = await runCall((signal) =>
          params.sendMediaGroup(params.chatId, documents, signal),
        );
        for (const msg of sentMessages) {
          sentIds.push(msg.message_id);
        }
      }
    } catch (error) {
      return { ok: false, error, sent_message_ids: sentIds };
    }
  }

  return { ok: true, message_ids: sentIds };
}
