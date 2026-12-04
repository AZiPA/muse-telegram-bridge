import { logError } from "../../core";
import type { InboxRecord } from "../../state";
import { normalizeReactionEmoji } from "./normalize-reaction";
import { sendReaction } from "./send-reaction";
import type { SetMessageReactionFn, SleepFn } from "./types";

export async function runBestEffortReaction(
  record: InboxRecord,
  rawEmoji: string,
  botToken: string,
  setMessageReaction: SetMessageReactionFn,
  sleep?: SleepFn,
): Promise<boolean> {
  if (typeof record.message_id !== "number") {
    logError(
      "reply-sender",
      `Skipping reaction: missing message_id for update ${record.id}`,
      undefined,
      botToken,
    );
    return false;
  }
  const emoji = normalizeReactionEmoji(rawEmoji);
  if (emoji === null) {
    logError(
      "reply-sender",
      `Skipping unsupported reaction emoji: ${rawEmoji}`,
      undefined,
      botToken,
    );
    return false;
  }
  try {
    await sendReaction(setMessageReaction, record.chat_id, record.message_id, emoji, sleep);
    return true;
  } catch (error) {
    logError("reply-sender", `Failed sending reaction for update ${record.id}`, error, botToken);
    return false;
  }
}
