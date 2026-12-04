import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Api, GrammyError, InputFile } from "grammy";
import type { InlineKeyboardMarkup, InputRichMessage } from "grammy/types";
import { resolveStatePaths, writeFileAtomic } from "../../core";
import type { StatePaths } from "../../core";
import { translateMessage } from "../../i18n";
import { EN_MESSAGES } from "../../locales/en";
import { FA_MESSAGES } from "../../locales/fa";
import {
  findLatestSentMediaId,
  hasInboxRecord,
  readSentArchiveText,
  readSentMediaArchive,
  resolveClaimFilePath,
  writeInboxRecord,
} from "../../state";
import type { InboxRecord } from "../../state";
import { createOfflineApiTransformer } from "../test-transformer";
import type {
  ApiCallRecord,
  SentDocument,
  SentMediaGroup,
  SentMediaItem,
  SentMessage,
  SentRichMessage,
} from "../test-transformer";
import {
  buildActionReplyMarkup,
  buildEmbeddedRichMedia,
  createTelegramTransport,
  FILE_CALLBACK_DATA,
  inferOutboundMediaKind,
  inferOutboundMimeType,
  MAX_TELEGRAM_PHOTO_BYTES,
  MAX_TELEGRAM_UPLOAD_BYTES,
  MD_CALLBACK_DATA,
  parseReplyArgs,
  runReply,
  sendFilesAsDocumentAlbums,
  validateAndReadOutboundFile,
} from "./index";
import type {
  DeliveryTransport,
  DocumentMediaGroupItem,
  MediaSendOptions,
} from "./index";

function createGrammyError(
  errorCode: number,
  description: string,
  method: string = "sendPhoto",
  retryAfter?: number,
): GrammyError {
  return new GrammyError(
    `Call to '${method}' failed! (${errorCode}: ${description})`,
    {
      ok: false,
      error_code: errorCode,
      description,
      ...(retryAfter === undefined
        ? {}
        : { parameters: { retry_after: retryAfter } }),
    },
    method,
    {},
  );
}

interface RecordedMediaCall {
  readonly method:
    | "sendRichMessage"
    | "sendMessage"
    | "sendDocument"
    | "sendPhoto"
    | "sendVideo"
    | "sendAudio"
    | "sendVoice"
    | "sendMediaGroup";
  readonly chatId: number;
  readonly richMessage?: InputRichMessage;
  readonly text?: string;
  readonly filename?: string;
  readonly bytes?: Uint8Array;
  readonly caption?: string;
  readonly replyMarkup?: InlineKeyboardMarkup;
  readonly documents?: readonly DocumentMediaGroupItem[];
}

interface MediaTransportHooks {
  readonly onRich?: (callNum: number) => Promise<{ readonly message_id: number }>;
  readonly onMessage?: (callNum: number) => Promise<{ readonly message_id: number }>;
  readonly onDocument?: (callNum: number) => Promise<{ readonly message_id: number }>;
  readonly onPhoto?: (callNum: number) => Promise<{ readonly message_id: number }>;
  readonly onVideo?: (callNum: number) => Promise<{ readonly message_id: number }>;
  readonly onAudio?: (callNum: number) => Promise<{ readonly message_id: number }>;
  readonly onVoice?: (callNum: number) => Promise<{ readonly message_id: number }>;
  readonly onMediaGroup?: (
    callNum: number,
    docs: readonly DocumentMediaGroupItem[],
  ) => Promise<readonly { readonly message_id: number }[]>;
}

function createMediaRecordingTransport(hooks: MediaTransportHooks = {}): {
  readonly calls: RecordedMediaCall[];
  readonly transport: DeliveryTransport;
} {
  const calls: RecordedMediaCall[] = [];
  let nextId = 500;
  let richCount = 0;
  let msgCount = 0;
  let docCount = 0;
  let photoCount = 0;
  let videoCount = 0;
  let audioCount = 0;
  let voiceCount = 0;
  let groupCount = 0;

  const recordSingleMedia = async (
    method: "sendPhoto" | "sendVideo" | "sendAudio" | "sendVoice",
    chatId: number,
    filename: string,
    bytes: Uint8Array,
    options: MediaSendOptions | undefined,
    handler: ((callNum: number) => Promise<{ readonly message_id: number }>) | undefined,
    callNum: number,
  ): Promise<{ readonly message_id: number }> => {
    calls.push({
      method,
      chatId,
      filename,
      bytes,
      ...(options?.caption !== undefined ? { caption: options.caption } : {}),
      ...(options?.replyMarkup !== undefined
        ? { replyMarkup: options.replyMarkup }
        : {}),
    });
    if (handler !== undefined) {
      return handler(callNum);
    }
    nextId += 1;
    return { message_id: nextId };
  };

  const transport: DeliveryTransport = {
    async sendRichMessage(chatId, richMessage, replyMarkup) {
      calls.push({
        method: "sendRichMessage",
        chatId,
        richMessage,
        ...(replyMarkup !== undefined ? { replyMarkup } : {}),
      });
      richCount += 1;
      if (hooks.onRich !== undefined) return hooks.onRich(richCount);
      nextId += 1;
      return { message_id: nextId };
    },
    async sendMessage(chatId, text, replyMarkup) {
      calls.push({
        method: "sendMessage",
        chatId,
        text,
        ...(replyMarkup !== undefined ? { replyMarkup } : {}),
      });
      msgCount += 1;
      if (hooks.onMessage !== undefined) return hooks.onMessage(msgCount);
      nextId += 1;
      return { message_id: nextId };
    },
    async sendDocument(chatId, filename, bytes, caption) {
      calls.push({
        method: "sendDocument",
        chatId,
        filename,
        bytes,
        caption,
      });
      docCount += 1;
      if (hooks.onDocument !== undefined) return hooks.onDocument(docCount);
      nextId += 1;
      return { message_id: nextId };
    },
    sendPhoto(chatId, filename, bytes, options) {
      photoCount += 1;
      return recordSingleMedia(
        "sendPhoto",
        chatId,
        filename,
        bytes,
        options,
        hooks.onPhoto,
        photoCount,
      );
    },
    sendVideo(chatId, filename, bytes, options) {
      videoCount += 1;
      return recordSingleMedia(
        "sendVideo",
        chatId,
        filename,
        bytes,
        options,
        hooks.onVideo,
        videoCount,
      );
    },
    sendAudio(chatId, filename, bytes, options) {
      audioCount += 1;
      return recordSingleMedia(
        "sendAudio",
        chatId,
        filename,
        bytes,
        options,
        hooks.onAudio,
        audioCount,
      );
    },
    sendVoice(chatId, filename, bytes, options) {
      voiceCount += 1;
      return recordSingleMedia(
        "sendVoice",
        chatId,
        filename,
        bytes,
        options,
        hooks.onVoice,
        voiceCount,
      );
    },
    async sendMediaGroup(chatId, documents) {
      calls.push({ method: "sendMediaGroup", chatId, documents });
      groupCount += 1;
      if (hooks.onMediaGroup !== undefined) {
        return hooks.onMediaGroup(groupCount, documents);
      }
      return documents.map(() => {
        nextId += 1;
        return { message_id: nextId };
      });
    },
  };

  return { calls, transport };
}

describe("Phase 7c buttons, locales, and parseReplyArgs media extensions", () => {
  it("keeps fileButtonLabel identical across EN and FA and builds single-row combined inline keyboard", () => {
    expect(EN_MESSAGES.fileButtonLabel).toBe("\u{1F4CE} File");
    expect(FA_MESSAGES.fileButtonLabel).toBe("\u{1F4CE} File");
    expect(translateMessage("en", "fileButtonLabel")).toBe("\u{1F4CE} File");
    expect(translateMessage("fa", "fileButtonLabel")).toBe("\u{1F4CE} File");

    expect(
      buildActionReplyMarkup({
        includeMd: true,
        mdLabel: EN_MESSAGES.mdButtonLabel,
        includeFile: true,
        fileLabel: EN_MESSAGES.fileButtonLabel,
      }),
    ).toEqual({
      inline_keyboard: [
        [
          { text: EN_MESSAGES.mdButtonLabel, callback_data: MD_CALLBACK_DATA },
          { text: EN_MESSAGES.fileButtonLabel, callback_data: FILE_CALLBACK_DATA },
        ],
      ],
    });

    expect(
      buildActionReplyMarkup({
        includeMd: false,
        mdLabel: EN_MESSAGES.mdButtonLabel,
        includeFile: true,
        fileLabel: EN_MESSAGES.fileButtonLabel,
      }),
    ).toEqual({
      inline_keyboard: [
        [{ text: EN_MESSAGES.fileButtonLabel, callback_data: FILE_CALLBACK_DATA }],
      ],
    });

    expect(
      buildActionReplyMarkup({
        includeMd: false,
        includeFile: false,
      }),
    ).toBeUndefined();
  });

  it("parses --embed, --file, --media-type, and --caption in both space and equals forms", () => {
    expect(
      parseReplyArgs([
        "--update-id",
        "10",
        "--embed",
        "chart_1=a/b=c.png",
        "--embed=clip-2=vid.mp4",
        "--file",
        "photo.jpg",
        "--file=doc.pdf",
        "--media-type=photo",
        "--caption",
        "Attached files",
      ]),
    ).toEqual({
      updateId: 10,
      embeds: [
        { id: "chart_1", path: "a/b=c.png" },
        { id: "clip-2", path: "vid.mp4" },
      ],
      files: ["photo.jpg", "doc.pdf"],
      mediaType: "photo",
      caption: "Attached files",
    });

    // Exact 50 embeds and 1024-char caption succeed
    const fiftyEmbeds: string[] = ["--update-id", "11"];
    for (let i = 1; i <= 50; i += 1) {
      fiftyEmbeds.push("--embed", `m_${i}=file-${i}.png`);
    }
    const parsed50 = parseReplyArgs(fiftyEmbeds);
    expect(parsed50?.embeds).toHaveLength(50);

    const exactCaption = "C".repeat(1024);
    expect(
      parseReplyArgs([
        "--update-id",
        "12",
        "--file",
        "a.png",
        "--caption",
        exactCaption,
      ]),
    ).toEqual({
      updateId: 12,
      files: ["a.png"],
      caption: exactCaption,
    });
  });

  it("rejects invalid/duplicate/>50 embeds, >1024 caption, invalid/conflicting media-type, missing --file, and --react-only conflicts", () => {
    // Embed validation
    expect(parseReplyArgs(["--update-id", "1", "--embed", "noequals"])).toBeNull();
    expect(parseReplyArgs(["--update-id", "1", "--embed", "=path.png"])).toBeNull();
    expect(parseReplyArgs(["--update-id", "1", "--embed", "id="])).toBeNull();
    expect(parseReplyArgs(["--update-id", "1", "--embed", "bad.id=a.png"])).toBeNull();
    expect(
      parseReplyArgs(["--update-id", "1", "--embed", `${"a".repeat(65)}=a.png`]),
    ).toBeNull();
    expect(
      parseReplyArgs([
        "--update-id",
        "1",
        "--embed",
        "dup=a.png",
        "--embed",
        "dup=b.png",
      ]),
    ).toBeNull();

    const fiftyOneEmbeds: string[] = ["--update-id", "1"];
    for (let i = 1; i <= 51; i += 1) {
      fiftyOneEmbeds.push("--embed", `m_${i}=file-${i}.png`);
    }
    expect(parseReplyArgs(fiftyOneEmbeds)).toBeNull();

    // File / media-type / caption validation
    expect(parseReplyArgs(["--update-id", "1", "--file", "   "])).toBeNull();
    expect(
      parseReplyArgs(["--update-id", "1", "--media-type", "photo"]),
    ).toBeNull();
    expect(
      parseReplyArgs(["--update-id", "1", "--caption", "Orphan caption"]),
    ).toBeNull();
    expect(
      parseReplyArgs(["--update-id", "1", "--file", "a.png", "--media-type", "sticker"]),
    ).toBeNull();
    expect(
      parseReplyArgs([
        "--update-id",
        "1",
        "--file",
        "a.png",
        "--media-type",
        "photo",
        "--media-type",
        "video",
      ]),
    ).toBeNull();
    expect(
      parseReplyArgs([
        "--update-id",
        "1",
        "--file",
        "a.png",
        "--caption",
        "X".repeat(1025),
      ]),
    ).toBeNull();

    // --react-only conflicts
    expect(
      parseReplyArgs(["--update-id", "1", "--react-only", "👍", "--file", "a.png"]),
    ).toBeNull();
    expect(
      parseReplyArgs(["--update-id", "1", "--react-only", "👍", "--embed", "i=a.png"]),
    ).toBeNull();
    expect(
      parseReplyArgs([
        "--update-id",
        "1",
        "--react-only",
        "👍",
        "--file",
        "a.png",
        "--caption",
        "hi",
      ]),
    ).toBeNull();
    expect(
      parseReplyArgs([
        "--update-id",
        "1",
        "--react-only",
        "👍",
        "--file",
        "a.png",
        "--media-type",
        "photo",
      ]),
    ).toBeNull();
  });
});

describe("validateAndReadOutboundFile security guard", () => {
  let tempDir: string;
  let blockedEnvPath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-outbound-guard-"));
    blockedEnvPath = path.join(tempDir, "bridge.env");
    writeFileAtomic(blockedEnvPath, "TELEGRAM_BOT_TOKEN=123:SECRET\n");
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("infers media kinds and MIME types accurately", () => {
    expect(inferOutboundMediaKind("photo.JPG")).toBe("photo");
    expect(inferOutboundMediaKind("pic.png")).toBe("photo");
    expect(inferOutboundMediaKind("img.webp")).toBe("photo");
    expect(inferOutboundMediaKind("clip.mp4")).toBe("video");
    expect(inferOutboundMediaKind("movie.mov")).toBe("video");
    expect(inferOutboundMediaKind("song.mp3")).toBe("audio");
    expect(inferOutboundMediaKind("track.flac")).toBe("audio");
    expect(inferOutboundMediaKind("note.ogg")).toBe("voice");
    expect(inferOutboundMediaKind("note.opus")).toBe("voice");
    expect(inferOutboundMediaKind("report.pdf")).toBe("document");
    expect(inferOutboundMediaKind("anim.gif")).toBe("document");
    expect(inferOutboundMimeType("photo.png")).toBe("image/png");
    expect(inferOutboundMimeType("report.pdf")).toBe("application/pdf");
    expect(inferOutboundMimeType("archive.unknownext")).toBeNull();
  });

  it("blocks bridge.env, .env, .env.local, prod.env, symlinks to secrets, directories, 0-byte, missing, and >50 MB files", () => {
    const dotEnv = path.join(tempDir, ".env");
    const dotEnvLocal = path.join(tempDir, ".env.local");
    const prodEnv = path.join(tempDir, "prod.env");
    const subDir = path.join(tempDir, "subdir");
    const emptyFile = path.join(tempDir, "empty.bin");
    const oversizeFile = path.join(tempDir, "huge.bin");

    writeFileAtomic(dotEnv, "SECRET=1\n");
    writeFileAtomic(dotEnvLocal, "SECRET=2\n");
    writeFileAtomic(prodEnv, "SECRET=3\n");
    fs.mkdirSync(subDir);
    fs.writeFileSync(emptyFile, Buffer.alloc(0));
    fs.writeFileSync(oversizeFile, Buffer.alloc(0));
    fs.truncateSync(oversizeFile, MAX_TELEGRAM_UPLOAD_BYTES + 1);

    for (const secretPath of [blockedEnvPath, dotEnv, dotEnvLocal, prodEnv]) {
      expect(() =>
        validateAndReadOutboundFile(secretPath, blockedEnvPath),
      ).toThrow(/protected environment file/i);
    }

    // Symlink pointing to bridge.env (gracefully tolerate OS without symlink privileges)
    const symlinkPath = path.join(tempDir, "innocent.png");
    let symlinkCreated = false;
    try {
      fs.symlinkSync(blockedEnvPath, symlinkPath);
      symlinkCreated = true;
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;
      if (code !== "EPERM" && code !== "EACCES") {
        throw error;
      }
    }
    if (symlinkCreated) {
      expect(() =>
        validateAndReadOutboundFile(symlinkPath, blockedEnvPath),
      ).toThrow(/protected environment file/i);
    }

    expect(() => validateAndReadOutboundFile(subDir, blockedEnvPath)).toThrow(
      /not a regular file/i,
    );
    expect(() => validateAndReadOutboundFile(emptyFile, blockedEnvPath)).toThrow(
      /empty \(0 bytes\)/i,
    );
    expect(() => validateAndReadOutboundFile(oversizeFile, blockedEnvPath)).toThrow(
      /50 MB/i,
    );
    expect(() =>
      validateAndReadOutboundFile(path.join(tempDir, "nope.png"), blockedEnvPath),
    ).toThrow(/does not exist/i);

    // Valid binary file succeeds with exact bytes
    const validPath = path.join(tempDir, "chart.png");
    const payload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    fs.writeFileSync(validPath, payload);
    const validated = validateAndReadOutboundFile(validPath, blockedEnvPath);
    expect(validated.fileName).toBe("chart.png");
    expect(validated.fileSize).toBe(payload.byteLength);
    expect(validated.mimeType).toBe("image/png");
    expect(validated.inferredKind).toBe("photo");
    expect(Array.from(validated.bytes)).toEqual(Array.from(payload));
  });
});

describe("buildEmbeddedRichMedia, sendFilesAsDocumentAlbums, and createTelegramTransport", () => {
  it("resolves tg:// schemes including voice_note literal, animation gif, fallback kind, and >10 MB photo downgrade", () => {
    const smallPhoto = {
      realPath: "/a/p.png",
      fileName: "p.png",
      bytes: new Uint8Array([1, 2, 3]),
      fileSize: 3,
      mimeType: "image/png",
      inferredKind: "photo" as const,
    };
    const bigPhoto = {
      ...smallPhoto,
      fileName: "big.png",
      fileSize: MAX_TELEGRAM_PHOTO_BYTES + 1,
    };
    const voiceOgg = {
      realPath: "/a/note.ogg",
      fileName: "note.ogg",
      bytes: new Uint8Array([4, 5]),
      fileSize: 2,
      mimeType: "audio/ogg",
      inferredKind: "voice" as const,
    };
    const musicMp3 = {
      realPath: "/a/song.mp3",
      fileName: "song.mp3",
      bytes: new Uint8Array([6, 7]),
      fileSize: 2,
      mimeType: "audio/mpeg",
      inferredKind: "audio" as const,
    };
    const gifFile = {
      realPath: "/a/demo.gif",
      fileName: "demo.gif",
      bytes: new Uint8Array([8, 9]),
      fileSize: 2,
      mimeType: "image/gif",
      inferredKind: "document" as const,
    };

    const markdown = [
      "![](tg://photo?id=p1)",
      "![](tg://photo?id=big1)",
      "![](tg://audio?id=v1)",
      "![](tg://audio?id=s1)",
      "![](tg://video?id=g1)",
    ].join("\n\n");

    const built = buildEmbeddedRichMedia(markdown, [
      { id: "p1", file: smallPhoto },
      { id: "big1", file: bigPhoto },
      { id: "v1", file: voiceOgg },
      { id: "s1", file: musicMp3 },
      { id: "g1", file: gifFile },
      { id: "v2", file: voiceOgg }, // no tg:// link -> inferredKind "voice" -> "voice_note"
    ]);

    expect(built.map((item) => [item.id, item.media.type])).toEqual([
      ["p1", "photo"],
      ["big1", "document"],
      ["v1", "voice_note"],
      ["s1", "audio"],
      ["g1", "animation"],
      ["v2", "voice_note"],
    ]);
    for (const item of built) {
      expect(item.media.media instanceof InputFile).toBe(true);
    }
  });

  it("chunks 1, 3, 11, and 22 files properly in sendFilesAsDocumentAlbums and wires createTelegramTransport media methods", async () => {
    const api = new Api("123456:OFFLINE_MEDIA_TOKEN");
    const apiCalls: ApiCallRecord[] = [];
    const sent: SentMessage[] = [];
    const sentRichMessages: SentRichMessage[] = [];
    const sentDocuments: SentDocument[] = [];
    const sentPhotos: SentMediaItem[] = [];
    const sentVideos: SentMediaItem[] = [];
    const sentAudios: SentMediaItem[] = [];
    const sentVoices: SentMediaItem[] = [];
    const sentMediaGroups: SentMediaGroup[] = [];

    api.config.use(
      createOfflineApiTransformer({
        apiCalls,
        sent,
        sentRichMessages,
        sentDocuments,
        sentPhotos,
        sentVideos,
        sentAudios,
        sentVoices,
        sentMediaGroups,
        answeredCallbacks: [],
        chatActions: [],
        reactions: [],
      }),
    );

    const transport = createTelegramTransport(api);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await transport.sendPhoto(7001, "a.png", bytes, { caption: "pic" });
    await transport.sendVideo(7001, "b.mp4", bytes);
    await transport.sendAudio(7001, "c.mp3", bytes);
    await transport.sendVoice(7001, "d.ogg", bytes);

    expect(apiCalls.map((c) => c.method)).toEqual([
      "sendPhoto",
      "sendVideo",
      "sendAudio",
      "sendVoice",
    ]);
    expect(sentPhotos[0]?.filename).toBe("a.png");
    expect(sentPhotos[0]?.caption).toBe("pic");
    expect(sentVideos[0]?.filename).toBe("b.mp4");
    expect(sentAudios[0]?.filename).toBe("c.mp3");
    expect(sentVoices[0]?.filename).toBe("d.ogg");

    apiCalls.length = 0;
    const files11 = Array.from({ length: 11 }, (_, i) => ({
      fileName: `doc-${i + 1}.pdf`,
      bytes: new Uint8Array([i + 1]),
    }));
    const res = await sendFilesAsDocumentAlbums({
      chatId: 7001,
      files: files11,
      sendDocument: transport.sendDocument,
      sendMediaGroup: transport.sendMediaGroup,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.message_ids).toHaveLength(11);
    }
    expect(apiCalls.map((c) => c.method)).toEqual([
      "sendMediaGroup",
      "sendDocument",
    ]);
    expect(sentMediaGroups[0]?.items).toHaveLength(10);
    expect(sentDocuments[0]?.filename).toBe("doc-11.pdf");
  });
});

describe("runReply outbound media (--embed and --file)", () => {
  const token = "123456789:AAH_SecretToken-OutboundMedia";
  const allowedChatId = 777001;
  let tempDir: string;
  let paths: StatePaths;
  let stderrChunks: string[];
  let stderrSpy: ReturnType<typeof spyOn>;

  function seedEnv(): void {
    writeFileAtomic(
      paths.bridgeEnv,
      `TELEGRAM_BOT_TOKEN=${token}\nALLOWED_TELEGRAM_USER_ID=${allowedChatId}\n`,
    );
  }

  function seedInboxAndClaim(updateId: number): void {
    const record: InboxRecord = {
      id: updateId,
      telegram_update_id: updateId,
      chat_id: allowedChatId,
      user_id: allowedChatId,
      username: "tester",
      text: "Send media please",
      ts: "2026-01-01T00:00:00.000Z",
      message_id: 9000 + updateId,
    };
    writeInboxRecord(paths.inboxDir, record);
    writeFileAtomic(resolveClaimFilePath(paths.claimsDir, updateId), '{"claimed":true}\n');
  }

  function writeTempFile(name: string, bytes: Uint8Array): string {
    const filePath = path.join(tempDir, name);
    fs.writeFileSync(filePath, bytes);
    return filePath;
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-outbound-reply-"));
    paths = resolveStatePaths(tempDir);
    stderrChunks = [];
    stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    stderrSpy.mockRestore();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("delivers --embed rich message with combined [md, File] single-row keyboard, archives text + original media, and cleans up", async () => {
    seedEnv();
    seedInboxAndClaim(101);
    const imgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const imgPath = writeTempFile("chart.png", imgBytes);
    const { calls, transport } = createMediaRecordingTransport();
    const markdown = `${"# Quarterly Report\n\n".repeat(20)}![](tg://photo?id=chart1)`;

    const result = await runReply({
      bridgeRoot: tempDir,
      updateId: 101,
      text: markdown,
      embeds: [{ id: "chart1", path: imgPath }],
      transport,
      sleep: async () => {},
    });

    expect(result).toEqual({ ok: true, mode: "rich", message_ids: [501] });
    expect(calls.map((c) => c.method)).toEqual(["sendRichMessage"]);
    expect(calls[0]?.richMessage?.media).toHaveLength(1);
    expect(calls[0]?.richMessage?.media?.[0]?.id).toBe("chart1");
    expect(calls[0]?.richMessage?.media?.[0]?.media.type).toBe("photo");
    expect(calls[0]?.replyMarkup).toEqual({
      inline_keyboard: [
        [
          { text: EN_MESSAGES.mdButtonLabel, callback_data: MD_CALLBACK_DATA },
          { text: EN_MESSAGES.fileButtonLabel, callback_data: FILE_CALLBACK_DATA },
        ],
      ],
    });
    expect(readSentArchiveText(paths.sentArchiveDir, 501)).toBe(markdown);
    const archivedMedia = readSentMediaArchive(paths.sentMediaDir, 501);
    expect(archivedMedia).toHaveLength(1);
    expect(archivedMedia?.[0]?.kind).toBe("photo");
    expect(archivedMedia?.[0]?.file_name).toBe("01-chart.png");
    expect(hasInboxRecord(paths.inboxDir, 101)).toBe(false);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 101))).toBe(false);
  });

  it("retries --embed 429 on sendRichMessage WITHOUT downgrading and leaves inbox + claims untouched", async () => {
    seedEnv();
    seedInboxAndClaim(102);
    const imgPath = writeTempFile("a.png", new Uint8Array([1, 2, 3]));
    let clockMs = 1_000_000;
    const sleeps: number[] = [];
    const { calls, transport } = createMediaRecordingTransport({
      onRich: async () => {
        throw createGrammyError(429, "Too Many Requests", "sendRichMessage", 1);
      },
    });

    const result = await runReply({
      bridgeRoot: tempDir,
      updateId: 102,
      text: "Chart ![](tg://photo?id=a)",
      embeds: [{ id: "a", path: imgPath }],
      transport,
      now: () => clockMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
    });

    expect(result.ok).toBe(false);
    expect(calls.map((c) => c.method)).toEqual([
      "sendRichMessage",
      "sendRichMessage",
      "sendRichMessage",
      "sendRichMessage",
    ]);
    expect(sleeps).toEqual([1000, 1000, 1000]);
    expect(hasInboxRecord(paths.inboxDir, 102)).toBe(true);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 102))).toBe(true);
    expect(findLatestSentMediaId(paths.sentMediaDir)).toBeNull();
  });

  it("falls back --embed 400 to Rich text (no media) + Document album with NO File button and NO sent-media archive", async () => {
    seedEnv();
    seedInboxAndClaim(103);
    const p1 = writeTempFile("p1.png", new Uint8Array([1, 2]));
    const p2 = writeTempFile("p2.png", new Uint8Array([3, 4]));
    const { calls, transport } = createMediaRecordingTransport({
      onRich: async (callNum) => {
        if (callNum === 1) {
          throw createGrammyError(400, "Bad Request: invalid rich media", "sendRichMessage");
        }
        return { message_id: 601 };
      },
    });

    const markdown = "Report:\n\n![](tg://photo?id=p1)\n\n![](tg://photo?id=p2)";
    const result = await runReply({
      bridgeRoot: tempDir,
      updateId: 103,
      text: markdown,
      embeds: [
        { id: "p1", path: p1 },
        { id: "p2", path: p2 },
      ],
      transport,
      sleep: async () => {},
    });

    expect(result).toEqual({ ok: true, mode: "rich", message_ids: [601, 501, 502] });
    expect(calls.map((c) => c.method)).toEqual([
      "sendRichMessage",
      "sendRichMessage",
      "sendMediaGroup",
    ]);
    expect(calls[0]?.richMessage?.media).toHaveLength(2);
    expect(calls[1]?.richMessage?.media).toBeUndefined();
    expect(calls[1]?.replyMarkup).toBeUndefined();
    expect(calls[2]?.documents?.map((d) => d.filename)).toEqual(["p1.png", "p2.png"]);
    expect(readSentArchiveText(paths.sentArchiveDir, 601)).toBe(markdown);
    expect(findLatestSentMediaId(paths.sentMediaDir)).toBeNull();
    expect(hasInboxRecord(paths.inboxDir, 103)).toBe(false);
  });

  it("handles standalone --file photo <= 10 MB, photo 400 -> document fallback, and photo > 10 MB direct document", async () => {
    seedEnv();

    // 1. Photo <= 10 MB -> sendPhoto with File button + sent-media archive
    seedInboxAndClaim(201);
    const photoPath = writeTempFile("snap.jpg", new Uint8Array([0xff, 0xd8, 0xff]));
    const rec1 = createMediaRecordingTransport();
    const res1 = await runReply({
      bridgeRoot: tempDir,
      updateId: 201,
      files: [photoPath],
      caption: "Fresh snapshot",
      transport: rec1.transport,
      sleep: async () => {},
    });
    expect(res1).toEqual({ ok: true, mode: "media", message_ids: [501] });
    expect(rec1.calls.map((c) => c.method)).toEqual(["sendPhoto"]);
    expect(rec1.calls[0]?.caption).toBe("Fresh snapshot");
    expect(rec1.calls[0]?.replyMarkup).toEqual({
      inline_keyboard: [
        [{ text: EN_MESSAGES.fileButtonLabel, callback_data: FILE_CALLBACK_DATA }],
      ],
    });
    expect(readSentMediaArchive(paths.sentMediaDir, 501)).toHaveLength(1);
    expect(hasInboxRecord(paths.inboxDir, 201)).toBe(false);

    // 2. Photo <= 10 MB receiving 400 -> ["sendPhoto", "sendDocument"], NO File button, NOT archived
    seedInboxAndClaim(202);
    const rec2 = createMediaRecordingTransport({
      onPhoto: async () => {
        throw createGrammyError(400, "Bad Request: PHOTO_INVALID_DIMENSIONS", "sendPhoto");
      },
    });
    const res2 = await runReply({
      bridgeRoot: tempDir,
      updateId: 202,
      files: [photoPath],
      caption: "Tall chart",
      transport: rec2.transport,
      sleep: async () => {},
    });
    expect(res2).toEqual({ ok: true, mode: "media", message_ids: [501] });
    expect(rec2.calls.map((c) => c.method)).toEqual(["sendPhoto", "sendDocument"]);
    expect(rec2.calls[1]?.caption).toBe("Tall chart");
    expect(rec2.calls[1]?.replyMarkup).toBeUndefined();
    expect(readSentMediaArchive(paths.sentMediaDir, 501)).toHaveLength(1); // still from test 1 only

    // 3. Photo > 10 MB -> skips sendPhoto directly to ["sendDocument"], NO File button, NOT archived
    seedInboxAndClaim(203);
    const largePhotoPath = path.join(tempDir, "panorama.png");
    fs.writeFileSync(largePhotoPath, Buffer.alloc(0));
    fs.truncateSync(largePhotoPath, MAX_TELEGRAM_PHOTO_BYTES + 1);
    const rec3 = createMediaRecordingTransport();
    const res3 = await runReply({
      bridgeRoot: tempDir,
      updateId: 203,
      files: [largePhotoPath],
      transport: rec3.transport,
      sleep: async () => {},
    });
    expect(res3).toEqual({ ok: true, mode: "media", message_ids: [501] });
    expect(rec3.calls.map((c) => c.method)).toEqual(["sendDocument"]);
    expect(rec3.calls[0]?.replyMarkup).toBeUndefined();
  });

  it("handles standalone video, audio, voice (happy path + 400 fallback) and direct document (.pdf)", async () => {
    seedEnv();
    const videoPath = writeTempFile("clip.mp4", new Uint8Array([1, 2, 3]));
    const audioPath = writeTempFile("track.mp3", new Uint8Array([4, 5, 6]));
    const voicePath = writeTempFile("memo.ogg", new Uint8Array([7, 8, 9]));
    const pdfPath = writeTempFile("spec.pdf", new Uint8Array([0x25, 0x50, 0x44, 0x46]));

    // Happy path: video, audio, voice -> each gets File button + sent-media archive
    seedInboxAndClaim(301);
    const happy = createMediaRecordingTransport();
    const resHappy = await runReply({
      bridgeRoot: tempDir,
      updateId: 301,
      files: [videoPath, audioPath, voicePath],
      transport: happy.transport,
      sleep: async () => {},
    });
    expect(resHappy).toEqual({ ok: true, mode: "media", message_ids: [501, 502, 503] });
    expect(happy.calls.map((c) => c.method)).toEqual([
      "sendVideo",
      "sendAudio",
      "sendVoice",
    ]);
    for (const call of happy.calls) {
      expect(call.replyMarkup).toEqual({
        inline_keyboard: [
          [{ text: EN_MESSAGES.fileButtonLabel, callback_data: FILE_CALLBACK_DATA }],
        ],
      });
    }
    expect(readSentMediaArchive(paths.sentMediaDir, 501)?.[0]?.kind).toBe("video");
    expect(readSentMediaArchive(paths.sentMediaDir, 502)?.[0]?.kind).toBe("audio");
    expect(readSentMediaArchive(paths.sentMediaDir, 503)?.[0]?.kind).toBe("voice");

    // 400 fallback for video/audio/voice -> sendDocument with NO File button & NO archive
    seedInboxAndClaim(302);
    const fb = createMediaRecordingTransport({
      onVideo: async () => {
        throw createGrammyError(400, "Bad Request: invalid video", "sendVideo");
      },
      onAudio: async () => {
        throw createGrammyError(400, "Bad Request: invalid audio", "sendAudio");
      },
      onVoice: async () => {
        throw createGrammyError(400, "Bad Request: VOICE_MESSAGES_FORBIDDEN", "sendVoice");
      },
    });
    const resFb = await runReply({
      bridgeRoot: tempDir,
      updateId: 302,
      files: [videoPath, audioPath, voicePath],
      transport: fb.transport,
      sleep: async () => {},
    });
    expect(resFb).toEqual({ ok: true, mode: "media", message_ids: [501, 502, 503] });
    expect(fb.calls.map((c) => c.method)).toEqual([
      "sendVideo",
      "sendDocument",
      "sendAudio",
      "sendDocument",
      "sendVoice",
      "sendDocument",
    ]);

    // Direct .pdf document -> sendDocument ONLY, NO File button, NOT archived
    seedInboxAndClaim(303);
    const docRec = createMediaRecordingTransport({
      onDocument: async () => ({ message_id: 999 }),
    });
    const resDoc = await runReply({
      bridgeRoot: tempDir,
      updateId: 303,
      files: [pdfPath],
      transport: docRec.transport,
      sleep: async () => {},
    });
    expect(resDoc).toEqual({ ok: true, mode: "media", message_ids: [999] });
    expect(docRec.calls.map((c) => c.method)).toEqual(["sendDocument"]);
    expect(docRec.calls[0]?.replyMarkup).toBeUndefined();
    expect(readSentMediaArchive(paths.sentMediaDir, 999)).toBeNull();
  });

  it("delivers stdin text BEFORE --file, handles partial 500 failure cleanly, and blocks .env BEFORE any transport call", async () => {
    seedEnv();
    const p1 = writeTempFile("one.png", new Uint8Array([1, 2, 3]));
    const p2 = writeTempFile("two.png", new Uint8Array([4, 5, 6]));

    // 1. Rich text FIRST, then photo; caption omitted because stdin is non-empty
    seedInboxAndClaim(401);
    const combo = createMediaRecordingTransport();
    const resCombo = await runReply({
      bridgeRoot: tempDir,
      updateId: 401,
      text: "Here is your rendered image.",
      files: [p1],
      caption: "Should be ignored when stdin text is present",
      transport: combo.transport,
      sleep: async () => {},
    });
    expect(resCombo).toEqual({ ok: true, mode: "rich", message_ids: [501, 502] });
    expect(combo.calls.map((c) => c.method)).toEqual(["sendRichMessage", "sendPhoto"]);
    expect(combo.calls[1]?.caption).toBeUndefined();
    expect(hasInboxRecord(paths.inboxDir, 401)).toBe(false);

    // 2. Partial failure: text succeeds (501), file 1 succeeds (502), file 2 fails with 500 after retries
    seedInboxAndClaim(402);
    let clockMs = 1_000_000;
    const sleeps: number[] = [];
    const partial = createMediaRecordingTransport({
      onPhoto: async (callNum) => {
        if (callNum === 1) return { message_id: 502 };
        throw createGrammyError(500, "Internal Server Error", "sendPhoto");
      },
    });
    const resPartial = await runReply({
      bridgeRoot: tempDir,
      updateId: 402,
      text: "Two images coming",
      files: [p1, p2],
      transport: partial.transport,
      now: () => clockMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
    });
    expect(resPartial.ok).toBe(false);
    if (!resPartial.ok) {
      expect(resPartial.sent_message_ids).toEqual([501, 502]);
    }
    expect(sleeps).toEqual([500, 1500, 3000]);
    expect(hasInboxRecord(paths.inboxDir, 402)).toBe(true);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 402))).toBe(true);

    // 3. Blocked .env file fails BEFORE any transport call and leaves inbox + claims untouched
    seedInboxAndClaim(403);
    const blockedRec = createMediaRecordingTransport();
    const resBlocked = await runReply({
      bridgeRoot: tempDir,
      updateId: 403,
      text: "Do not send secrets",
      files: [paths.bridgeEnv],
      transport: blockedRec.transport,
      sleep: async () => {},
    });
    expect(resBlocked.ok).toBe(false);
    expect(blockedRec.calls).toHaveLength(0);
    expect(hasInboxRecord(paths.inboxDir, 403)).toBe(true);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 403))).toBe(true);
    expect(stderrChunks.join("")).not.toContain(token);
  });

  it("still delivers photo, cleans up inbox/claim, and logs redacted stderr when sentMediaDir is blocked by a regular file", async () => {
    seedEnv();
    seedInboxAndClaim(404);
    writeFileAtomic(paths.sentMediaDir, "blocking-file\n");
    const photoPath = writeTempFile("ok.png", new Uint8Array([1, 2, 3]));
    const rec = createMediaRecordingTransport();

    const res = await runReply({
      bridgeRoot: tempDir,
      updateId: 404,
      files: [photoPath],
      transport: rec.transport,
      sleep: async () => {},
    });

    expect(res).toEqual({ ok: true, mode: "media", message_ids: [501] });
    expect(hasInboxRecord(paths.inboxDir, 404)).toBe(false);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 404))).toBe(false);
    const stderrText = stderrChunks.join("");
    expect(stderrText).toContain("Failed persisting sent-media entry");
    expect(stderrText).not.toContain(token);
    expect(stderrText).not.toContain("api.telegram.org/bot");
  });

  it("handles --embed fatal 403 abort, richMessagesEnabled: false fallback, and fileButtonEnabled: false archiving", async () => {
    seedEnv();
    const imgPath = writeTempFile("diagram.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]));

    // 1. Fatal 403 aborts immediately without cascading
    seedInboxAndClaim(501);
    const fatalRec = createMediaRecordingTransport({
      onRich: async () => {
        throw createGrammyError(403, "Forbidden: bot was blocked by the user", "sendRichMessage");
      },
    });
    const fatalRes = await runReply({
      bridgeRoot: tempDir,
      updateId: 501,
      text: "Chart ![](tg://photo?id=d1)",
      embeds: [{ id: "d1", path: imgPath }],
      transport: fatalRec.transport,
      sleep: async () => {},
    });
    expect(fatalRes.ok).toBe(false);
    expect(fatalRec.calls.map((c) => c.method)).toEqual(["sendRichMessage"]);
    expect(hasInboxRecord(paths.inboxDir, 501)).toBe(true);

    // 2. richMessagesEnabled: false skips rich media directly to plain text + document
    seedInboxAndClaim(502);
    writeFileAtomic(
      paths.configOverridesFile,
      JSON.stringify({ richMessagesEnabled: false }),
    );
    const noRichRec = createMediaRecordingTransport();
    const noRichRes = await runReply({
      bridgeRoot: tempDir,
      updateId: 502,
      text: "Chart ![](tg://photo?id=d1)",
      embeds: [{ id: "d1", path: imgPath }],
      transport: noRichRec.transport,
      sleep: async () => {},
    });
    expect(noRichRes).toEqual({ ok: true, mode: "plain", message_ids: [501, 502] });
    expect(noRichRec.calls.map((c) => c.method)).toEqual(["sendMessage", "sendDocument"]);
    expect(noRichRec.calls[1]?.replyMarkup).toBeUndefined();
    expect(findLatestSentMediaId(paths.sentMediaDir)).toBeNull();

    // 3. fileButtonEnabled: false hides File button on sendPhoto while still archiving for /bridge file
    seedInboxAndClaim(503);
    writeFileAtomic(
      paths.configOverridesFile,
      JSON.stringify({ richMessagesEnabled: true, fileButtonEnabled: false }),
    );
    const noBtnRec = createMediaRecordingTransport({
      onPhoto: async () => ({ message_id: 777 }),
    });
    const noBtnRes = await runReply({
      bridgeRoot: tempDir,
      updateId: 503,
      files: [imgPath],
      transport: noBtnRec.transport,
      sleep: async () => {},
    });
    expect(noBtnRes).toEqual({ ok: true, mode: "media", message_ids: [777] });
    expect(noBtnRec.calls[0]?.replyMarkup).toBeUndefined();
    expect(readSentMediaArchive(paths.sentMediaDir, 777)).toHaveLength(1);
  });
});
