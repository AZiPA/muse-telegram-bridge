import { afterEach, describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { GrammyError, HttpError } from "grammy";
import type { Update } from "grammy/types";
import { saveConfigOverride } from "../../config/save-runtime";
import { createAlbumBatchStager } from "../../core/album-batch-stager";
import { writeFileAtomic } from "../../core/fs-atomic";
import { translateMessage } from "../../i18n/translate";
import { processUpdateBatch } from "../../runtime/process-updates";
import {
  readInboxRecord,
  resolveClaimFilePath,
  resolveInboxFilePath,
} from "../../state/inbox";
import {
  readMessageMediaByMessageId,
  writeInboundMediaFile,
} from "../../state/media-inbound";
import { readOffset } from "../../state/offset";
import { readQueueSnapshot } from "../../state/queue-snapshot";
import { allowlistFeature } from "../allowlist";
import { installFeatures } from "../install-features";
import {
  createAlbumPhotoUpdates,
  createAnimationUpdate,
  createAudioUpdate,
  createCallbackQueryUpdate,
  createDocumentUpdate,
  createFeatureTestHarness,
  createPhotoUpdate,
  createStickerUpdate,
  createTextUpdate,
  createVideoNoteUpdate,
  createVideoUpdate,
  createVoiceUpdate,
} from "../test-harness";
import { textInboxFeature } from "../text-inbox";
import {
  createTelegramFileDownloader,
  extractInboundMediaDescriptor,
  MediaDownloadHttpError,
  mediaInboxFeature,
  MediaTooLargeError,
  resolveMediaFileMetadata,
} from "./index";

function createGrammyError(
  code: number,
  description: string,
  method = "getFile",
): GrammyError {
  return new GrammyError(
    `Call to '${method}' failed! (${code}: ${description})`,
    { ok: false, error_code: code, description },
    method,
    {},
  );
}

function createChunkedStream(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

describe("mediaInboxFeature & inbound media pipeline", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("enforces extraction precedence (animation before document), HD photo selection, and all 8 MediaKind metadata", () => {
    // 1. Animation with backward-compatible document field MUST classify as animation
    const animUpdate = createAnimationUpdate({
      fileId: "anim-gif",
      fileName: "dance.mp4",
      mimeType: "video/mp4",
      fileSize: 2048,
      width: 640,
      height: 360,
      duration: 5,
      caption: "GIF caption",
      includeCompatDocument: true,
    });
    expect(animUpdate.message?.animation).toBeDefined();
    expect(animUpdate.message?.document).toBeDefined();
    const animDesc = extractInboundMediaDescriptor(animUpdate.message!);
    expect(animDesc).toEqual({
      kind: "animation",
      fileId: "anim-gif",
      fileName: "dance.mp4",
      defaultFileName: "animation.mp4",
      defaultExt: ".mp4",
      mimeType: "video/mp4",
      declaredFileSize: 2048,
      width: 640,
      height: 360,
      duration: 5,
      caption: "GIF caption",
    });

    // 2. Photo picks highest-resolution element, breaking ties with the last element
    const photoUpdate = createPhotoUpdate({
      caption: "HD shot",
      mediaGroupId: "grp-1",
      photos: [
        { file_id: "p-small", file_unique_id: "u1", width: 320, height: 240, file_size: 1000 },
        { file_id: "p-hd-first", file_unique_id: "u2", width: 1920, height: 1080, file_size: 80_000 },
        { file_id: "p-mid", file_unique_id: "u3", width: 800, height: 600, file_size: 20_000 },
        { file_id: "p-hd-tie-last", file_unique_id: "u4", width: 1920, height: 1080, file_size: 95_000 },
      ],
    });
    const photoDesc = extractInboundMediaDescriptor(photoUpdate.message!);
    expect(photoDesc).toEqual({
      kind: "photo",
      fileId: "p-hd-tie-last",
      fileName: null,
      defaultFileName: "photo.jpg",
      defaultExt: ".jpg",
      mimeType: null,
      declaredFileSize: 95_000,
      width: 1920,
      height: 1080,
      caption: "HD shot",
      mediaGroupId: "grp-1",
    });
    expect(resolveMediaFileMetadata(photoDesc!, "photos/file_42.jpg")).toEqual({
      fileName: "photo.jpg",
      defaultExt: ".jpg",
      mimeType: "image/jpeg",
    });

    // 3. Video, video_note, voice, audio, sticker (static/animated/video), document
    const videoDesc = extractInboundMediaDescriptor(
      createVideoUpdate({ fileId: "v1", fileName: "demo.mov", mimeType: "video/quicktime", fileSize: 5000 }).message!,
    );
    expect(videoDesc?.kind).toBe("video");
    expect(videoDesc?.fileName).toBe("demo.mov");
    expect(videoDesc?.width).toBe(1280);
    expect(videoDesc?.height).toBe(720);
    expect(videoDesc?.duration).toBe(30);

    const videoNoteDesc = extractInboundMediaDescriptor(
      createVideoNoteUpdate({ fileId: "vn1", length: 400, duration: 7 }).message!,
    );
    expect(videoNoteDesc?.kind).toBe("video_note");
    expect(videoNoteDesc?.width).toBe(400);
    expect(videoNoteDesc?.height).toBe(400);
    expect(videoNoteDesc?.duration).toBe(7);
    expect(resolveMediaFileMetadata(videoNoteDesc!, "videos/file_1")).toEqual({
      fileName: "video-note.mp4",
      defaultExt: ".mp4",
      mimeType: "video/mp4",
    });

    const voiceDesc = extractInboundMediaDescriptor(
      createVoiceUpdate({ fileId: "vo1", duration: 15, mimeType: "audio/ogg", fileSize: 3333 }).message!,
    );
    expect(voiceDesc?.kind).toBe("voice");
    expect(voiceDesc?.duration).toBe(15);
    expect(voiceDesc?.mimeType).toBe("audio/ogg");
    expect(resolveMediaFileMetadata(voiceDesc!, "voice/file_9.oga")).toEqual({
      fileName: "voice.oga",
      defaultExt: ".oga",
      mimeType: "audio/ogg",
    });

    const audioDesc = extractInboundMediaDescriptor(
      createAudioUpdate({ fileId: "au1", fileName: "song.mp3", mimeType: "audio/mpeg", duration: 210 }).message!,
    );
    expect(audioDesc?.kind).toBe("audio");
    expect(audioDesc?.fileName).toBe("song.mp3");
    expect(audioDesc?.duration).toBe(210);

    const staticSticker = extractInboundMediaDescriptor(
      createStickerUpdate({ isAnimated: false, isVideo: false }).message!,
    );
    expect(staticSticker?.kind).toBe("sticker");
    expect(staticSticker?.isAnimated).toBe(false);
    expect(staticSticker?.defaultFileName).toBe("sticker.webp");

    const animatedSticker = extractInboundMediaDescriptor(
      createStickerUpdate({ isAnimated: true, isVideo: false }).message!,
    );
    expect(animatedSticker?.kind).toBe("sticker");
    expect(animatedSticker?.isAnimated).toBe(true);
    expect(animatedSticker?.defaultFileName).toBe("sticker.tgs");

    const videoSticker = extractInboundMediaDescriptor(
      createStickerUpdate({ isAnimated: false, isVideo: true }).message!,
    );
    expect(videoSticker?.kind).toBe("sticker");
    expect(videoSticker?.isAnimated).toBe(true);
    expect(videoSticker?.defaultFileName).toBe("sticker.webm");

    const docDesc = extractInboundMediaDescriptor(
      createDocumentUpdate({ fileId: "d1", fileName: "spec.pdf", mimeType: "application/pdf", fileSize: 9000 }).message!,
    );
    expect(docDesc?.kind).toBe("document");
    expect(docDesc?.fileName).toBe("spec.pdf");
    expect(docDesc?.mimeType).toBe("application/pdf");

    // Plain text message returns null
    expect(extractInboundMediaDescriptor(createTextUpdate("hello").message!)).toBeNull();
  });

  it("downloads media, fires typing before download, persists file + InboxRecord + by-message index, and prunes stale entries", async () => {
    const callOrder: string[] = [];
    const payloadBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const harness = createFeatureTestHarness({
      onSendChatAction: () => {
        callOrder.push("typing");
      },
      onGetFile: (fileId) => {
        callOrder.push(`getFile:${fileId}`);
        return { file_path: "documents/file_77.pdf", file_size: payloadBytes.byteLength };
      },
      downloadFileBytes: async (filePath) => {
        callOrder.push(`download:${filePath}`);
        return payloadBytes;
      },
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [mediaInboxFeature, textInboxFeature]);

    // Seed an expired inbound media entry (>48h old) to confirm best-effort pruning runs
    const oldFilePath = writeInboundMediaFile(
      harness.paths.mediaDir,
      10,
      "01-old.jpg",
      new Uint8Array([1, 2, 3, 4]),
    );
    const expiredSec = (Date.now() - 72 * 3600 * 1000) / 1000;
    fs.utimesSync(oldFilePath, expiredSec, expiredSec);
    fs.utimesSync(path.join(harness.paths.mediaDir, "10"), expiredSec, expiredSec);

    await harness.bot.handleUpdate(
      createDocumentUpdate({
        updateId: 2001,
        messageId: 801,
        fileId: "doc-happy",
        fileName: "Q4 Report.pdf",
        mimeType: "application/pdf",
        fileSize: payloadBytes.byteLength,
        caption: "Please summarize this report",
      }),
    );

    // Typing MUST fire before getFile and byte download
    expect(callOrder).toEqual([
      "typing",
      "getFile:doc-happy",
      "download:documents/file_77.pdf",
    ]);

    const record = readInboxRecord(harness.paths.inboxDir, 2001);
    expect(record).not.toBeNull();
    expect(record?.text).toBe("Please summarize this report");
    expect(record?.message_id).toBe(801);
    expect(record?.media).toHaveLength(1);
    const attachment = record?.media?.[0];
    expect(attachment?.kind).toBe("document");
    expect(attachment?.file_name).toBe("Q4 Report.pdf");
    expect(attachment?.mime_type).toBe("application/pdf");
    expect(attachment?.file_size).toBe(payloadBytes.byteLength);
    expect(attachment?.path).toBe(
      path.resolve(harness.paths.mediaDir, "2001", "01-Q4_Report.pdf"),
    );
    expect(new Uint8Array(fs.readFileSync(attachment!.path))).toEqual(payloadBytes);

    // by-message index resolves the same attachment
    expect(readMessageMediaByMessageId(harness.paths.mediaDir, 801)).toEqual([
      attachment!,
    ]);

    // Stale entry pruned automatically
    expect(fs.existsSync(path.join(harness.paths.mediaDir, "10"))).toBe(false);
    expect(harness.sent).toHaveLength(0);

    // Duplicate update_id does not re-download
    await harness.bot.handleUpdate(
      createDocumentUpdate({
        updateId: 2001,
        messageId: 801,
        fileId: "doc-happy",
      }),
    );
    expect(harness.getFileCalls).toHaveLength(1);
    expect(harness.downloadCalls).toHaveLength(1);
  });

  it("enforces all 3 size guard stages, sends localized media.tooLarge notice, skips inbox, and advances offset", async () => {
    const oneMb = 1024 * 1024;
    const harness = createFeatureTestHarness({
      mockFiles: {
        "stage2-size": { file_path: "docs/big.bin", file_size: oneMb + 1 },
        "stage2-400": { error: createGrammyError(400, "Bad Request: file is too big") },
        "stage3-stream": { file_path: "docs/stream-big.bin", file_size: 100 },
        "stage3-bytes": { file_path: "docs/bytes-big.bin", file_size: 100 },
      },
      downloadFileBytes: async (filePath, maxBytes) => {
        if (filePath === "docs/stream-big.bin") {
          throw new MediaTooLargeError(maxBytes, maxBytes + 512);
        }
        if (filePath === "docs/bytes-big.bin") {
          return new Uint8Array(maxBytes + 1);
        }
        return new Uint8Array([1, 2, 3]);
      },
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [mediaInboxFeature]);
    saveConfigOverride(harness.paths, "mediaMaxDownloadMb", 1);

    const updates: Update[] = [
      // Stage 1: pre-getFile declared size > 1 MB (must NOT call getFile)
      createDocumentUpdate({
        updateId: 3001,
        messageId: 901,
        fileId: "stage1-declared",
        fileSize: oneMb + 10,
      }),
      // Stage 2a: post-getFile file_size > 1 MB (must NOT call downloader)
      createDocumentUpdate({
        updateId: 3002,
        messageId: 902,
        fileId: "stage2-size",
      }),
      // Stage 2b: getFile 400 "file is too big"
      createDocumentUpdate({
        updateId: 3003,
        messageId: 903,
        fileId: "stage2-400",
      }),
      // Stage 3a: downloader throws MediaTooLargeError
      createDocumentUpdate({
        updateId: 3004,
        messageId: 904,
        fileId: "stage3-stream",
      }),
      // Stage 3b: downloader returns bytes exceeding cap
      createDocumentUpdate({
        updateId: 3005,
        messageId: 905,
        fileId: "stage3-bytes",
      }),
    ];

    const batch = await processUpdateBatch({
      updates,
      initialOffset: 3001,
      paths: harness.paths,
      handleUpdate: (update) => harness.bot.handleUpdate(update),
      botToken: harness.env.botToken,
    });

    expect(batch.stoppedOnError).toBe(false);
    expect(batch.processedCount).toBe(5);
    expect(readOffset(harness.paths.offsetFile)).toBe(3006);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);

    // Stage 1 NEVER called getFile
    expect(harness.getFileCalls).not.toContain("stage1-declared");
    expect(harness.getFileCalls).toEqual([
      "stage2-size",
      "stage2-400",
      "stage3-stream",
      "stage3-bytes",
    ]);
    // Stage 2a NEVER called downloader
    expect(harness.downloadCalls.map((call) => call.filePath)).toEqual([
      "docs/stream-big.bin",
      "docs/bytes-big.bin",
    ]);

    const expectedNotice = translateMessage("en", "media.tooLarge", { maxMb: 1 });
    expect(harness.sent).toHaveLength(5);
    for (const msg of harness.sent) {
      expect(msg.text).toBe(expectedNotice);
      expect(msg.reply_markup).toBeUndefined();
    }
  });

  it("replies with localized media.disabled when mediaEnabled is false without calling getFile or downloader", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [mediaInboxFeature]);
    saveConfigOverride(harness.paths, "mediaEnabled", false);

    await harness.bot.handleUpdate(createPhotoUpdate({ updateId: 3101, messageId: 910 }));
    expect(harness.getFileCalls).toHaveLength(0);
    expect(harness.downloadCalls).toHaveLength(0);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);
    expect(harness.sent).toHaveLength(1);
    expect(harness.sent[0]?.text).toBe(translateMessage("en", "media.disabled"));

    // Persian locale sets is_rtl: true and uses FA dictionary
    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createVoiceUpdate({ updateId: 3102, messageId: 911 }));
    expect(harness.sent).toHaveLength(2);
    expect(harness.sent[1]?.text).toBe(translateMessage("fa", "media.disabled"));
    expect(harness.sentRichMessages[1]?.rich_message.is_rtl).toBe(true);
    expect(harness.getFileCalls).toHaveLength(0);
    expect(harness.downloadCalls).toHaveLength(0);
  });

  it("rethrows transient errors (preserving offset.txt), handles permanent 400 cleanly, and redacts token URLs", async () => {
    const stderrChunks: string[] = [];
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });

    try {
      const token = "123456:OFFLINE_TEST_TOKEN";
      const harness = createFeatureTestHarness({
        mockFiles: {
          "perm-400": { error: createGrammyError(400, "Bad Request: invalid file_id") },
          "perm-no-path": { file_size: 100 },
          "transient-http": {
            error: new HttpError(
              `Network failure on https://api.telegram.org/bot${token}/getFile`,
              new Error("ETIMEDOUT"),
            ),
          },
          "transient-500": {
            error: createGrammyError(502, `Bad Gateway for ${token}`),
          },
        },
      });
      cleanup = harness.cleanup;
      installFeatures(harness.bot, harness.deps, [mediaInboxFeature]);

      // Permanent errors notify user and advance offset cleanly
      const permBatch = await processUpdateBatch({
        updates: [
          createDocumentUpdate({ updateId: 4001, messageId: 920, fileId: "perm-400" }),
          createDocumentUpdate({ updateId: 4002, messageId: 921, fileId: "perm-no-path" }),
        ],
        initialOffset: 4001,
        paths: harness.paths,
        handleUpdate: (u) => harness.bot.handleUpdate(u),
        botToken: harness.env.botToken,
      });
      expect(permBatch.stoppedOnError).toBe(false);
      expect(readOffset(harness.paths.offsetFile)).toBe(4003);
      expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);
      expect(harness.sent.map((m) => m.text)).toEqual([
        translateMessage("en", "media.downloadFailed"),
        translateMessage("en", "media.downloadFailed"),
      ]);

      // Transient HttpError stops batch and preserves offset.txt at 4003
      const httpBatch = await processUpdateBatch({
        updates: [
          createDocumentUpdate({ updateId: 4003, messageId: 922, fileId: "transient-http" }),
          createDocumentUpdate({ updateId: 4004, messageId: 923, fileId: "perm-400" }),
        ],
        initialOffset: 4003,
        paths: harness.paths,
        handleUpdate: (u) => harness.bot.handleUpdate(u),
        botToken: harness.env.botToken,
      });
      expect(httpBatch.stoppedOnError).toBe(true);
      expect(readOffset(harness.paths.offsetFile)).toBe(4003);

      // Transient 502 also preserves offset.txt
      const err500Batch = await processUpdateBatch({
        updates: [
          createDocumentUpdate({ updateId: 4003, messageId: 924, fileId: "transient-500" }),
        ],
        initialOffset: 4003,
        paths: harness.paths,
        handleUpdate: (u) => harness.bot.handleUpdate(u),
        botToken: harness.env.botToken,
      });
      expect(err500Batch.stoppedOnError).toBe(true);
      expect(readOffset(harness.paths.offsetFile)).toBe(4003);

      const stderrText = stderrChunks.join("");
      expect(stderrText).not.toContain(token);
      expect(stderrText).not.toContain("api.telegram.org/bot");
      expect(stderrText).not.toContain("api.telegram.org/file/bot");
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it("enforces Content-Length rejection, streaming byte cap, HTTP status errors, and token redaction in createTelegramFileDownloader", async () => {
    const secretToken = "999888:SECRET_DOWNLOAD_TOKEN";

    // 1. Content-Length rejection BEFORE buffering stream
    let streamReadStarted = false;
    let streamCancelled = false;
    const contentLengthFetch: typeof fetch = Object.assign(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>(
            {
              pull() {
                streamReadStarted = true;
              },
              cancel() {
                streamCancelled = true;
              },
            },
            { highWaterMark: 0 },
          ),
          { status: 200, headers: { "content-length": "5000" } },
        ),
      { preconnect: fetch.preconnect },
    );
    const clDownloader = createTelegramFileDownloader(secretToken, contentLengthFetch);
    await expect(clDownloader("photos/a.jpg", 1024)).rejects.toThrow(MediaTooLargeError);
    expect(streamReadStarted).toBe(false);
    expect(streamCancelled).toBe(true);

    // 2. Streaming byte-cap aborts mid-stream without Content-Length header
    const streamFetch: typeof fetch = Object.assign(
      async () =>
        new Response(
          createChunkedStream([
            new Uint8Array(600),
            new Uint8Array(600),
          ]),
          { status: 200 },
        ),
      { preconnect: fetch.preconnect },
    );
    const streamDownloader = createTelegramFileDownloader(secretToken, streamFetch);
    await expect(streamDownloader("photos/b.jpg", 1000)).rejects.toThrow(MediaTooLargeError);

    // 3. HTTP 500 throws MediaDownloadHttpError with status 500 and redacted message
    const http500Fetch: typeof fetch = Object.assign(
      async () => new Response("error", { status: 500 }),
      { preconnect: fetch.preconnect },
    );
    const errDownloader = createTelegramFileDownloader(secretToken, http500Fetch);
    try {
      await errDownloader("photos/c.jpg", 1000);
      expect.unreachable("Expected MediaDownloadHttpError");
    } catch (error) {
      expect(error).toBeInstanceOf(MediaDownloadHttpError);
      expect((error as MediaDownloadHttpError).status).toBe(500);
      expect((error as Error).message).not.toContain(secretToken);
    }

    // 4. Network error containing raw file download URL is strictly redacted
    const leakingFetch: typeof fetch = Object.assign(
      async (input: string | URL | Request) => {
        throw new Error(`ECONNRESET fetching ${String(input)}`);
      },
      { preconnect: fetch.preconnect },
    );
    const redactDownloader = createTelegramFileDownloader(secretToken, leakingFetch);
    try {
      await redactDownloader("photos/secret.jpg", 1000);
      expect.unreachable("Expected redacted network error");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      const msg = (error as Error).message;
      expect(msg).not.toContain(secretToken);
      expect(msg).not.toContain("api.telegram.org/file/bot");
      expect(msg).toContain("[REDACTED_TELEGRAM_URL]");
    }
  });

  it("coalesces a 3-photo album into one InboxRecord, preserves caption, indexes all 3 message_ids, and avoids mutating claimed records", async () => {
    const harness = createFeatureTestHarness({
      onGetFile: (fileId) => ({
        file_path: `photos/${fileId}.jpg`,
        file_size: 256,
      }),
      downloadFileBytes: async (filePath) =>
        new TextEncoder().encode(`jpeg-data:${filePath}`),
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [mediaInboxFeature]);

    const albumUpdates = createAlbumPhotoUpdates("album-trip-1", 3, {
      startUpdateId: 5001,
      startMessageId: 601,
      firstCaption: "Mountain trip photos",
    });

    for (const update of albumUpdates) {
      await harness.bot.handleUpdate(update);
    }

    // Exactly ONE InboxRecord written under first update_id (5001)
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(1);
    expect(readInboxRecord(harness.paths.inboxDir, 5002)).toBeNull();
    expect(readInboxRecord(harness.paths.inboxDir, 5003)).toBeNull();

    const merged = readInboxRecord(harness.paths.inboxDir, 5001);
    expect(merged).not.toBeNull();
    expect(merged?.text).toBe("Mountain trip photos");
    expect(merged?.media_group_id).toBe("album-trip-1");
    expect(merged?.media).toHaveLength(3);
    expect(merged?.media?.map((m) => path.basename(m.path))).toEqual([
      "01-photo.jpg",
      "02-photo.jpg",
      "03-photo.jpg",
    ]);
    for (const item of merged?.media ?? []) {
      expect(fs.existsSync(item.path)).toBe(true);
      expect(path.dirname(item.path)).toBe(path.resolve(harness.paths.mediaDir, "5001"));
    }

    // Replying to ANY of the 3 album message_ids resolves all 3 media items!
    expect(readMessageMediaByMessageId(harness.paths.mediaDir, 601)).toEqual(merged!.media!);
    expect(readMessageMediaByMessageId(harness.paths.mediaDir, 602)).toEqual(merged!.media!);
    expect(readMessageMediaByMessageId(harness.paths.mediaDir, 603)).toEqual(merged!.media!);

    // Replay of photo #2 (same message_id) is deduplicated without adding a 4th attachment
    await harness.bot.handleUpdate(albumUpdates[1]!);
    expect(readInboxRecord(harness.paths.inboxDir, 5001)?.media).toHaveLength(3);

    // Once record 5001 is claimed, a late 4th album item MUST create a separate inbox record
    writeFileAtomic(
      resolveClaimFilePath(harness.paths.claimsDir, 5001),
      JSON.stringify({ attempts: 1, expires_at: 9_999_999_999 }),
    );
    await harness.bot.handleUpdate(
      createPhotoUpdate({
        updateId: 5004,
        messageId: 604,
        mediaGroupId: "album-trip-1",
        caption: "Late photo 4",
      }),
    );

    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(2);
    expect(readInboxRecord(harness.paths.inboxDir, 5001)?.media).toHaveLength(3);
    const separate = readInboxRecord(harness.paths.inboxDir, 5004);
    expect(separate?.text).toBe("Late photo 4");
    expect(separate?.media).toHaveLength(1);
    expect(fs.existsSync(resolveInboxFilePath(harness.paths.inboxDir, 5004))).toBe(true);
  });

  it("silently drops unauthorized media via allowlist and passes non-media updates through cleanly", async () => {
    const harness = createFeatureTestHarness({
      allowedUserId: 7001,
      allowedChatId: 7001,
    });
    cleanup = harness.cleanup;
    let passedCallback = false;
    installFeatures(harness.bot, harness.deps, [
      allowlistFeature,
      mediaInboxFeature,
      {
        name: "callback-spy",
        order: 875,
        registerMiddleware(bot) {
          bot.use(async (ctx, next) => {
            if (ctx.callbackQuery !== undefined) {
              passedCallback = true;
            }
            await next();
          });
        },
      },
      textInboxFeature,
    ]);

    // Unauthorized media from wrong user and wrong chat
    await harness.bot.handleUpdate(
      createPhotoUpdate({ updateId: 6001, userId: 9999, chatId: 7001 }),
    );
    await harness.bot.handleUpdate(
      createDocumentUpdate({ updateId: 6002, userId: 7001, chatId: 9999 }),
    );
    expect(harness.getFileCalls).toHaveLength(0);
    expect(harness.downloadCalls).toHaveLength(0);
    expect(harness.sent).toHaveLength(0);
    expect(harness.chatActions).toHaveLength(0);
    expect(readQueueSnapshot(harness.paths).inboxCount).toBe(0);

    // Authorized text flows through media-inbox -> text-inbox
    await harness.bot.handleUpdate(createTextUpdate("Regular text", { updateId: 6003 }));
    expect(readInboxRecord(harness.paths.inboxDir, 6003)?.text).toBe("Regular text");

    // Authorized callback_query flows through media-inbox cleanly
    await harness.bot.handleUpdate(createCallbackQueryUpdate("custom:cb", { updateId: 6004 }));
    expect(passedCallback).toBe(true);
  });

  it("commits staged cross-batch albums atomically, preserves first caption/reply_to and Photo #1 message_id, and commits when tail item fails permanently or is disabled", async () => {
    const albumStager = createAlbumBatchStager();
    const inboxMediaCountsDuringBatch2: number[] = [];

    const harness = createFeatureTestHarness({
      albumStager,
      onGetFile: (fileId) => {
        if (fileId === "perm-tail-err") {
          return { error: createGrammyError(400, "Bad Request: invalid file_id") };
        }
        return { file_path: `photos/${fileId}.jpg`, file_size: 128 };
      },
      downloadFileBytes: async (filePath) => {
        const existing5101 = readInboxRecord(harness.paths.inboxDir, 5101);
        if (existing5101 !== null) {
          inboxMediaCountsDuringBatch2.push(existing5101.media?.length ?? 0);
        }
        return new TextEncoder().encode(`staged:${filePath}`);
      },
    });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [mediaInboxFeature]);

    // 1. Caption on Photo #2 and reply_to on Photo #2 still keep Photo #1 message_id
    const replyTarget = createTextUpdate("Original question", {
      updateId: 5099,
      messageId: 799,
    }).message!;
    const batch1: Update[] = [
      createPhotoUpdate({
        updateId: 5101,
        messageId: 801,
        mediaGroupId: "cross-batch-alb",
        photos: [
          { file_id: "cb-1", file_unique_id: "u-cb-1", width: 800, height: 600, file_size: 100 },
        ],
      }),
      createPhotoUpdate({
        updateId: 5102,
        messageId: 802,
        mediaGroupId: "cross-batch-alb",
        caption: "Caption on second photo",
        replyToMessage: replyTarget,
        photos: [
          { file_id: "cb-2", file_unique_id: "u-cb-2", width: 800, height: 600, file_size: 100 },
        ],
      }),
    ];

    const res1 = await processUpdateBatch({
      updates: batch1,
      initialOffset: 5101,
      paths: harness.paths,
      albumStager,
      botToken: harness.env.botToken,
      handleUpdate: (u) => harness.bot.handleUpdate(u),
    });
    expect(res1.stoppedOnError).toBe(false);
    expect(readOffset(harness.paths.offsetFile)).toBe(5103);

    const afterBatch1 = readInboxRecord(harness.paths.inboxDir, 5101);
    expect(afterBatch1?.message_id).toBe(801);
    expect(afterBatch1?.text).toBe("Caption on second photo");
    expect(afterBatch1?.reply_to?.message_id).toBe(799);
    expect(afterBatch1?.media).toHaveLength(2);

    // 2. Cross-batch follow-up of 3 more items merges atomically onto unclaimed 5101.json
    const batch2: Update[] = [
      createPhotoUpdate({
        updateId: 5103,
        messageId: 803,
        mediaGroupId: "cross-batch-alb",
        photos: [
          { file_id: "cb-3", file_unique_id: "u-cb-3", width: 800, height: 600, file_size: 100 },
        ],
      }),
      createPhotoUpdate({
        updateId: 5104,
        messageId: 804,
        mediaGroupId: "cross-batch-alb",
        photos: [
          { file_id: "cb-4", file_unique_id: "u-cb-4", width: 800, height: 600, file_size: 100 },
        ],
      }),
      createPhotoUpdate({
        updateId: 5105,
        messageId: 805,
        mediaGroupId: "cross-batch-alb",
        photos: [
          { file_id: "cb-5", file_unique_id: "u-cb-5", width: 800, height: 600, file_size: 100 },
        ],
      }),
    ];

    const res2 = await processUpdateBatch({
      updates: batch2,
      initialOffset: 5103,
      paths: harness.paths,
      albumStager,
      botToken: harness.env.botToken,
      handleUpdate: (u) => harness.bot.handleUpdate(u),
    });
    expect(res2.stoppedOnError).toBe(false);
    // 5101.json stayed at 2 items throughout all 3 Batch 2 downloads until atomic commit!
    expect(inboxMediaCountsDuringBatch2).toEqual([2, 2, 2]);
    expect(readOffset(harness.paths.offsetFile)).toBe(5106);

    const afterBatch2 = readInboxRecord(harness.paths.inboxDir, 5101);
    expect(afterBatch2?.message_id).toBe(801);
    expect(afterBatch2?.media).toHaveLength(5);
    expect(afterBatch2?.media?.map((m) => path.basename(m.path))).toEqual([
      "01-photo.jpg",
      "02-photo.jpg",
      "03-photo.jpg",
      "04-photo.jpg",
      "05-photo.jpg",
    ]);
    for (const msgId of [801, 802, 803, 804, 805]) {
      expect(readMessageMediaByMessageId(harness.paths.mediaDir, msgId)).toEqual(
        afterBatch2!.media!,
      );
    }

    // 3. Permanent error on the LAST item of a 2-photo staged album still commits Photo #1 atomically
    const tailPermBatch: Update[] = [
      createPhotoUpdate({
        updateId: 5201,
        messageId: 901,
        mediaGroupId: "perm-tail-alb",
        caption: "Surviving first photo",
        photos: [
          { file_id: "ok-first", file_unique_id: "u-ok-first", width: 800, height: 600, file_size: 100 },
        ],
      }),
      createPhotoUpdate({
        updateId: 5202,
        messageId: 902,
        mediaGroupId: "perm-tail-alb",
        photos: [
          { file_id: "perm-tail-err", file_unique_id: "u-perm-tail", width: 800, height: 600, file_size: 100 },
        ],
      }),
    ];

    const res3 = await processUpdateBatch({
      updates: tailPermBatch,
      initialOffset: 5201,
      paths: harness.paths,
      albumStager,
      botToken: harness.env.botToken,
      handleUpdate: (u) => harness.bot.handleUpdate(u),
    });
    expect(res3.stoppedOnError).toBe(false);
    expect(readOffset(harness.paths.offsetFile)).toBe(5203);
    const partialCommit = readInboxRecord(harness.paths.inboxDir, 5201);
    expect(partialCommit?.message_id).toBe(901);
    expect(partialCommit?.text).toBe("Surviving first photo");
    expect(partialCommit?.media).toHaveLength(1);
    expect(harness.sent.map((m) => m.text)).toContain(
      translateMessage("en", "media.downloadFailed"),
    );

    // 4. All items when mediaEnabled === false: notifies user, writes 0 new inbox files, advances offset cleanly
    saveConfigOverride(harness.paths, "mediaEnabled", false);
    const disabledAlbum = createAlbumPhotoUpdates("disabled-alb", 2, {
      startUpdateId: 5301,
      startMessageId: 951,
    });
    const res4 = await processUpdateBatch({
      updates: disabledAlbum,
      initialOffset: 5301,
      paths: harness.paths,
      albumStager,
      botToken: harness.env.botToken,
      handleUpdate: (u) => harness.bot.handleUpdate(u),
    });
    expect(res4.stoppedOnError).toBe(false);
    expect(readOffset(harness.paths.offsetFile)).toBe(5303);
    expect(readInboxRecord(harness.paths.inboxDir, 5301)).toBeNull();
    expect(readInboxRecord(harness.paths.inboxDir, 5302)).toBeNull();
  });
});
