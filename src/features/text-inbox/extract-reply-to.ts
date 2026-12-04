import type { Message } from "grammy/types";
import { readMessageMediaByMessageId } from "../../state/media-inbound";
import type { ReplyToContext } from "../../state/types";

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function truncateUtf16Safe(
  value: string,
  maxChars: number,
): { readonly text: string; readonly truncated: boolean } {
  if (value.length <= maxChars) {
    return { text: value, truncated: false };
  }
  let end = Math.max(0, maxChars);
  if (
    end > 0 &&
    isHighSurrogate(value.charCodeAt(end - 1)) &&
    isLowSurrogate(value.charCodeAt(end))
  ) {
    end -= 1;
  }
  return { text: value.slice(0, end), truncated: true };
}

export function extractReplyTo(
  message: Message,
  maxChars: number,
  mediaDir?: string,
): ReplyToContext | undefined {
  const reply = message.reply_to_message;
  if (reply === undefined) {
    return undefined;
  }
  const rawText = reply.text ?? reply.caption ?? null;
  const quote = message.quote?.text ?? null;
  const media =
    mediaDir !== undefined
      ? readMessageMediaByMessageId(mediaDir, reply.message_id)
      : null;
  const mediaField =
    media !== null && media.length > 0 ? { media } : {};

  if (rawText === null) {
    return {
      message_id: reply.message_id,
      from_is_bot: reply.from?.is_bot ?? false,
      username: reply.from?.username ?? null,
      text: null,
      quote,
      truncated: false,
      ...mediaField,
    };
  }
  const { text, truncated } = truncateUtf16Safe(rawText, maxChars);
  return {
    message_id: reply.message_id,
    from_is_bot: reply.from?.is_bot ?? false,
    username: reply.from?.username ?? null,
    text,
    quote,
    truncated,
    ...mediaField,
  };
}
