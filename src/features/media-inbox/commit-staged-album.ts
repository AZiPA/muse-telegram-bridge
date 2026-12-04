import fs from "node:fs";
import type { RuntimeConfig } from "../../config/types";
import type { StagedAlbumGroupSnapshot } from "../../core/album-batch-stager";
import type { FeatureDeps } from "../../core/feature-contract";
import { logError } from "../../core/logger";
import { nowUnixSeconds } from "../../core/time";
import {
  readInboxRecord,
  resolveClaimFilePath,
  writeInboxRecord,
} from "../../state/inbox";
import type { InboxRecord } from "../../state/types";
import { syncAlbumMessageMediaIndicesForMessages } from "./album-inbox";

export function writeCommittedStagedAlbum(
  snapshot: StagedAlbumGroupSnapshot,
  deps: FeatureDeps,
  config: RuntimeConfig,
  pruneBestEffort: (deps: FeatureDeps, config: RuntimeConfig) => void,
): void {
  const ordered = snapshot.items;
  const firstItem = ordered[0];
  if (firstItem === undefined) {
    return;
  }

  const newAttachments = ordered.map((item) => item.attachment);
  const firstCaption =
    ordered.find((item) => item.caption.length > 0)?.caption ?? "";
  const firstReplyTo = ordered.find((item) => item.replyTo !== undefined)?.replyTo;
  const stagedMessageIds = ordered.map((item) => item.messageId);

  let persistedRecord: InboxRecord | null = null;
  let mergedIntoExisting = false;

  if (snapshot.existingRecord !== null) {
    const existingId = snapshot.existingRecord.telegram_update_id;
    const isClaimed = fs.existsSync(
      resolveClaimFilePath(deps.paths.claimsDir, existingId),
    );
    const latestExisting = isClaimed
      ? null
      : readInboxRecord(deps.paths.inboxDir, existingId);
    if (latestExisting !== null) {
      const mergedText =
        latestExisting.text.length > 0 ? latestExisting.text : firstCaption;
      const mergedMedia = [
        ...(latestExisting.media ?? []),
        ...newAttachments,
      ];
      const mergedReplyTo = latestExisting.reply_to ?? firstReplyTo;
      persistedRecord = {
        ...latestExisting,
        text: mergedText,
        media: mergedMedia,
        ...(mergedReplyTo !== undefined ? { reply_to: mergedReplyTo } : {}),
      };
      writeInboxRecord(deps.paths.inboxDir, persistedRecord);
      mergedIntoExisting = true;
    }
  }

  if (persistedRecord === null) {
    const recordUpdateId =
      snapshot.existingRecord === null
        ? snapshot.targetUpdateId
        : snapshot.firstUpdateId;
    persistedRecord = {
      id: recordUpdateId,
      telegram_update_id: recordUpdateId,
      chat_id: snapshot.chatId,
      user_id: firstItem.userId,
      username: firstItem.username,
      text: firstCaption,
      ts: firstItem.ts,
      message_id: firstItem.messageId,
      ...(firstReplyTo !== undefined ? { reply_to: firstReplyTo } : {}),
      media: newAttachments,
      media_group_id: snapshot.mediaGroupId,
    };
    writeInboxRecord(deps.paths.inboxDir, persistedRecord);
  }

  const committedMedia = persistedRecord.media ?? newAttachments;
  try {
    syncAlbumMessageMediaIndicesForMessages(
      deps.paths.mediaDir,
      snapshot.targetUpdateId,
      persistedRecord.message_id,
      stagedMessageIds,
      committedMedia,
      nowUnixSeconds(),
      mergedIntoExisting,
    );
  } catch (error) {
    logError(
      "media-inbox",
      `Failed writing by-message media indices for staged album ${snapshot.mediaGroupId}`,
      error,
      deps.env.botToken,
    );
  }

  pruneBestEffort(deps, config);
}
