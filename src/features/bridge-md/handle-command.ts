import type { BridgeCommandContext } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import { readSentArchiveText } from "../../state/read-sent-archive";
import { findLatestSentArchiveId } from "../../state/sent-archive-files";
import { sanitizeMarkdownFilename } from "./sanitize-filename";
import { sendMarkdownExport } from "./send-export";

interface ResolvedExportTarget {
  readonly targetId: number;
  readonly markdown: string;
}

function resolveCommandExportTarget(
  commandCtx: BridgeCommandContext,
): ResolvedExportTarget | null {
  const { deps, replyToMessage } = commandCtx;
  if (replyToMessage !== undefined) {
    const targetId = replyToMessage.message_id;
    const archived = readSentArchiveText(deps.paths.sentArchiveDir, targetId);
    const markdown =
      archived ?? replyToMessage.text ?? replyToMessage.caption ?? null;
    if (markdown === null || markdown.length === 0) {
      return null;
    }
    return { targetId, markdown };
  }
  const latestId = findLatestSentArchiveId(deps.paths.sentArchiveDir);
  if (latestId === null) {
    return null;
  }
  const markdown = readSentArchiveText(deps.paths.sentArchiveDir, latestId);
  if (markdown === null || markdown.length === 0) {
    return null;
  }
  return { targetId: latestId, markdown };
}

export async function handleBridgeMdCommand(
  commandCtx: BridgeCommandContext,
): Promise<void> {
  const { args, locale, chatId, api, reply } = commandCtx;
  if (args.length > 1) {
    await reply(
      translateMessage(locale, "cmd.md.invalidUsage", {
        usage: translateMessage(locale, "cmd.md.usage"),
      }),
      { allowMdButton: false, archive: false },
    );
    return;
  }
  const target = resolveCommandExportTarget(commandCtx);
  if (target === null) {
    await reply(translateMessage(locale, "cmd.md.notFound"), {
      allowMdButton: false,
      archive: false,
    });
    return;
  }
  const filename = sanitizeMarkdownFilename(args[0], target.targetId);
  await sendMarkdownExport({
    api,
    chatId,
    locale,
    filename,
    markdown: target.markdown,
  });
}
