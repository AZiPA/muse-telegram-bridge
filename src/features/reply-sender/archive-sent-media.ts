import { logError } from "../../core";
import { pruneMediaStores, writeSentMediaArchive } from "../../state";
import type { SentMediaFileInput } from "../../state";

export interface SentMediaArchiveConfig {
  readonly mediaDir: string;
  readonly sentMediaDir: string;
  readonly retentionHours: number;
  readonly maxStorageMb: number;
  readonly maxEntries: number;
  readonly updateId?: number;
}

export function archiveSentMediaBestEffort(
  archive: SentMediaArchiveConfig | undefined,
  messageId: number,
  files: readonly SentMediaFileInput[],
  botToken?: string,
): void {
  if (archive === undefined || files.length === 0) return;

  try {
    writeSentMediaArchive(
      archive.sentMediaDir,
      messageId,
      files,
      archive.updateId,
    );
  } catch (error) {
    logError(
      "reply-sender",
      "Failed persisting sent-media entry after successful delivery",
      error,
      botToken,
    );
    return;
  }

  try {
    pruneMediaStores(archive.mediaDir, archive.sentMediaDir, {
      retentionHours: archive.retentionHours,
      maxStorageMb: archive.maxStorageMb,
      maxEntries: archive.maxEntries,
    });
  } catch (error) {
    logError(
      "reply-sender",
      "Failed pruning media stores after archiving outbound media",
      error,
      botToken,
    );
  }
}
