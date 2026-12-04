import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureDirSync, resolveStatePaths, writeFileAtomic } from "../core";
import type { StatePaths } from "../core";
import {
  deleteInboxAndClaim,
  extractBotIdFromToken,
  hasFreshPendingInbox,
  hasInboxRecord,
  isIdleResetDue,
  readCachedBotInfo,
  readDaemonHeartbeat,
  readDaemonPid,
  readDaemonStatus,
  readInboxRecord,
  readLastUpdateAt,
  readOffset,
  readQueueDetails,
  readQueueSnapshot,
  resolveClaimFilePath,
  resolveInboxFilePath,
  retryDeadMessage,
  writeCachedBotInfo,
  writeDaemonHeartbeat,
  writeDaemonPid,
  writeExpectedChatId,
  writeInboxRecord,
  writeLastUpdateAt,
  writeOffset,
} from "./index";
import type { InboxRecord, MediaAttachment, UserFromGetMe } from "./index";

function createSampleBotInfo(id: number): UserFromGetMe {
  return {
    id,
    is_bot: true,
    first_name: "MuseBridgeBot",
    username: "muse_bridge_bot",
    can_join_groups: false,
    can_read_all_group_messages: false,
    supports_guest_queries: false,
    supports_inline_queries: false,
    needs_inline_query_location: false,
    can_connect_to_business: false,
    has_main_web_app: false,
    has_topics_enabled: false,
    allows_users_to_create_topics: false,
    has_topic_sidebar: false,
    can_manage_bots: false,
    supports_join_request_queries: false,
  };
}

describe("state persistence modules", () => {
  let tempDir: string;
  let paths: StatePaths;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-state-test-"));
    paths = resolveStatePaths(tempDir);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("reads and writes offset atomically and defaults to 0 on missing or corrupt files", () => {
    expect(readOffset(paths.offsetFile)).toBe(0);

    writeOffset(paths.offsetFile, 42015);
    expect(readOffset(paths.offsetFile)).toBe(42015);

    writeFileAtomic(paths.offsetFile, "not-a-number\n");
    expect(readOffset(paths.offsetFile)).toBe(0);

    writeFileAtomic(paths.offsetFile, "-5\n");
    expect(readOffset(paths.offsetFile)).toBe(0);

    expect(() => writeOffset(paths.offsetFile, -1)).toThrow(RangeError);
    expect(() => writeOffset(paths.offsetFile, 1.5)).toThrow(RangeError);
  });

  it("reads and writes last-update timestamp and enforces idle reset boundary", () => {
    expect(readLastUpdateAt(paths.lastUpdateFile)).toBe(0);

    const baseTime = 1_750_000_000;
    writeLastUpdateAt(paths.lastUpdateFile, baseTime);
    expect(readLastUpdateAt(paths.lastUpdateFile)).toBe(baseTime);

    writeFileAtomic(paths.lastUpdateFile, `${baseTime + 50}\n`);
    expect(readLastUpdateAt(paths.lastUpdateFile)).toBe(baseTime + 50);

    writeFileAtomic(paths.lastUpdateFile, "{corrupt json");
    expect(readLastUpdateAt(paths.lastUpdateFile)).toBe(0);

    const sixDays = 6 * 86_400;
    expect(isIdleResetDue(0, baseTime + sixDays + 100, 6)).toBe(false);
    expect(isIdleResetDue(baseTime, baseTime + sixDays, 6)).toBe(false);
    expect(isIdleResetDue(baseTime, baseTime + sixDays + 1, 6)).toBe(true);
  });

  it("writes expected chat ID atomically for positive and negative chat IDs", () => {
    writeExpectedChatId(paths.expectedChatFile, 987654321);
    expect(fs.readFileSync(paths.expectedChatFile, "utf8").trim()).toBe("987654321");

    writeExpectedChatId(paths.expectedChatFile, -1001234567890);
    expect(fs.readFileSync(paths.expectedChatFile, "utf8").trim()).toBe(
      "-1001234567890",
    );

    expect(() => writeExpectedChatId(paths.expectedChatFile, 12.34)).toThrow(RangeError);
  });

  it("extracts bot ID from token, caches botInfo, recovers from corruption, and auto-invalidates on mismatch", () => {
    expect(extractBotIdFromToken("123456789:AAH_testToken")).toBe(123456789);
    expect(extractBotIdFromToken("bad-token-no-colon")).toBeNull();
    expect(extractBotIdFromToken("abc:AAH_testToken")).toBeNull();
    expect(extractBotIdFromToken("0:AAH_testToken")).toBeNull();
    expect(extractBotIdFromToken("12345:")).toBeNull();
    expect(extractBotIdFromToken(":AAH_testToken")).toBeNull();

    expect(readCachedBotInfo(paths.botInfoCacheFile, 123456789)).toBeNull();

    const botInfo = createSampleBotInfo(123456789);
    writeCachedBotInfo(paths.botInfoCacheFile, 123456789, botInfo);
    expect(readCachedBotInfo(paths.botInfoCacheFile, 123456789)).toEqual(botInfo);

    // Mismatch auto-invalidates stale cache
    expect(readCachedBotInfo(paths.botInfoCacheFile, 999888777)).toBeNull();
    expect(fs.existsSync(paths.botInfoCacheFile)).toBe(false);

    // Corrupt JSON recovery
    writeFileAtomic(paths.botInfoCacheFile, "{invalid-json");
    expect(readCachedBotInfo(paths.botInfoCacheFile, 123456789)).toBeNull();
    expect(fs.existsSync(paths.botInfoCacheFile)).toBe(false);
  });

  it("reads and writes daemon PID, heartbeat, and combined status snapshot", () => {
    expect(readDaemonPid(paths.daemonPidFile)).toBeNull();
    expect(readDaemonHeartbeat(paths.daemonHeartbeatFile)).toBeNull();
    expect(readDaemonStatus(paths)).toEqual({ pid: null, heartbeatAt: null });

    writeDaemonPid(paths.daemonPidFile, 43210);
    writeDaemonHeartbeat(paths.daemonHeartbeatFile, 1_750_000_123);
    expect(readDaemonPid(paths.daemonPidFile)).toBe(43210);
    expect(readDaemonHeartbeat(paths.daemonHeartbeatFile)).toBe(1_750_000_123);
    expect(readDaemonStatus(paths)).toEqual({
      pid: 43210,
      heartbeatAt: 1_750_000_123,
    });

    writeFileAtomic(paths.daemonPidFile, "0\n");
    writeFileAtomic(paths.daemonHeartbeatFile, "corrupt\n");
    expect(readDaemonStatus(paths)).toEqual({ pid: null, heartbeatAt: null });
  });

  it("manages inbox records with exact 7 contract fields, validation, traversal protection, and deletion", () => {
    const record: InboxRecord = {
      id: 1001,
      telegram_update_id: 1001,
      chat_id: 555000,
      user_id: 555000,
      username: null,
      text: "Hello bridge",
      ts: "2026-01-01T00:00:00.000Z",
    };

    expect(hasInboxRecord(paths.inboxDir, 1001)).toBe(false);
    writeInboxRecord(paths.inboxDir, record);
    expect(hasInboxRecord(paths.inboxDir, 1001)).toBe(true);

    const rawParsed = JSON.parse(
      fs.readFileSync(resolveInboxFilePath(paths.inboxDir, 1001), "utf8"),
    ) as Record<string, unknown>;
    expect(Object.keys(rawParsed).sort()).toEqual([
      "chat_id",
      "id",
      "telegram_update_id",
      "text",
      "ts",
      "user_id",
      "username",
    ]);
    expect(rawParsed.username).toBeNull();

    expect(readInboxRecord(paths.inboxDir, 1001)).toEqual(record);
    expect(readInboxRecord(paths.inboxDir, 9999)).toBeNull();

    // Invalid chat_id type fails validation
    writeFileAtomic(
      resolveInboxFilePath(paths.inboxDir, 1002),
      JSON.stringify({ ...record, id: 1002, telegram_update_id: 1002, chat_id: "555" }),
    );
    expect(readInboxRecord(paths.inboxDir, 1002)).toBeNull();

    // Path traversal / invalid updateId rejection
    expect(() => resolveInboxFilePath(paths.inboxDir, -1)).toThrow(RangeError);
    expect(() => resolveInboxFilePath(paths.inboxDir, 12.5)).toThrow(RangeError);
    expect(() =>
      Reflect.apply(resolveInboxFilePath, undefined, [paths.inboxDir, "../escape"]),
    ).toThrow(RangeError);
    expect(() =>
      Reflect.apply(resolveClaimFilePath, undefined, [paths.claimsDir, "../escape"]),
    ).toThrow(RangeError);

    // Delete with existing claim
    const claimPath = resolveClaimFilePath(paths.claimsDir, 1001);
    writeFileAtomic(claimPath, '{"claimed":true}\n');
    deleteInboxAndClaim(paths, 1001);
    expect(hasInboxRecord(paths.inboxDir, 1001)).toBe(false);
    expect(fs.existsSync(claimPath)).toBe(false);

    // Delete when claim does not exist (ENOENT ignored cleanly)
    writeInboxRecord(paths.inboxDir, record);
    deleteInboxAndClaim(paths, 1001);
    expect(hasInboxRecord(paths.inboxDir, 1001)).toBe(false);
  });

  it("counts queue snapshot accurately while ignoring non-numeric inbox files", () => {
    expect(readQueueSnapshot(paths)).toEqual({
      inboxCount: 0,
      claimsCount: 0,
      deadCount: 0,
    });

    ensureDirSync(paths.inboxDir);
    ensureDirSync(paths.claimsDir);
    ensureDirSync(paths.deadDir);

    writeFileAtomic(path.join(paths.inboxDir, "101.json"), "{}\n");
    writeFileAtomic(path.join(paths.inboxDir, "102.json"), "{}\n");
    writeFileAtomic(path.join(paths.inboxDir, "notes.json"), "{}\n");
    writeFileAtomic(path.join(paths.inboxDir, ".103.json.tmp"), "{}\n");
    ensureDirSync(path.join(paths.inboxDir, "999.json"));

    writeFileAtomic(path.join(paths.claimsDir, "101.json"), "{}\n");
    writeFileAtomic(path.join(paths.claimsDir, "lock.txt"), "x\n");
    writeFileAtomic(path.join(paths.deadDir, "88.json"), "{}\n");
    writeFileAtomic(path.join(paths.deadDir, "dead-extra.json"), "{}\n");

    expect(readQueueSnapshot(paths)).toEqual({
      inboxCount: 2,
      claimsCount: 1,
      deadCount: 2,
    });
  });

  it("preserves optional message_id and reply_to while staying backward-compatible with legacy 7-field records", () => {
    const legacyRecord: InboxRecord = {
      id: 2001,
      telegram_update_id: 2001,
      chat_id: 555000,
      user_id: 555000,
      username: "legacy",
      text: "Legacy message",
      ts: "2026-01-01T00:00:00.000Z",
    };
    writeInboxRecord(paths.inboxDir, legacyRecord);
    const parsedLegacy = readInboxRecord(paths.inboxDir, 2001);
    expect(parsedLegacy).toEqual(legacyRecord);
    expect(parsedLegacy?.message_id).toBeUndefined();
    expect(parsedLegacy?.reply_to).toBeUndefined();

    const extendedRecord: InboxRecord = {
      ...legacyRecord,
      id: 2002,
      telegram_update_id: 2002,
      message_id: 99,
      reply_to: {
        message_id: 42,
        from_is_bot: true,
        username: "muse_bot",
        text: "Earlier reply",
        quote: "Earlier",
        truncated: false,
      },
    };
    writeInboxRecord(paths.inboxDir, extendedRecord);
    expect(readInboxRecord(paths.inboxDir, 2002)).toEqual(extendedRecord);

    // Malformed optional fields do not break valid 7-field core records
    writeFileAtomic(
      resolveInboxFilePath(paths.inboxDir, 2003),
      JSON.stringify({
        ...legacyRecord,
        id: 2003,
        telegram_update_id: 2003,
        message_id: "not-a-number",
        reply_to: { message_id: -5 },
      }),
    );
    expect(readInboxRecord(paths.inboxDir, 2003)).toEqual({
      ...legacyRecord,
      id: 2003,
      telegram_update_id: 2003,
    });
  });

  it("preserves optional media and media_group_id on InboxRecord and ReplyToContext while dropping malformed media items", () => {
    const photoAttachment: MediaAttachment = {
      kind: "photo",
      path: path.join(paths.mediaDir, "2010", "01-photo.jpg"),
      file_name: "01-photo.jpg",
      mime_type: "image/jpeg",
      file_size: 4096,
      width: 1280,
      height: 720,
    };
    const voiceAttachment: MediaAttachment = {
      kind: "voice",
      path: path.join(paths.mediaDir, "2009", "01-voice.ogg"),
      file_name: "01-voice.ogg",
      mime_type: "audio/ogg",
      file_size: 12345,
      duration: 8,
    };
    const stickerAttachment: MediaAttachment = {
      kind: "sticker",
      path: path.join(paths.mediaDir, "2010", "02-sticker.webp"),
      file_name: "02-sticker.webp",
      mime_type: null,
      file_size: 2048,
      width: 512,
      height: 512,
      is_animated: true,
    };

    const mediaRecord: InboxRecord = {
      id: 2010,
      telegram_update_id: 2010,
      chat_id: 555000,
      user_id: 555000,
      username: "alice",
      text: "Check these out",
      ts: "2026-06-01T10:00:00.000Z",
      message_id: 77,
      media_group_id: "grp-987654",
      media: [photoAttachment, stickerAttachment],
      reply_to: {
        message_id: 50,
        from_is_bot: false,
        username: "alice",
        text: null,
        quote: null,
        truncated: false,
        media: [voiceAttachment],
      },
    };
    writeInboxRecord(paths.inboxDir, mediaRecord);
    expect(readInboxRecord(paths.inboxDir, 2010)).toEqual(mediaRecord);

    // Malformed media entries are dropped cleanly without breaking core record or valid siblings
    writeFileAtomic(
      resolveInboxFilePath(paths.inboxDir, 2011),
      JSON.stringify({
        id: 2011,
        telegram_update_id: 2011,
        chat_id: 555000,
        user_id: 555000,
        username: "alice",
        text: "Mixed media payload",
        ts: "2026-06-01T10:01:00.000Z",
        media_group_id: "",
        media: [
          photoAttachment,
          { kind: "unknown_kind", path: "/a", file_name: "a", mime_type: null, file_size: 1 },
          { kind: "photo", path: "/b", file_name: "b", mime_type: null, file_size: -5 },
          { kind: "photo", path: "/c", file_name: "c", mime_type: null, file_size: 10, width: "wide" },
          "not-an-object",
        ],
        reply_to: {
          message_id: 51,
          from_is_bot: true,
          username: "muse_bot",
          text: "Previous",
          quote: null,
          truncated: false,
          media: [
            { kind: "bad", path: "/x", file_name: "x", mime_type: null, file_size: 1 },
            voiceAttachment,
          ],
        },
      }),
    );
    expect(readInboxRecord(paths.inboxDir, 2011)).toEqual({
      id: 2011,
      telegram_update_id: 2011,
      chat_id: 555000,
      user_id: 555000,
      username: "alice",
      text: "Mixed media payload",
      ts: "2026-06-01T10:01:00.000Z",
      media: [photoAttachment],
      reply_to: {
        message_id: 51,
        from_is_bot: true,
        username: "muse_bot",
        text: "Previous",
        quote: null,
        truncated: false,
        media: [voiceAttachment],
      },
    });

    // Completely invalid optional media & media_group_id omit those fields while preserving legacy record
    writeFileAtomic(
      resolveInboxFilePath(paths.inboxDir, 2012),
      JSON.stringify({
        id: 2012,
        telegram_update_id: 2012,
        chat_id: 555000,
        user_id: 555000,
        username: null,
        text: "Still valid",
        ts: "2026-06-01T10:02:00.000Z",
        media: "invalid",
        media_group_id: 12345,
        reply_to: {
          message_id: 52,
          from_is_bot: false,
          username: null,
          text: "Hi",
          quote: null,
          truncated: false,
          media: [{ kind: "invalid" }],
        },
      }),
    );
    const parsed2012 = readInboxRecord(paths.inboxDir, 2012);
    expect(parsed2012).toEqual({
      id: 2012,
      telegram_update_id: 2012,
      chat_id: 555000,
      user_id: 555000,
      username: null,
      text: "Still valid",
      ts: "2026-06-01T10:02:00.000Z",
      reply_to: {
        message_id: 52,
        from_is_bot: false,
        username: null,
        text: "Hi",
        quote: null,
        truncated: false,
      },
    });
    expect(parsed2012?.media).toBeUndefined();
    expect(parsed2012?.media_group_id).toBeUndefined();
    expect(parsed2012?.reply_to?.media).toBeUndefined();
  });

  it("detects fresh vs stale pending inbox files without parsing JSON", () => {
    const nowMs = 1_760_000_000_000;
    expect(hasFreshPendingInbox(paths.inboxDir, 300, nowMs)).toBe(false);

    ensureDirSync(paths.inboxDir);
    expect(hasFreshPendingInbox(paths.inboxDir, 300, nowMs)).toBe(false);

    // Non-numeric JSON is ignored
    const notesPath = path.join(paths.inboxDir, "notes.json");
    writeFileAtomic(notesPath, "not even json");
    fs.utimesSync(notesPath, nowMs / 1000, nowMs / 1000);
    expect(hasFreshPendingInbox(paths.inboxDir, 300, nowMs)).toBe(false);

    // Stale numeric file
    const stalePath = resolveInboxFilePath(paths.inboxDir, 3001);
    writeFileAtomic(stalePath, "{bad");
    const staleSec = (nowMs - 301_000) / 1000;
    fs.utimesSync(stalePath, staleSec, staleSec);
    expect(hasFreshPendingInbox(paths.inboxDir, 300, nowMs)).toBe(false);

    // Fresh numeric file
    const freshPath = resolveInboxFilePath(paths.inboxDir, 3002);
    writeFileAtomic(freshPath, "{bad");
    const freshSec = (nowMs - 10_000) / 1000;
    fs.utimesSync(freshPath, freshSec, freshSec);
    expect(hasFreshPendingInbox(paths.inboxDir, 300, nowMs)).toBe(true);
    expect(hasFreshPendingInbox(paths.inboxDir, 5, nowMs)).toBe(false);
  });

  it("reads sorted queue details with claims metadata and sanitized previews", () => {
    const nowMs = Date.parse("2026-06-01T12:00:00.000Z");
    const nowSec = Math.floor(nowMs / 1000);
    expect(readQueueDetails(paths, nowMs)).toEqual({
      inbox: [],
      claims: [],
      dead: [],
    });

    writeInboxRecord(paths.inboxDir, {
      id: 20,
      telegram_update_id: 20,
      chat_id: 1,
      user_id: 1,
      username: "u",
      text: "Line one\n\tLine two   with   extra spaces and a very long ending that exceeds forty characters",
      ts: "2026-06-01T11:59:00.000Z",
    });
    writeInboxRecord(paths.inboxDir, {
      id: 5,
      telegram_update_id: 5,
      chat_id: 1,
      user_id: 1,
      username: "u",
      text: "Short msg",
      ts: "2026-06-01T11:58:00.000Z",
    });
    writeFileAtomic(
      resolveClaimFilePath(paths.claimsDir, 5),
      JSON.stringify({ attempts: 2, expires_at: nowSec + 45 }),
    );
    writeFileAtomic(
      resolveClaimFilePath(paths.claimsDir, 9),
      JSON.stringify({ attempts: 3, expires_at: nowSec - 10 }),
    );
    writeFileAtomic(
      path.join(paths.deadDir, "12.json"),
      JSON.stringify({ text: "Failed\ndead\nitem", ts: "2026-06-01T11:50:00.000Z" }),
    );

    const details = readQueueDetails(paths, nowMs);
    expect(details.inbox.map((x) => x.updateId)).toEqual([5, 20]);
    expect(details.inbox[0]).toEqual({
      updateId: 5,
      ageSeconds: 120,
      claimed: true,
      preview: "Short msg",
    });
    expect(details.inbox[1]?.claimed).toBe(false);
    expect(details.inbox[1]?.ageSeconds).toBe(60);
    expect(details.inbox[1]?.preview.length).toBeLessThanOrEqual(40);
    expect(details.inbox[1]?.preview).not.toContain("\n");
    expect(details.inbox[1]?.preview.endsWith("...")).toBe(true);

    expect(details.claims).toEqual([
      { updateId: 5, attempts: 2, expiresAt: nowSec + 45, remainingSeconds: 45, expired: false },
      { updateId: 9, attempts: 3, expiresAt: nowSec - 10, remainingSeconds: 0, expired: true },
    ]);
    expect(details.dead).toEqual([
      { updateId: 12, ageSeconds: 600, claimed: false, preview: "Failed dead item" },
    ]);
  });

  it("retries dead-letter messages atomically and handles not_found, already_in_inbox, and stale claim cleanup", () => {
    expect(retryDeadMessage(paths, -1)).toEqual({ ok: false, reason: "invalid_id" });
    expect(retryDeadMessage(paths, 77)).toEqual({ ok: false, reason: "not_found" });

    const deadFile = path.join(paths.deadDir, "88.json");
    const inboxFile = resolveInboxFilePath(paths.inboxDir, 88);
    const claimFile = resolveClaimFilePath(paths.claimsDir, 88);
    const payload = JSON.stringify({
      id: 88,
      telegram_update_id: 88,
      chat_id: 1,
      user_id: 1,
      username: null,
      text: "Recover me",
      ts: "2026-06-01T00:00:00.000Z",
    });

    // already_in_inbox leaves both dead and inbox untouched
    writeFileAtomic(deadFile, payload);
    writeFileAtomic(inboxFile, payload);
    expect(retryDeadMessage(paths, 88)).toEqual({
      ok: false,
      reason: "already_in_inbox",
    });
    expect(fs.existsSync(deadFile)).toBe(true);
    expect(fs.existsSync(inboxFile)).toBe(true);

    // Happy path moves dead -> inbox and removes stale claim
    fs.unlinkSync(inboxFile);
    writeFileAtomic(claimFile, JSON.stringify({ attempts: 3, expires_at: 1 }));
    expect(retryDeadMessage(paths, 88)).toEqual({ ok: true, updateId: 88 });
    expect(fs.existsSync(deadFile)).toBe(false);
    expect(fs.existsSync(claimFile)).toBe(false);
    expect(readInboxRecord(paths.inboxDir, 88)?.text).toBe("Recover me");
  });
});
