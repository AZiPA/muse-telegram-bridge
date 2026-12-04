import type { InlineKeyboardButton, InlineKeyboardMarkup } from "grammy/types";
import type { RuntimeConfig } from "../../config";
import { countUnicodeChars } from "./count-chars";

export const MD_CALLBACK_DATA = "bridge:md";
export const FILE_CALLBACK_DATA = "bridge:file";

export interface ActionReplyMarkupOptions {
  readonly includeMd: boolean;
  readonly mdLabel?: string;
  readonly includeFile: boolean;
  readonly fileLabel?: string;
}

export function shouldAttachMdButton(
  rawText: string,
  config: Pick<RuntimeConfig, "mdButtonEnabled" | "mdButtonMinChars">,
  allowMdButton?: boolean,
): boolean {
  return (
    allowMdButton !== false &&
    config.mdButtonEnabled &&
    countUnicodeChars(rawText) >= config.mdButtonMinChars
  );
}

export function buildMdReplyMarkup(label: string): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: label, callback_data: MD_CALLBACK_DATA }]],
  };
}

export function buildActionReplyMarkup(
  options: ActionReplyMarkupOptions,
): InlineKeyboardMarkup | undefined {
  const row: InlineKeyboardButton[] = [];
  if (
    options.includeMd &&
    options.mdLabel !== undefined &&
    options.mdLabel.length > 0
  ) {
    row.push({ text: options.mdLabel, callback_data: MD_CALLBACK_DATA });
  }
  if (
    options.includeFile &&
    options.fileLabel !== undefined &&
    options.fileLabel.length > 0
  ) {
    row.push({ text: options.fileLabel, callback_data: FILE_CALLBACK_DATA });
  }
  return row.length > 0 ? { inline_keyboard: [row] } : undefined;
}
