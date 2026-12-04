import fs from "node:fs";
import type { Api } from "grammy";
import { translateMessage } from "../../i18n/translate";
import type { LocaleCode } from "../../i18n/types";
import type { SentMediaFileEntry } from "../../state/media-types";
import { sendFilesAsDocumentAlbums } from "../reply-sender/send-document-albums";
import type { DocumentAlbumFile } from "../reply-sender/send-document-albums";
import { createTelegramTransport } from "../reply-sender/transport";

export interface SendArchivedMediaExportParams {
  readonly api: Api;
  readonly chatId: number;
  readonly locale: LocaleCode;
  readonly files: readonly DocumentAlbumFile[];
}

export function loadArchivedMediaFiles(
  entries: readonly SentMediaFileEntry[] | null,
): DocumentAlbumFile[] {
  if (entries === null || entries.length === 0) {
    return [];
  }
  const loaded: DocumentAlbumFile[] = [];
  for (const entry of entries) {
    try {
      const buffer = fs.readFileSync(entry.path);
      if (buffer.byteLength === 0) continue;
      const bytes = new Uint8Array(
        buffer.buffer,
        buffer.byteOffset,
        buffer.byteLength,
      );
      loaded.push({ fileName: entry.file_name, bytes });
    } catch {
      continue;
    }
  }
  return loaded;
}

export async function sendArchivedMediaExport(
  params: SendArchivedMediaExportParams,
): Promise<void> {
  const transport = createTelegramTransport(params.api);
  const result = await sendFilesAsDocumentAlbums({
    chatId: params.chatId,
    files: params.files,
    sendDocument: (chatId, filename, bytes, caption, signal) =>
      transport.sendDocument(chatId, filename, bytes, caption, signal),
    sendMediaGroup: (chatId, documents, signal) =>
      transport.sendMediaGroup(chatId, documents, signal),
    captionForSingle: (file) =>
      translateMessage(params.locale, "cmd.file.exportCaptionSingle", {
        filename: file.fileName,
      }),
    captionForAlbum: (count, part, total) =>
      translateMessage(params.locale, "cmd.file.exportCaptionAlbum", {
        count,
        part,
        total,
      }),
  });
  if (!result.ok) {
    throw result.error;
  }
}
