import type { Context, NextFunction } from "grammy";
import { resolveRuntimeConfig } from "../../config/load-runtime";
import type { FeatureDeps } from "../../core/feature-contract";
import { logError } from "../../core/logger";
import { translateMessage } from "../../i18n/translate";
import { readSentMediaArchive } from "../../state/media-outbound";
import { FILE_CALLBACK_DATA } from "../reply-sender/md-button";
import {
  loadArchivedMediaFiles,
  sendArchivedMediaExport,
} from "./export-sent-media";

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
      "bridge-file",
      "Failed to answer callback query",
      error,
      deps.env.botToken,
    );
  }
}

export async function handleBridgeFileCallback(
  ctx: Context,
  next: NextFunction,
  deps: FeatureDeps,
): Promise<void> {
  const query = ctx.callbackQuery;
  if (query?.data !== FILE_CALLBACK_DATA) {
    await next();
    return;
  }

  const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
  const locale = config.locale;
  const msg = query.message;
  if (msg === undefined) {
    await answerCallbackBestEffort(ctx, deps, {
      text: translateMessage(locale, "cmd.file.notFound"),
      show_alert: true,
    });
    return;
  }

  const entries = readSentMediaArchive(deps.paths.sentMediaDir, msg.message_id);
  const files = loadArchivedMediaFiles(entries);
  if (files.length === 0) {
    await answerCallbackBestEffort(ctx, deps, {
      text: translateMessage(locale, "cmd.file.notFound"),
      show_alert: true,
    });
    return;
  }

  await answerCallbackBestEffort(ctx, deps);
  await sendArchivedMediaExport({
    api: ctx.api,
    chatId: msg.chat.id,
    locale,
    files,
  });
}
