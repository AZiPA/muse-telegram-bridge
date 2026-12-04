import { loadBridgeEnv, resolveRuntimeConfig } from "../../config";
import type { BridgeEnv, RuntimeConfig } from "../../config";
import { logError, redactSecrets, resolveStatePaths } from "../../core";
import type { StatePaths } from "../../core";
import { readInboxRecord } from "../../state";
import type { InboxRecord } from "../../state";
import type { ReplyFailureResult } from "./types";

export interface ResolvedReplyTarget {
  readonly ok: true;
  readonly paths: StatePaths;
  readonly env: BridgeEnv;
  readonly config: RuntimeConfig;
  readonly record: InboxRecord;
}

export function failReply(
  message: string,
  error?: unknown,
  token?: string,
  sentMessageIds?: readonly number[],
): ReplyFailureResult {
  logError("reply-sender", message, error, token);
  const raw =
    error === undefined
      ? message
      : `${message}: ${error instanceof Error ? error.message : String(error)}`;
  return {
    ok: false,
    error: redactSecrets(raw, token),
    ...(sentMessageIds !== undefined && sentMessageIds.length > 0
      ? { sent_message_ids: sentMessageIds }
      : {}),
  };
}

export function resolveReplyTarget(
  bridgeRoot: string,
  updateId: number,
): ResolvedReplyTarget | ReplyFailureResult {
  const paths = resolveStatePaths(bridgeRoot);
  const env = loadBridgeEnv(paths.bridgeEnv);
  if (env === null) {
    return failReply("Failed to load bridge.env");
  }
  const config = resolveRuntimeConfig(paths.configOverridesFile);
  if (!Number.isSafeInteger(updateId) || updateId <= 0) {
    return failReply(`Invalid update ID: ${String(updateId)}`, undefined, env.botToken);
  }
  const record = readInboxRecord(paths.inboxDir, updateId);
  if (record === null) {
    return failReply(
      `Inbox record ${updateId} is missing or invalid`,
      undefined,
      env.botToken,
    );
  }
  if (record.chat_id !== env.allowedChatId) {
    return failReply(
      `Inbox record ${updateId} chat_id does not match ALLOWED_CHAT_ID`,
      undefined,
      env.botToken,
    );
  }
  return { ok: true, paths, env, config, record };
}
