import type { BridgeCommandContext } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import {
  findLatestSentMediaId,
  readSentMediaArchive,
} from "../../state/media-outbound";
import type { SentMediaFileEntry } from "../../state/media-types";
import {
  loadArchivedMediaFiles,
  sendArchivedMediaExport,
} from "./export-sent-media";

function resolveArchivedMediaEntries(
  commandCtx: BridgeCommandContext,
): readonly SentMediaFileEntry[] | null {
  const { deps, replyToMessage } = commandCtx;
  if (replyToMessage !== undefined) {
    return readSentMediaArchive(
      deps.paths.sentMediaDir,
      replyToMessage.message_id,
    );
  }
  const latestId = findLatestSentMediaId(deps.paths.sentMediaDir);
  if (latestId === null) {
    return null;
  }
  return readSentMediaArchive(deps.paths.sentMediaDir, latestId);
}

export async function handleBridgeFileCommand(
  commandCtx: BridgeCommandContext,
): Promise<void> {
  const { args, locale, chatId, api, reply } = commandCtx;
  if (args.length > 0) {
    await reply(
      translateMessage(locale, "cmd.file.invalidUsage", {
        usage: translateMessage(locale, "cmd.file.usage"),
      }),
      { allowMdButton: false, archive: false },
    );
    return;
  }

  const entries = resolveArchivedMediaEntries(commandCtx);
  const files = loadArchivedMediaFiles(entries);
  if (files.length === 0) {
    await reply(translateMessage(locale, "cmd.file.notFound"), {
      allowMdButton: false,
      archive: false,
    });
    return;
  }

  await sendArchivedMediaExport({ api, chatId, locale, files });
}
