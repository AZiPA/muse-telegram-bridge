import type { InboxRecord } from "../../state";
import { normalizeReactionEmoji } from "./normalize-reaction";
import { failReply } from "./resolve-target";
import { sendReaction } from "./send-reaction";
import type { ReplyResult, SetMessageReactionFn, SleepFn } from "./types";

export interface RunReactOnlyParams {
  readonly record: InboxRecord;
  readonly rawEmoji: string;
  readonly botToken: string;
  readonly setMessageReaction: SetMessageReactionFn;
  readonly sleep?: SleepFn;
}

export async function runReactOnly(params: RunReactOnlyParams): Promise<ReplyResult> {
  if (typeof params.record.message_id !== "number") {
    return failReply(
      `Inbox record ${params.record.id} does not include message_id for reaction`,
      undefined,
      params.botToken,
    );
  }
  const emoji = normalizeReactionEmoji(params.rawEmoji);
  if (emoji === null) {
    return failReply(
      `Unsupported Telegram reaction emoji: ${params.rawEmoji}`,
      undefined,
      params.botToken,
    );
  }
  try {
    await sendReaction(
      params.setMessageReaction,
      params.record.chat_id,
      params.record.message_id,
      emoji,
      params.sleep,
    );
  } catch (error) {
    return failReply(
      `Failed sending reaction for update ${params.record.id}`,
      error,
      params.botToken,
    );
  }
  return { ok: true, reacted: true, emoji };
}
