import type { Update } from "grammy/types";
import type { InboxRecord, MediaAttachment, ReplyToContext } from "../state/types";

export interface StagedAlbumItem {
  readonly updateId: number;
  readonly messageId: number;
  readonly userId: number;
  readonly username: string | null;
  readonly caption: string;
  readonly ts: string;
  readonly attachment: MediaAttachment;
  readonly replyTo?: ReplyToContext;
}

export interface StagedAlbumGroupSnapshot {
  readonly key: string;
  readonly chatId: number;
  readonly mediaGroupId: string;
  readonly firstUpdateId: number;
  readonly targetUpdateId: number;
  readonly existingRecord: InboxRecord | null;
  readonly items: readonly StagedAlbumItem[];
}

export interface ReservedAlbumFileSlot {
  readonly targetUpdateId: number;
  readonly fileIndex: number;
}

export type CommitStagedAlbumFn = (group: StagedAlbumGroupSnapshot) => void;

export interface AlbumBatchStager {
  beginBatch(pendingUpdates: readonly Update[]): void;
  markUpdateStarted(updateId: number): void;
  getStagedGroup(
    chatId: number,
    mediaGroupId: string,
    updateId: number,
  ): StagedAlbumGroupSnapshot | null;
  claimTypingForGroup(chatId: number, mediaGroupId: string): boolean;
  hasStagedMessageId(
    chatId: number,
    mediaGroupId: string,
    messageId: number,
  ): boolean;
  reserveFileSlot(
    chatId: number,
    mediaGroupId: string,
    existingUnclaimed: InboxRecord | null,
  ): ReservedAlbumFileSlot | null;
  addStagedItem(
    chatId: number,
    mediaGroupId: string,
    item: StagedAlbumItem,
    commitFn: CommitStagedAlbumFn,
  ): void;
  markUpdateFinished(updateId: number): void;
  hasActiveStagedAlbum(): boolean;
  discardGroup(chatId: number, mediaGroupId: string): void;
  clear(): void;
}

interface MutableStagedGroup {
  readonly key: string;
  readonly chatId: number;
  readonly mediaGroupId: string;
  readonly firstUpdateId: number;
  targetUpdateId: number;
  targetResolved: boolean;
  nextFileIndex: number;
  existingRecord: InboxRecord | null;
  readonly remainingUpdateIds: Set<number>;
  started: boolean;
  typingSent: boolean;
  readonly items: StagedAlbumItem[];
  readonly messageIds: Set<number>;
  commitFn: CommitStagedAlbumFn | null;
  committed: boolean;
}

function buildGroupKey(chatId: number, mediaGroupId: string): string {
  return `${chatId}:${mediaGroupId}`;
}

function buildSnapshot(group: MutableStagedGroup): StagedAlbumGroupSnapshot {
  const orderedItems = [...group.items].sort((a, b) => a.updateId - b.updateId);
  return {
    key: group.key,
    chatId: group.chatId,
    mediaGroupId: group.mediaGroupId,
    firstUpdateId: group.firstUpdateId,
    targetUpdateId: group.targetUpdateId,
    existingRecord: group.existingRecord,
    items: orderedItems,
  };
}

export function createAlbumBatchStager(): AlbumBatchStager {
  const groupsByKey = new Map<string, MutableStagedGroup>();
  const updateToGroupKey = new Map<number, string>();

  function clear(): void {
    groupsByKey.clear();
    updateToGroupKey.clear();
  }

  function beginBatch(pendingUpdates: readonly Update[]): void {
    clear();

    const buckets = new Map<
      string,
      { readonly chatId: number; readonly mediaGroupId: string; readonly updateIds: Set<number> }
    >();

    for (const update of pendingUpdates) {
      const message = update.message;
      if (message === undefined) {
        continue;
      }
      const mediaGroupId = message.media_group_id;
      const chatId = message.chat?.id;
      if (
        typeof mediaGroupId !== "string" ||
        mediaGroupId.length === 0 ||
        typeof chatId !== "number"
      ) {
        continue;
      }
      const key = buildGroupKey(chatId, mediaGroupId);
      let bucket = buckets.get(key);
      if (bucket === undefined) {
        bucket = { chatId, mediaGroupId, updateIds: new Set<number>() };
        buckets.set(key, bucket);
      }
      bucket.updateIds.add(update.update_id);
    }

    for (const [key, bucket] of buckets.entries()) {
      if (bucket.updateIds.size < 2) {
        continue;
      }
      const sortedIds = [...bucket.updateIds].sort((a, b) => a - b);
      const firstUpdateId = sortedIds[0];
      if (firstUpdateId === undefined) {
        continue;
      }
      const group: MutableStagedGroup = {
        key,
        chatId: bucket.chatId,
        mediaGroupId: bucket.mediaGroupId,
        firstUpdateId,
        targetUpdateId: firstUpdateId,
        targetResolved: false,
        nextFileIndex: 1,
        existingRecord: null,
        remainingUpdateIds: new Set<number>(sortedIds),
        started: false,
        typingSent: false,
        items: [],
        messageIds: new Set<number>(),
        commitFn: null,
        committed: false,
      };
      groupsByKey.set(key, group);
      for (const updateId of sortedIds) {
        updateToGroupKey.set(updateId, key);
      }
    }
  }

  function markUpdateStarted(updateId: number): void {
    const key = updateToGroupKey.get(updateId);
    if (key === undefined) {
      return;
    }
    const group = groupsByKey.get(key);
    if (group !== undefined && group.remainingUpdateIds.has(updateId)) {
      group.started = true;
    }
  }

  function getStagedGroup(
    chatId: number,
    mediaGroupId: string,
    updateId: number,
  ): StagedAlbumGroupSnapshot | null {
    const key = updateToGroupKey.get(updateId);
    if (key === undefined) {
      return null;
    }
    const group = groupsByKey.get(key);
    if (
      group === undefined ||
      group.chatId !== chatId ||
      group.mediaGroupId !== mediaGroupId ||
      !group.remainingUpdateIds.has(updateId)
    ) {
      return null;
    }
    group.started = true;
    return buildSnapshot(group);
  }

  function claimTypingForGroup(chatId: number, mediaGroupId: string): boolean {
    const group = groupsByKey.get(buildGroupKey(chatId, mediaGroupId));
    if (group === undefined || group.typingSent) {
      return false;
    }
    group.typingSent = true;
    return true;
  }

  function hasStagedMessageId(
    chatId: number,
    mediaGroupId: string,
    messageId: number,
  ): boolean {
    const group = groupsByKey.get(buildGroupKey(chatId, mediaGroupId));
    return group !== undefined && group.messageIds.has(messageId);
  }

  function reserveFileSlot(
    chatId: number,
    mediaGroupId: string,
    existingUnclaimed: InboxRecord | null,
  ): ReservedAlbumFileSlot | null {
    const group = groupsByKey.get(buildGroupKey(chatId, mediaGroupId));
    if (group === undefined) {
      return null;
    }
    if (!group.targetResolved) {
      group.targetResolved = true;
      if (existingUnclaimed !== null) {
        group.existingRecord = existingUnclaimed;
        group.targetUpdateId = existingUnclaimed.telegram_update_id;
        group.nextFileIndex = (existingUnclaimed.media?.length ?? 0) + 1;
      } else {
        group.existingRecord = null;
        group.targetUpdateId = group.firstUpdateId;
        group.nextFileIndex = 1;
      }
    }
    const fileIndex = group.nextFileIndex;
    group.nextFileIndex += 1;
    return {
      targetUpdateId: group.targetUpdateId,
      fileIndex,
    };
  }

  function addStagedItem(
    chatId: number,
    mediaGroupId: string,
    item: StagedAlbumItem,
    commitFn: CommitStagedAlbumFn,
  ): void {
    const group = groupsByKey.get(buildGroupKey(chatId, mediaGroupId));
    if (group === undefined) {
      return;
    }
    group.items.push(item);
    group.messageIds.add(item.messageId);
    group.commitFn = commitFn;
  }

  function markUpdateFinished(updateId: number): void {
    const key = updateToGroupKey.get(updateId);
    if (key === undefined) {
      return;
    }
    const group = groupsByKey.get(key);
    if (group === undefined) {
      return;
    }
    group.started = true;
    if (!group.remainingUpdateIds.delete(updateId)) {
      return;
    }
    if (group.remainingUpdateIds.size > 0) {
      return;
    }
    if (!group.committed && group.items.length > 0 && group.commitFn !== null) {
      group.commitFn(buildSnapshot(group));
      group.committed = true;
    }
    groupsByKey.delete(key);
  }

  function hasActiveStagedAlbum(): boolean {
    for (const group of groupsByKey.values()) {
      if (group.started && group.remainingUpdateIds.size > 0) {
        return true;
      }
    }
    return false;
  }

  function discardGroup(chatId: number, mediaGroupId: string): void {
    const key = buildGroupKey(chatId, mediaGroupId);
    groupsByKey.delete(key);
  }

  return {
    beginBatch,
    markUpdateStarted,
    getStagedGroup,
    claimTypingForGroup,
    hasStagedMessageId,
    reserveFileSlot,
    addStagedItem,
    markUpdateFinished,
    hasActiveStagedAlbum,
    discardGroup,
    clear,
  };
}
