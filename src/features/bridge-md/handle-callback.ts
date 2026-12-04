import type { Context, NextFunction } from "grammy";
import { resolveRuntimeConfig } from "../../config/load-runtime";
import type { FeatureDeps } from "../../core/feature-contract";
import { logError } from "../../core/logger";
import { translateMessage } from "../../i18n/translate";
import { readSentArchiveText } from "../../state/read-sent-archive";
import { MD_CALLBACK_DATA } from "../reply-sender/md-button";
import { sanitizeMarkdownFilename } from "./sanitize-filename";
import { sendMarkdownExport } from "./send-export";

async function answerCallbackBestEffort(
  ctx: Context,
  deps: FeatureDeps,
  options?: { readonly text: string; readonly show_alert: true },
): Promise<void> {
  try {
    await (options === undefined
      ? ctx.answerCallbackQuery()
      : ctx.answerCallbackQuery(options));
  } catch (error) {
    logError(
      "bridge-md",
      "Failed to answer callback query",
      error,
      deps.env.botToken,
    );
  }
}

export async function handleBridgeMdCallback(
  ctx: Context,
  next: NextFunction,
  deps: FeatureDeps,
): Promise<void> {
  const query = ctx.callbackQuery;
  if (query?.data !== MD_CALLBACK_DATA) {
    await next();
    return;
  }
  const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
  const locale = config.locale;
  const msg = query.message;
  if (msg === undefined) {
    await answerCallbackBestEffort(ctx, deps, {
      text: translateMessage(locale, "cmd.md.notFound"),
      show_alert: true,
    });
    return;
  }
  const archived = readSentArchiveText(deps.paths.sentArchiveDir, msg.message_id);
  const fallbackText =
    msg.date !== 0 ? (msg.text ?? msg.caption ?? null) : null;
  const markdown = archived ?? fallbackText;
  if (markdown === null || markdown.length === 0) {
    await answerCallbackBestEffort(ctx, deps, {
      text: translateMessage(locale, "cmd.md.notFound"),
      show_alert: true,
    });
    return;
  }
  await answerCallbackBestEffort(ctx, deps);
  await sendMarkdownExport({
    api: ctx.api,
    chatId: msg.chat.id,
    locale,
    filename: sanitizeMarkdownFilename(undefined, msg.message_id),
    markdown,
  });
}
