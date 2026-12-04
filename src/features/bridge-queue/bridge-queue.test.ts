import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { saveConfigOverride } from "../../config/save-runtime";
import { writeFileAtomic } from "../../core/fs-atomic";
import { nowUnixSeconds } from "../../core/time";
import { translateMessage } from "../../i18n/translate";
import {
  readInboxRecord,
  resolveClaimFilePath,
  resolveInboxFilePath,
  writeInboxRecord,
} from "../../state/inbox";
import type { MediaAttachment } from "../../state/media-types";
import { readQueueDetails } from "../../state/queue-details";
import { bridgeRouterFeature } from "../bridge-router";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgeQueueFeature } from "./index";

describe("bridgeQueueFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("reports empty queues cleanly in en and fa", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeQueueFeature]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge queue"));
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "cmd.queue.empty"));

    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge queue"));
    expect(harness.sent[1]?.text).toBe(translateMessage("fa", "cmd.queue.empty"));
  });

  it("formats populated inbox, active/expired claims, and dead items and truncates within maxChunkLength", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeQueueFeature]);

    const nowSec = nowUnixSeconds();
    writeInboxRecord(harness.paths.inboxDir, {
      id: 101,
      telegram_update_id: 101,
      chat_id: 7001,
      user_id: 7001,
      username: "owner",
      text: "Pending active task",
      ts: new Date(nowSec * 1000).toISOString(),
    });
    writeInboxRecord(harness.paths.inboxDir, {
      id: 102,
      telegram_update_id: 102,
      chat_id: 7001,
      user_id: 7001,
      username: "owner",
      text: "Waiting unclaimed task",
      ts: new Date(nowSec * 1000).toISOString(),
    });
    writeFileAtomic(
      resolveClaimFilePath(harness.paths.claimsDir, 101),
      JSON.stringify({ attempts: 1, expires_at: nowSec + 120 }),
    );
    writeFileAtomic(
      resolveClaimFilePath(harness.paths.claimsDir, 99),
      JSON.stringify({ attempts: 3, expires_at: nowSec - 30 }),
    );
    writeFileAtomic(
      path.join(harness.paths.deadDir, "88.json"),
      JSON.stringify({
        id: 88,
        telegram_update_id: 88,
        chat_id: 7001,
        user_id: 7001,
        username: "owner",
        text: "Dead message preview",
        ts: new Date(nowSec * 1000).toISOString(),
      }),
    );

    await harness.bot.handleUpdate(createTextUpdate("/bridge queue"));
    const summary = harness.sent[0]?.text ?? "";
    expect(summary).toContain(
      translateMessage("en", "cmd.queue.header", {
        inboxCount: 2,
        claimsCount: 2,
        deadCount: 1,
      }),
    );
    expect(summary).toContain("#101");
    expect(summary).toContain("claimed");
    expect(summary).toContain("#102");
    expect(summary).toContain("attempts=1");
    expect(summary).toContain("attempts=3, expired");
    expect(summary).toContain("#88");
    expect(summary).toContain("Dead message preview");

    // Truncates cleanly when maxChunkLength is small
    saveConfigOverride(harness.paths, "maxChunkLength", 256);
    for (let id = 200; id < 215; id += 1) {
      writeInboxRecord(harness.paths.inboxDir, {
        id,
        telegram_update_id: id,
        chat_id: 7001,
        user_id: 7001,
        username: "owner",
        text: `Queued message number ${id} with details`,
        ts: new Date(nowSec * 1000).toISOString(),
      });
    }
    await harness.bot.handleUpdate(createTextUpdate("/bridge queue"));
    const truncated = harness.sent[1]?.text ?? "";
    expect(truncated.length).toBeLessThanOrEqual(256);
    expect(truncated).toContain(translateMessage("en", "cmd.queue.truncated"));
  });

  it("handles retry happy path, not_found, already_in_inbox, and bad arguments", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeQueueFeature]);

    const deadPayload = JSON.stringify({
      id: 404,
      telegram_update_id: 404,
      chat_id: 7001,
      user_id: 7001,
      username: "owner",
      text: "Retry me please",
      ts: "2026-06-01T00:00:00.000Z",
    });

    // not_found
    await harness.bot.handleUpdate(createTextUpdate("/bridge queue retry 999"));
    expect(harness.sent[0]?.text).toBe(
      translateMessage("en", "cmd.queue.retryNotFound", { updateId: 999 }),
    );

    // already_in_inbox
    const deadPath = path.join(harness.paths.deadDir, "404.json");
    const inboxPath = resolveInboxFilePath(harness.paths.inboxDir, 404);
    writeFileAtomic(deadPath, deadPayload);
    writeFileAtomic(inboxPath, deadPayload);
    await harness.bot.handleUpdate(createTextUpdate("/bridge queue retry 404"));
    expect(harness.sent[1]?.text).toBe(
      translateMessage("en", "cmd.queue.retryAlreadyInInbox", { updateId: 404 }),
    );
    expect(fs.existsSync(deadPath)).toBe(true);

    // happy path (moves dead -> inbox and deletes stale claim)
    fs.unlinkSync(inboxPath);
    const staleClaim = resolveClaimFilePath(harness.paths.claimsDir, 404);
    writeFileAtomic(staleClaim, JSON.stringify({ attempts: 3, expires_at: 1 }));
    await harness.bot.handleUpdate(createTextUpdate("/bridge queue retry 404"));
    expect(harness.sent[2]?.text).toBe(
      translateMessage("en", "cmd.queue.retrySuccess", { updateId: 404 }),
    );
    expect(fs.existsSync(deadPath)).toBe(false);
    expect(fs.existsSync(staleClaim)).toBe(false);
    expect(readInboxRecord(harness.paths.inboxDir, 404)?.text).toBe("Retry me please");

    // bad arguments
    const badCommands = [
      "/bridge queue retry",
      "/bridge queue retry abc",
      "/bridge queue retry -5",
      "/bridge queue bogus",
      "/bridge queue retry 1 2",
    ];
    for (const cmd of badCommands) {
      await harness.bot.handleUpdate(createTextUpdate(cmd));
    }
    const expectedError = translateMessage("en", "error.invalidArgs", {
      usage: translateMessage("en", "cmd.queue.usage"),
    });
    for (let i = 3; i < 3 + badCommands.length; i += 1) {
      expect(harness.sent[i]?.text).toBe(expectedError);
    }
  });

  it("formats media-only and media+caption queue previews for single attachments and albums", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeQueueFeature,
    ]);

    const ts = new Date().toISOString();
    const makeAttachment = (
      kind: MediaAttachment["kind"],
      fileName: string,
    ): MediaAttachment => ({
      kind,
      path: path.join(harness.paths.mediaDir, "1", `01-${fileName}`),
      file_name: fileName,
      mime_type: null,
      file_size: 128,
    });

    // Media-only photo
    writeInboxRecord(harness.paths.inboxDir, {
      id: 501,
      telegram_update_id: 501,
      chat_id: 7001,
      user_id: 7001,
      username: "owner",
      text: "",
      ts,
      media: [makeAttachment("photo", "photo.jpg")],
    });
    // Document with caption (contains whitespace/newlines to sanitize)
    writeInboxRecord(harness.paths.inboxDir, {
      id: 502,
      telegram_update_id: 502,
      chat_id: 7001,
      user_id: 7001,
      username: "owner",
      text: "Review\nthis   now",
      ts,
      media: [makeAttachment("document", "report.pdf")],
    });
    // 3-item album with caption
    writeInboxRecord(harness.paths.inboxDir, {
      id: 503,
      telegram_update_id: 503,
      chat_id: 7001,
      user_id: 7001,
      username: "owner",
      text: "Trip pics",
      ts,
      media_group_id: "grp-trip",
      media: [
        makeAttachment("photo", "photo.jpg"),
        makeAttachment("photo", "photo.jpg"),
        makeAttachment("photo", "photo.jpg"),
      ],
    });
    // Voice note (media-only)
    writeInboxRecord(harness.paths.inboxDir, {
      id: 504,
      telegram_update_id: 504,
      chat_id: 7001,
      user_id: 7001,
      username: "owner",
      text: "",
      ts,
      media: [makeAttachment("voice", "voice.ogg")],
    });
    // Remaining kinds verified directly via readQueueDetails
    writeInboxRecord(harness.paths.inboxDir, {
      id: 505,
      telegram_update_id: 505,
      chat_id: 7001,
      user_id: 7001,
      username: "owner",
      text: "",
      ts,
      media: [makeAttachment("video_note", "video-note.mp4")],
    });

    const details = readQueueDetails(harness.paths);
    expect(details.inbox.map((item) => item.preview)).toEqual([
      "[photo]",
      "[doc: report.pdf] Review this now",
      "[3 media] Trip pics",
      "[voice]",
      "[video_note]",
    ]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge queue"));
    const replyText = harness.sent[0]?.text ?? "";
    expect(replyText).toContain("[photo]");
    expect(replyText).toContain("[doc: report.pdf] Review this now");
    expect(replyText).toContain("[3 media] Trip pics");
    expect(replyText).toContain("[voice]");
    expect(replyText).toContain("[video_note]");
  });
});
