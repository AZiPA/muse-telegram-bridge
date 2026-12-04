import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Api, GrammyError, HttpError, InputFile } from "grammy";
import type { InlineKeyboardMarkup, InputRichMessage } from "grammy/types";
import { DEFAULT_RUNTIME_CONFIG } from "../../config";
import type { RuntimeConfig } from "../../config";
import { writeFileAtomic } from "../../core";
import { translateMessage } from "../../i18n";
import { EN_MESSAGES } from "../../locales/en";
import { FA_MESSAGES } from "../../locales/fa";
import { parseSentArchiveRecord, readSentArchiveText } from "../../state";
import {
  buildMdReplyMarkup,
  callWithDeadlineRetry,
  classifyTelegramError,
  countUnicodeChars,
  createDeliveryDeadline,
  createTelegramTransport,
  DEFAULT_DELIVERY_DEADLINE_MS,
  deliverOutboundMessage,
  detectRtlText,
  MD_CALLBACK_DATA,
  shouldAttachMdButton,
} from "./index";
import type { DeliveryTransport } from "./index";

type TransportMethod = "sendRichMessage" | "sendMessage" | "sendDocument";

interface RecordedTransportCall {
  readonly method: TransportMethod;
  readonly remainingMs: number;
  readonly chatId: number;
  readonly richMessage?: InputRichMessage;
  readonly text?: string;
  readonly replyMarkup?: InlineKeyboardMarkup;
  readonly filename?: string;
  readonly bytes?: Uint8Array;
  readonly caption?: string;
  readonly hasSignal: boolean;
}

interface FakeClock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly sleeps: number[];
  readonly advance: (ms: number) => void;
}

function createFakeClock(initialMs: number = 1_000_000): FakeClock {
  let clockMs = initialMs;
  const sleeps: number[] = [];
  return {
    now: () => clockMs,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      clockMs += ms;
    },
    sleeps,
    advance: (ms: number) => {
      clockMs += ms;
    },
  };
}

function createGrammyError(
  errorCode: number,
  description: string,
  method: string = "sendRichMessage",
  retryAfter?: number,
): GrammyError {
  return new GrammyError(
    `Call to '${method}' failed! (${errorCode}: ${description})`,
    {
      ok: false,
      error_code: errorCode,
      description,
      ...(retryAfter === undefined ? {} : { parameters: { retry_after: retryAfter } }),
    },
    method,
    {},
  );
}

function makeConfig(overrides: Partial<RuntimeConfig> = {}): RuntimeConfig {
  return { ...DEFAULT_RUNTIME_CONFIG, ...overrides };
}

interface RecordingTransportHandlers {
  readonly onRich?: (callIndex: number) => Promise<{ readonly message_id: number }>;
  readonly onMessage?: (callIndex: number) => Promise<{ readonly message_id: number }>;
  readonly onDocument?: (callIndex: number) => Promise<{ readonly message_id: number }>;
}

function createRecordingTransport(
  deadlineAt: number,
  now: () => number,
  handlers: RecordingTransportHandlers = {},
): {
  readonly calls: RecordedTransportCall[];
  readonly transport: DeliveryTransport;
} {
  const calls: RecordedTransportCall[] = [];
  let nextId = 100;
  let richIndex = 0;
  let msgIndex = 0;
  let docIndex = 0;

  const transport: DeliveryTransport = {
    async sendRichMessage(chatId, richMessage, replyMarkup, signal) {
      const remainingMs = Math.max(0, deadlineAt - now());
      calls.push({
        method: "sendRichMessage",
        remainingMs,
        chatId,
        richMessage,
        ...(replyMarkup !== undefined ? { replyMarkup } : {}),
        hasSignal: signal instanceof AbortSignal,
      });
      richIndex += 1;
      if (handlers.onRich) {
        return handlers.onRich(richIndex);
      }
      nextId += 1;
      return { message_id: nextId };
    },
    async sendMessage(chatId, text, replyMarkup, signal) {
      const remainingMs = Math.max(0, deadlineAt - now());
      calls.push({
        method: "sendMessage",
        remainingMs,
        chatId,
        text,
        ...(replyMarkup !== undefined ? { replyMarkup } : {}),
        hasSignal: signal instanceof AbortSignal,
      });
      msgIndex += 1;
      if (handlers.onMessage) {
        return handlers.onMessage(msgIndex);
      }
      nextId += 1;
      return { message_id: nextId };
    },
    async sendDocument(chatId, filename, bytes, caption, signal) {
      const remainingMs = Math.max(0, deadlineAt - now());
      calls.push({
        method: "sendDocument",
        remainingMs,
        chatId,
        filename,
        bytes,
        caption,
        hasSignal: signal instanceof AbortSignal,
      });
      docIndex += 1;
      if (handlers.onDocument) {
        return handlers.onDocument(docIndex);
      }
      nextId += 1;
      return { message_id: nextId };
    },
  };

  return { calls, transport };
}

describe("countUnicodeChars", () => {
  it("counts Unicode scalar values instead of UTF-16 code units", () => {
    expect(countUnicodeChars("")).toBe(0);
    expect(countUnicodeChars("hello")).toBe(5);
    const twentyThousandEmoji = "\u{1F600}".repeat(20_000);
    expect(twentyThousandEmoji.length).toBe(40_000);
    expect(countUnicodeChars(twentyThousandEmoji)).toBe(20_000);
    const thirtyThreeThousandEmoji = "\u{1F600}".repeat(33_000);
    expect(thirtyThreeThousandEmoji.length).toBe(66_000);
    expect(countUnicodeChars(thirtyThreeThousandEmoji)).toBe(33_000);
  });
});

describe("detectRtlText", () => {
  it("returns false for pure English and empty/non-letter text", () => {
    expect(detectRtlText("Hello world, this is plain English prose.")).toBe(false);
    expect(detectRtlText("")).toBe(false);
    expect(detectRtlText("1234567890 !@#$%^&*() \u{1F600}")).toBe(false);
    expect(detectRtlText("\uFEFFHi")).toBe(false);
    expect(detectRtlText("```ts\nconst x = 1;\n```")).toBe(false);
  });

  it("returns true for Latin technical term followed by RTL sentence (>= 30% RTL)", () => {
    const sample =
      "Python \u06CC\u06A9 \u0632\u0628\u0627\u0646 \u0628\u0631\u0646\u0627\u0645\u0647\u200C\u0646\u0648\u06CC\u0633\u06CC \u0627\u0633\u062A";
    expect(detectRtlText(sample)).toBe(true);
  });

  it("returns false for English prose containing one tiny RTL token (< 30%)", () => {
    const sample =
      "This is a detailed English paragraph mentioning \u0633\u0644\u0627\u0645 only once.";
    expect(detectRtlText(sample)).toBe(false);
  });

  it("strips fenced code, inline code, raw URLs, markdown link targets, and HTML tags before scoring", () => {
    const sample = [
      "<details open><summary>\u062E\u0644\u0627\u0635\u0647</summary>",
      "[\u0645\u0633\u062A\u0646\u062F\u0627\u062A](https://example.com/very/long/english/documentation/path)",
      "https://api.example.com/v1/extremely/long/english/endpoint",
      "tg://user?id=123456789",
      "`const extremelyLongEnglishIdentifierName = true;`",
      "```typescript",
      "export function extremelyLongEnglishCodeBlockExample(): string {",
      '  return "lots of English code that must be stripped before RTL detection";',
      "}",
      "```",
      "</details>",
    ].join("\n");
    expect(detectRtlText(sample)).toBe(true);
  });

  it("enforces exact 30% threshold and counts Greek and Cyrillic as strong LTR", () => {
    // 3 RTL + 7 Latin = 3/10 = 0.30 -> true
    expect(detectRtlText("\u0633\u0644\u0627 abcdefg")).toBe(true);
    // 2 RTL + 7 Latin = 2/9 = 0.222 -> false
    expect(detectRtlText("\u0633\u0644 abcdefg")).toBe(false);
    // 2 RTL + 8 Greek/Cyrillic = 2/10 = 0.20 -> false
    expect(
      detectRtlText("\u03B1\u03B2\u03B3\u03B4\u0410\u0411\u0412\u0413 \u0633\u0644"),
    ).toBe(false);
  });
});

describe("classifyTelegramError", () => {
  it("classifies 429 with clamped retryAfterMs, 5xx/HttpError as retry_transient, 401/403 as fatal", () => {
    expect(
      classifyTelegramError(createGrammyError(429, "Too Many Requests", "sendMessage", 0)),
    ).toEqual({ kind: "retry_429", retryAfterMs: 1000 });
    expect(
      classifyTelegramError(createGrammyError(429, "Too Many Requests", "sendMessage")),
    ).toEqual({ kind: "retry_429", retryAfterMs: 1000 });
    expect(
      classifyTelegramError(createGrammyError(429, "Too Many Requests", "sendMessage", 15)),
    ).toEqual({ kind: "retry_429", retryAfterMs: 15_000 });
    expect(
      classifyTelegramError(createGrammyError(429, "Too Many Requests", "sendMessage", 999)),
    ).toEqual({ kind: "retry_429", retryAfterMs: 60_000 });

    expect(classifyTelegramError(createGrammyError(500, "Internal"))).toEqual({
      kind: "retry_transient",
    });
    expect(classifyTelegramError(createGrammyError(503, "Unavailable"))).toEqual({
      kind: "retry_transient",
    });
    expect(
      classifyTelegramError(new HttpError("Network error", new Error("ECONNRESET"))),
    ).toEqual({ kind: "retry_transient" });

    expect(classifyTelegramError(createGrammyError(401, "Unauthorized"))).toEqual({
      kind: "fatal",
    });
    expect(classifyTelegramError(createGrammyError(403, "Forbidden"))).toEqual({
      kind: "fatal",
    });
    expect(classifyTelegramError(new Error("Generic timeout"))).toEqual({ kind: "fatal" });
  });

  it("distinguishes fatal non-format 400 errors from fallback_400 errors", () => {
    const fatalDescriptions = [
      "Bad Request: chat not found",
      "Bad Request: PEER_ID_INVALID",
      "Bad Request: bot was blocked by the user",
      "Bad Request: user is deactivated",
      "Bad Request: CHAT_WRITE_FORBIDDEN",
      "Bad Request: have no rights to send a message",
      "Bad Request: not enough rights to send text messages",
      "Bad Request: group chat was deactivated",
    ];
    for (const desc of fatalDescriptions) {
      expect(classifyTelegramError(createGrammyError(400, desc))).toEqual({
        kind: "fatal",
      });
    }

    expect(
      classifyTelegramError(createGrammyError(400, "Bad Request: can't parse entities")),
    ).toEqual({ kind: "fallback_400" });
    expect(
      classifyTelegramError(createGrammyError(400, "Bad Request: message is too long")),
    ).toEqual({ kind: "fallback_400" });
  });
});

describe("mdButton helpers and Phase 6b locale keys", () => {
  it("uses identical mdButtonLabel across en and fa and short mdAutoCaption under 200 chars", () => {
    expect(EN_MESSAGES.mdButtonLabel).toBe("\u{1F4C4} .md");
    expect(FA_MESSAGES.mdButtonLabel).toBe("\u{1F4C4} .md");
    expect(translateMessage("en", "mdButtonLabel")).toBe("\u{1F4C4} .md");
    expect(translateMessage("fa", "mdButtonLabel")).toBe("\u{1F4C4} .md");
    expect(EN_MESSAGES.mdAutoCaption.length).toBeGreaterThan(0);
    expect(EN_MESSAGES.mdAutoCaption.length).toBeLessThan(200);
    expect(FA_MESSAGES.mdAutoCaption.length).toBeGreaterThan(0);
    expect(FA_MESSAGES.mdAutoCaption.length).toBeLessThan(200);
  });

  it("builds typed InlineKeyboardMarkup and checks button thresholds", () => {
    const config = makeConfig({ mdButtonEnabled: true, mdButtonMinChars: 10 });
    expect(shouldAttachMdButton("123456789", config)).toBe(false);
    expect(shouldAttachMdButton("1234567890", config)).toBe(true);
    expect(shouldAttachMdButton("1234567890", config, false)).toBe(false);
    expect(
      shouldAttachMdButton("1234567890", makeConfig({ mdButtonEnabled: false, mdButtonMinChars: 0 })),
    ).toBe(false);
    expect(buildMdReplyMarkup("\u{1F4C4} .md")).toEqual({
      inline_keyboard: [[{ text: "\u{1F4C4} .md", callback_data: MD_CALLBACK_DATA }]],
    });
  });
});

describe("callWithDeadlineRetry", () => {
  it("throws immediately without invoking fn when deadline is already expired", async () => {
    const clock = createFakeClock(5000);
    const deadline = createDeliveryDeadline(0, clock.now);
    let invoked = 0;

    await expect(
      callWithDeadlineRetry(
        async () => {
          invoked += 1;
          return "ok";
        },
        clock.sleep,
        deadline,
      ),
    ).rejects.toThrow("Delivery deadline exceeded");
    expect(invoked).toBe(0);
    expect(clock.sleeps).toEqual([]);
  });
});

describe("createTelegramTransport", () => {
  it("wires sendRichMessage, sendMessage, and in-memory InputFile sendDocument with signal forwarding", async () => {
    const api = new Api("123456789:TEST_TOKEN");
    const richCalls: unknown[] = [];
    const msgCalls: unknown[] = [];
    const docCalls: Array<{
      chatId: number | string;
      doc: unknown;
      other: unknown;
      signal: unknown;
    }> = [];

    const richSpy = spyOn(api, "sendRichMessage").mockImplementation(
      async (chatId, richMessage, other, signal) => {
        richCalls.push({ chatId, richMessage, other, signal });
        return {
          message_id: 11,
          date: 0,
          chat: { id: 42, type: "private", first_name: "U" },
          rich_message: { blocks: [] },
        };
      },
    );
    const msgSpy = spyOn(api, "sendMessage").mockImplementation(
      async (chatId, text, other, signal) => {
        msgCalls.push({ chatId, text, other, signal });
        return {
          message_id: 12,
          date: 0,
          chat: { id: 42, type: "private", first_name: "U" },
          text,
        };
      },
    );
    const docSpy = spyOn(api, "sendDocument").mockImplementation(
      async (chatId, doc, other, signal) => {
        docCalls.push({ chatId, doc, other, signal });
        return {
          message_id: 13,
          date: 0,
          chat: { id: 42, type: "private", first_name: "U" },
          document: { file_id: "f1", file_unique_id: "u1" },
        };
      },
    );

    try {
      const transport = createTelegramTransport(api);
      const markup = buildMdReplyMarkup("\u{1F4C4} .md");
      const signal = AbortSignal.timeout(5000);

      const r1 = await transport.sendRichMessage(42, { markdown: "**hi**" }, markup, signal);
      const r2 = await transport.sendMessage(42, "plain", markup, signal);
      const r3 = await transport.sendDocument(
        42,
        "muse-9.md",
        Buffer.from("# Title\nBody", "utf8"),
        "Full response attached as Markdown.",
        signal,
      );

      expect(r1.message_id).toBe(11);
      expect(r2.message_id).toBe(12);
      expect(r3.message_id).toBe(13);
      expect(richCalls).toEqual([
        {
          chatId: 42,
          richMessage: { markdown: "**hi**" },
          other: { reply_markup: markup },
          signal,
        },
      ]);
      expect(msgCalls).toEqual([
        {
          chatId: 42,
          text: "plain",
          other: { reply_markup: markup },
          signal,
        },
      ]);
      expect(docCalls).toHaveLength(1);
      const docCall = docCalls[0]!;
      expect(docCall.chatId).toBe(42);
      expect(docCall.doc instanceof InputFile).toBe(true);
      if (docCall.doc instanceof InputFile) {
        expect(docCall.doc.filename).toBe("muse-9.md");
      }
      expect(docCall.other).toEqual({ caption: "Full response attached as Markdown." });
      expect(docCall.signal).toBe(signal);
    } finally {
      richSpy.mockRestore();
      msgSpy.mockRestore();
      docSpy.mockRestore();
    }
  });
});

describe("deliverOutboundMessage", () => {
  const chatId = 777001;
  const botToken = "123456789:AAH_SecretToken-DeliveryTest";
  let tempDir: string;
  let archiveDir: string;
  let stderrChunks: string[];
  let stderrSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-deliver-test-"));
    archiveDir = path.join(tempDir, "sent-archive");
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

  it("rejects empty and whitespace-only text with zero transport calls", async () => {
    const clock = createFakeClock();
    const { calls, transport } = createRecordingTransport(
      clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
      clock.now,
    );

    for (const empty of ["", "   \n\t  "]) {
      const res = await deliverOutboundMessage({
        chatId,
        text: empty,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
      });
      expect(res).toEqual({ ok: false, error: "empty_text" });
    }
    expect(calls).toEqual([]);
  });

  describe("Bucket 1: Short (<= maxChunkLength)", () => {
    it("delivers rich message on first attempt and archives it", async () => {
      const clock = createFakeClock();
      const text = "Short **markdown** reply.".repeat(20); // >= 300 chars
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 10 },
      });

      expect(res).toEqual({ ok: true, mode: "rich", message_ids: [101] });
      expect(calls.map((c) => c.method)).toEqual(["sendRichMessage"]);
      expect(calls[0]?.richMessage).toEqual({ markdown: text });
      expect(calls[0]?.replyMarkup).toEqual(buildMdReplyMarkup("\u{1F4C4} .md"));
      expect(calls[0]?.hasSignal).toBe(true);
      expect(readSentArchiveText(archiveDir, 101)).toBe(text);
    });

    it("falls back from Rich 400 to Plain sendMessage and archives it", async () => {
      const clock = createFakeClock();
      const text = "Short message triggering rich fallback.".repeat(10);
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        {
          onRich: async () => {
            throw createGrammyError(400, "Bad Request: invalid rich markdown");
          },
        },
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 11 },
      });

      expect(res).toEqual({ ok: true, mode: "plain", message_ids: [101] });
      expect(calls.map((c) => c.method)).toEqual(["sendRichMessage", "sendMessage"]);
      expect(calls[1]?.text).toBe(text);
      expect(calls[1]?.replyMarkup).toEqual(buildMdReplyMarkup("\u{1F4C4} .md"));
      expect(readSentArchiveText(archiveDir, 101)).toBe(text);
    });

    it("falls back from Rich 400 + Plain 400 to .md Document with no reply_markup and archives it", async () => {
      const clock = createFakeClock();
      const text = "Short content rejected by rich and plain.".repeat(10);
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        {
          onRich: async () => {
            throw createGrammyError(400, "Bad Request: rich parse error");
          },
          onMessage: async () => {
            throw createGrammyError(400, "Bad Request: message rejected", "sendMessage");
          },
        },
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        filename: "muse-12.md",
        archive: { archiveDir, maxEntries: 50, updateId: 12 },
      });

      expect(res).toEqual({ ok: true, mode: "document", message_ids: [101] });
      expect(calls.map((c) => c.method)).toEqual([
        "sendRichMessage",
        "sendMessage",
        "sendDocument",
      ]);
      const docCall = calls[2]!;
      expect(docCall.filename).toBe("muse-12.md");
      expect(Buffer.from(docCall.bytes ?? []).toString("utf8")).toBe(text);
      expect(docCall.caption).toBe(EN_MESSAGES.mdAutoCaption);
      expect((docCall.caption ?? "").length).toBeLessThanOrEqual(200);
      expect(docCall.replyMarkup).toBeUndefined();
      expect(readSentArchiveText(archiveDir, 101)).toBe(text);
    });
  });

  describe("Bucket 2: Medium (4097..32768 Unicode chars)", () => {
    it("delivers medium text via Rich message and archives it", async () => {
      const clock = createFakeClock();
      const text = "M".repeat(5000);
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 20 },
      });

      expect(res).toEqual({ ok: true, mode: "rich", message_ids: [101] });
      expect(calls.map((c) => c.method)).toEqual(["sendRichMessage"]);
      expect(readSentArchiveText(archiveDir, 101)).toBe(text);
    });

    it("routes 20,000 surrogate-pair emoji (.length 40,000 > 32,768, Unicode 20,000 <= 32,768) to Bucket 2 Rich", async () => {
      const clock = createFakeClock();
      const text = "\u{1F600}".repeat(20_000);
      expect(text.length).toBe(40_000);
      expect(countUnicodeChars(text)).toBe(20_000);
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 21 },
      });

      expect(res).toEqual({ ok: true, mode: "rich", message_ids: [101] });
      expect(calls.map((c) => c.method)).toEqual(["sendRichMessage"]);
      expect(readSentArchiveText(archiveDir, 101)).toBe(text);
    });

    it("falls back from Rich 400 to .md Document directly (skipping plain) and archives it", async () => {
      const clock = createFakeClock();
      const text = "Medium ".repeat(800);
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        {
          onRich: async () => {
            throw createGrammyError(400, "Bad Request: too many blocks");
          },
        },
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 22 },
      });

      expect(res).toEqual({ ok: true, mode: "document", message_ids: [101] });
      expect(calls.map((c) => c.method)).toEqual(["sendRichMessage", "sendDocument"]);
      expect(calls[1]?.replyMarkup).toBeUndefined();
      expect(calls[1]?.filename).toBe("muse-22.md");
      expect(readSentArchiveText(archiveDir, 101)).toBe(text);
    });

    it("falls back from Rich 400 + Doc 400 to Chunked Plain with button ONLY on last chunk and archives primary + alias", async () => {
      const clock = createFakeClock();
      const text = `${"A".repeat(3000)}\n\n${"B".repeat(3000)}`;
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        {
          onRich: async () => {
            throw createGrammyError(400, "Bad Request: rich failed");
          },
          onDocument: async () => {
            throw createGrammyError(400, "Bad Request: doc failed", "sendDocument");
          },
        },
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 23 },
      });

      expect(res).toEqual({ ok: true, mode: "chunked", message_ids: [101, 102] });
      expect(calls.map((c) => c.method)).toEqual([
        "sendRichMessage",
        "sendDocument",
        "sendMessage",
        "sendMessage",
      ]);
      expect(calls[2]?.replyMarkup).toBeUndefined();
      expect(calls[3]?.replyMarkup).toEqual(buildMdReplyMarkup("\u{1F4C4} .md"));
      expect(readSentArchiveText(archiveDir, 101)).toBe(text);
      expect(readSentArchiveText(archiveDir, 102)).toBe(text);
    });
  });

  describe("Bucket 3: Oversize (> 32768 Unicode chars)", () => {
    it("skips Rich and delivers oversize ASCII and 33,000 emoji directly as .md Document and archives", async () => {
      for (const text of ["X".repeat(32_769), "\u{1F600}".repeat(33_000)]) {
        const clock = createFakeClock();
        const { calls, transport } = createRecordingTransport(
          clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
          clock.now,
        );

        const res = await deliverOutboundMessage({
          chatId,
          text,
          config: makeConfig(),
          transport,
          sleep: clock.sleep,
          now: clock.now,
          archive: { archiveDir, maxEntries: 50, updateId: 30 },
        });

        expect(res).toEqual({ ok: true, mode: "document", message_ids: [101] });
        expect(calls.map((c) => c.method)).toEqual(["sendDocument"]);
        expect(calls[0]?.replyMarkup).toBeUndefined();
        expect(Buffer.from(calls[0]?.bytes ?? []).toString("utf8")).toBe(text);
        expect(readSentArchiveText(archiveDir, 101)).toBe(text);
      }
    });

    it("falls back from oversize Doc 400 to Chunked Plain with button ONLY on last chunk and archives all IDs", async () => {
      const clock = createFakeClock();
      const text = Array.from({ length: 9 }, (_, i) => String(i).repeat(3800)).join("\n\n");
      expect(countUnicodeChars(text)).toBeGreaterThan(32_768);
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        {
          onDocument: async () => {
            throw createGrammyError(400, "Bad Request: upload blocked", "sendDocument");
          },
        },
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 31 },
      });

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.mode).toBe("chunked");
        expect(res.message_ids.length).toBeGreaterThan(2);
        expect(calls[0]?.method).toBe("sendDocument");
        const messageCalls = calls.slice(1);
        expect(messageCalls.every((c) => c.method === "sendMessage")).toBe(true);
        for (let i = 0; i < messageCalls.length - 1; i += 1) {
          expect(messageCalls[i]?.replyMarkup).toBeUndefined();
        }
        expect(messageCalls[messageCalls.length - 1]?.replyMarkup).toEqual(
          buildMdReplyMarkup("\u{1F4C4} .md"),
        );
        expect(readSentArchiveText(archiveDir, res.message_ids[0]!)).toBe(text);
        expect(
          readSentArchiveText(archiveDir, res.message_ids[res.message_ids.length - 1]!),
        ).toBe(text);
      }
    });
  });

  describe("Error Classification, Call Sequence & Shared Deadline Proof", () => {
    it("retries 429 on the SAME method 3 times and NEVER downgrades", async () => {
      const clock = createFakeClock();
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        {
          onRich: async () => {
            throw createGrammyError(429, "Too Many Requests", "sendRichMessage", 1);
          },
        },
      );

      const res = await deliverOutboundMessage({
        chatId,
        text: "Hello",
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
      });

      expect(res.ok).toBe(false);
      expect(calls.map((c) => c.method)).toEqual([
        "sendRichMessage",
        "sendRichMessage",
        "sendRichMessage",
        "sendRichMessage",
      ]);
      expect(calls.map((c) => c.remainingMs)).toEqual([
        180_000,
        179_000,
        178_000,
        177_000,
      ]);
      expect(clock.sleeps).toEqual([1000, 1000, 1000]);
    });

    it("cuts off 429 retries early when next retry_after >= remaining deadline", async () => {
      const clock = createFakeClock();
      const deliveryDeadlineMs = 90_000;
      const { calls, transport } = createRecordingTransport(
        clock.now() + deliveryDeadlineMs,
        clock.now,
        {
          onRich: async () => {
            throw createGrammyError(429, "Too Many Requests", "sendRichMessage", 60);
          },
        },
      );

      const res = await deliverOutboundMessage({
        chatId,
        text: "Rate limited",
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        deliveryDeadlineMs,
      });

      expect(res.ok).toBe(false);
      expect(calls.map((c) => c.method)).toEqual(["sendRichMessage", "sendRichMessage"]);
      expect(calls.map((c) => c.remainingMs)).toEqual([90_000, 30_000]);
      expect(clock.sleeps).toEqual([60_000]);
    });

    it("retries HttpError and 500 with [500, 1500, 3000] backoff on exhaustion and recovers on attempt 3", async () => {
      // Exhaustion on 500
      const clock1 = createFakeClock();
      const rec1 = createRecordingTransport(
        clock1.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock1.now,
        {
          onRich: async () => {
            throw createGrammyError(500, "Internal Server Error");
          },
        },
      );
      const failRes = await deliverOutboundMessage({
        chatId,
        text: "Transient failure",
        config: makeConfig(),
        transport: rec1.transport,
        sleep: clock1.sleep,
        now: clock1.now,
      });
      expect(failRes.ok).toBe(false);
      expect(rec1.calls.map((c) => c.method)).toEqual([
        "sendRichMessage",
        "sendRichMessage",
        "sendRichMessage",
        "sendRichMessage",
      ]);
      expect(clock1.sleeps).toEqual([500, 1500, 3000]);

      // Recovery on attempt 3 with HttpError
      const clock2 = createFakeClock();
      const rec2 = createRecordingTransport(
        clock2.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock2.now,
        {
          onRich: async (idx) => {
            if (idx <= 2) {
              throw new HttpError("Network blip", new Error("ECONNRESET"));
            }
            return { message_id: 555 };
          },
        },
      );
      const okRes = await deliverOutboundMessage({
        chatId,
        text: "Recovers on third try",
        config: makeConfig(),
        transport: rec2.transport,
        sleep: clock2.sleep,
        now: clock2.now,
      });
      expect(okRes).toEqual({ ok: true, mode: "rich", message_ids: [555] });
      expect(rec2.calls.map((c) => c.method)).toEqual([
        "sendRichMessage",
        "sendRichMessage",
        "sendRichMessage",
      ]);
      expect(clock2.sleeps).toEqual([500, 1500]);
    });

    it("shares one un-reset wall-clock deadline across fallback rungs and skips step 2 if deadline expires during step 1", async () => {
      // Slow step 1 (+20_000ms) -> step 2 receives 160_000ms -> slow step 2 (+30_000ms) -> step 3 receives 130_000ms
      const clock1 = createFakeClock();
      const rec1 = createRecordingTransport(
        clock1.now() + 180_000,
        clock1.now,
        {
          onRich: async () => {
            clock1.advance(20_000);
            throw createGrammyError(400, "Bad Request: bad rich syntax");
          },
          onMessage: async () => {
            clock1.advance(30_000);
            throw createGrammyError(400, "Bad Request: bad plain text", "sendMessage");
          },
          onDocument: async () => ({ message_id: 801 }),
        },
      );
      const res1 = await deliverOutboundMessage({
        chatId,
        text: "Slow cascade test",
        config: makeConfig(),
        transport: rec1.transport,
        sleep: clock1.sleep,
        now: clock1.now,
        deliveryDeadlineMs: 180_000,
      });
      expect(res1).toEqual({ ok: true, mode: "document", message_ids: [801] });
      expect(rec1.calls.map((c) => ({ method: c.method, remainingMs: c.remainingMs }))).toEqual([
        { method: "sendRichMessage", remainingMs: 180_000 },
        { method: "sendMessage", remainingMs: 160_000 },
        { method: "sendDocument", remainingMs: 130_000 },
      ]);

      // Medium bucket slow step 1 (+20_000ms) -> sendDocument receives 160_000ms
      const clockMed = createFakeClock();
      const recMed = createRecordingTransport(
        clockMed.now() + 180_000,
        clockMed.now,
        {
          onRich: async () => {
            clockMed.advance(20_000);
            throw createGrammyError(400, "Bad Request: rich failed");
          },
          onDocument: async () => ({ message_id: 802 }),
        },
      );
      const resMed = await deliverOutboundMessage({
        chatId,
        text: "Z".repeat(5000),
        config: makeConfig(),
        transport: recMed.transport,
        sleep: clockMed.sleep,
        now: clockMed.now,
        deliveryDeadlineMs: 180_000,
      });
      expect(resMed).toEqual({ ok: true, mode: "document", message_ids: [802] });
      expect(
        recMed.calls.map((c) => ({ method: c.method, remainingMs: c.remainingMs })),
      ).toEqual([
        { method: "sendRichMessage", remainingMs: 180_000 },
        { method: "sendDocument", remainingMs: 160_000 },
      ]);

      // Clock passes deadlineAt during step 1 -> step 2 is NEVER started
      const clock2 = createFakeClock();
      const rec2 = createRecordingTransport(
        clock2.now() + 50_000,
        clock2.now,
        {
          onRich: async () => {
            clock2.advance(50_000);
            throw createGrammyError(400, "Bad Request: rich failed");
          },
        },
      );
      const res2 = await deliverOutboundMessage({
        chatId,
        text: "Expired during step 1",
        config: makeConfig(),
        transport: rec2.transport,
        sleep: clock2.sleep,
        now: clock2.now,
        deliveryDeadlineMs: 50_000,
      });
      expect(res2.ok).toBe(false);
      expect(rec2.calls.map((c) => c.method)).toEqual(["sendRichMessage"]);
    });

    it("fails immediately on 401, 403, and non-format fatal 400 errors without cascading or retrying", async () => {
      const fatalErrors = [
        createGrammyError(401, "Unauthorized"),
        createGrammyError(403, "Forbidden: bot was blocked by the user"),
        createGrammyError(400, "Bad Request: chat not found"),
        createGrammyError(400, "Bad Request: PEER_ID_INVALID"),
      ];

      for (const fatalError of fatalErrors) {
        const clock = createFakeClock();
        const { calls, transport } = createRecordingTransport(
          clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
          clock.now,
          {
            onRich: async () => {
              throw fatalError;
            },
          },
        );
        const res = await deliverOutboundMessage({
          chatId,
          text: "Should fail immediately",
          config: makeConfig(),
          transport,
          sleep: clock.sleep,
          now: clock.now,
        });
        expect(res.ok).toBe(false);
        expect(calls.map((c) => c.method)).toEqual(["sendRichMessage"]);
        expect(clock.sleeps).toEqual([]);
      }
    });
  });

  describe("Partial Chunked Failure", () => {
    it("preserves already-sent message IDs when chunk 2 fails with 500 after retries", async () => {
      const clock = createFakeClock();
      const text = `${"A".repeat(200)}\n\n${"B".repeat(200)}`;
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        {
          onMessage: async (idx) => {
            if (idx === 1) {
              return { message_id: 901 };
            }
            throw createGrammyError(500, "Internal Server Error", "sendMessage");
          },
        },
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig({ richMessagesEnabled: false, maxChunkLength: 256 }),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 40 },
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.sent_message_ids).toEqual([901]);
      }
      expect(calls.map((c) => c.method)).toEqual([
        "sendMessage",
        "sendMessage",
        "sendMessage",
        "sendMessage",
        "sendMessage",
      ]);
      expect(clock.sleeps).toEqual([500, 1500, 3000]);
      expect(readSentArchiveText(archiveDir, 901)).toBeNull();
    });
  });

  describe("RTL is_rtl flag and overrides", () => {
    it("sets is_rtl: true only when RTL applies and honors explicit isRtl overrides", async () => {
      const clock = createFakeClock();
      const rtlText =
        "Python \u06CC\u06A9 \u0632\u0628\u0627\u0646 \u0628\u0631\u0646\u0627\u0645\u0647\u200C\u0646\u0648\u06CC\u0633\u06CC \u0627\u0633\u062A";
      const ltrText = "Pure English markdown reply";
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
      );

      await deliverOutboundMessage({
        chatId,
        text: rtlText,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
      });
      await deliverOutboundMessage({
        chatId,
        text: ltrText,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
      });
      await deliverOutboundMessage({
        chatId,
        text: ltrText,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        isRtl: true,
      });
      await deliverOutboundMessage({
        chatId,
        text: rtlText,
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        isRtl: false,
      });

      expect(calls[0]?.richMessage).toEqual({ markdown: rtlText, is_rtl: true });
      expect(calls[1]?.richMessage).toEqual({ markdown: ltrText });
      expect("is_rtl" in (calls[1]?.richMessage ?? {})).toBe(false);
      expect(calls[2]?.richMessage).toEqual({ markdown: ltrText, is_rtl: true });
      expect(calls[3]?.richMessage).toEqual({ markdown: rtlText });
      expect("is_rtl" in (calls[3]?.richMessage ?? {})).toBe(false);
    });
  });

  describe("mdButtonEnabled, mdButtonMinChars, allowMdButton, and richMessagesEnabled: false", () => {
    it("attaches button only when enabled, allowed, above threshold, and never on document", async () => {
      const clock = createFakeClock();
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
      );

      // Below threshold -> omitted
      await deliverOutboundMessage({
        chatId,
        text: "short",
        config: makeConfig({ mdButtonEnabled: true, mdButtonMinChars: 300 }),
        transport,
        sleep: clock.sleep,
        now: clock.now,
      });
      // Above threshold -> attached
      await deliverOutboundMessage({
        chatId,
        text: "A".repeat(300),
        config: makeConfig({ mdButtonEnabled: true, mdButtonMinChars: 300 }),
        transport,
        sleep: clock.sleep,
        now: clock.now,
      });
      // mdButtonEnabled: false -> omitted
      await deliverOutboundMessage({
        chatId,
        text: "A".repeat(400),
        config: makeConfig({ mdButtonEnabled: false, mdButtonMinChars: 0 }),
        transport,
        sleep: clock.sleep,
        now: clock.now,
      });
      // allowMdButton: false -> omitted
      await deliverOutboundMessage({
        chatId,
        text: "A".repeat(400),
        config: makeConfig({ mdButtonEnabled: true, mdButtonMinChars: 0 }),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        allowMdButton: false,
      });

      expect(calls[0]?.replyMarkup).toBeUndefined();
      expect(calls[1]?.replyMarkup).toEqual(buildMdReplyMarkup("\u{1F4C4} .md"));
      expect(calls[2]?.replyMarkup).toBeUndefined();
      expect(calls[3]?.replyMarkup).toBeUndefined();
    });

    it("skips Rich directly to chunked plain sendMessage when richMessagesEnabled is false", async () => {
      const clock = createFakeClock();
      const text = `${"A".repeat(200)}\n\n${"B".repeat(200)}`;
      const { calls, transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
      );

      const res = await deliverOutboundMessage({
        chatId,
        text,
        config: makeConfig({
          richMessagesEnabled: false,
          maxChunkLength: 256,
          mdButtonEnabled: true,
          mdButtonMinChars: 100,
        }),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 50 },
      });

      expect(res).toEqual({ ok: true, mode: "chunked", message_ids: [101, 102] });
      expect(calls.map((c) => c.method)).toEqual(["sendMessage", "sendMessage"]);
      expect(calls[0]?.replyMarkup).toBeUndefined();
      expect(calls[1]?.replyMarkup).toEqual(buildMdReplyMarkup("\u{1F4C4} .md"));
      expect(readSentArchiveText(archiveDir, 101)).toBe(text);
      expect(readSentArchiveText(archiveDir, 102)).toBe(text);
    });
  });

  describe("OS-independent best-effort archive failure", () => {
    it("succeeds and logs redacted warning when archiveDir points to an existing regular file", async () => {
      const blockingFile = path.join(tempDir, "archive-blocker");
      writeFileAtomic(blockingFile, "not a directory\n");

      const clock = createFakeClock();
      const { transport } = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
      );

      const res = await deliverOutboundMessage({
        chatId,
        text: "Delivered even if archive fails",
        config: makeConfig(),
        transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir: blockingFile, maxEntries: 50, updateId: 60 },
        botToken,
      });

      expect(res).toEqual({ ok: true, mode: "rich", message_ids: [101] });
      const stderrText = stderrChunks.join("");
      expect(stderrText).toContain("Failed persisting sent-archive entry");
      expect(stderrText).not.toContain(botToken);
      expect(stderrText).not.toContain("api.telegram.org/bot");
    });
  });

  describe("Archive Observability (mode & is_rtl)", () => {
    it("persists winning mode and resolved is_rtl on rich deliveries and omits is_rtl on non-rich deliveries", async () => {
      const clock = createFakeClock();
      const rtlSample =
        "Python \u06CC\u06A9 \u0632\u0628\u0627\u0646 \u0628\u0631\u0646\u0627\u0645\u0647\u200C\u0646\u0648\u06CC\u0633\u06CC \u0627\u0633\u062A";

      // 1. Rich LTR delivery -> mode: "rich", is_rtl: false
      const ltrRec = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
      );
      const ltrRes = await deliverOutboundMessage({
        chatId,
        text: "English rich reply",
        config: makeConfig(),
        transport: ltrRec.transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 70 },
      });
      expect(ltrRes).toEqual({ ok: true, mode: "rich", message_ids: [101] });
      const ltrRecord = parseSentArchiveRecord(
        JSON.parse(fs.readFileSync(path.join(archiveDir, "101.json"), "utf8")),
      );
      expect(ltrRecord).toMatchObject({
        message_id: 101,
        text: "English rich reply",
        update_id: 70,
        mode: "rich",
        is_rtl: false,
      });

      // 2. Rich RTL delivery -> mode: "rich", is_rtl: true
      const rtlRec = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        { onRich: async () => ({ message_id: 201 }) },
      );
      const rtlRes = await deliverOutboundMessage({
        chatId,
        text: rtlSample,
        config: makeConfig(),
        transport: rtlRec.transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 71 },
      });
      expect(rtlRes).toEqual({ ok: true, mode: "rich", message_ids: [201] });
      const rtlRecord = parseSentArchiveRecord(
        JSON.parse(fs.readFileSync(path.join(archiveDir, "201.json"), "utf8")),
      );
      expect(rtlRecord).toMatchObject({
        message_id: 201,
        text: rtlSample,
        update_id: 71,
        mode: "rich",
        is_rtl: true,
      });

      // 3. Fallback to plain -> mode: "plain", no is_rtl
      const plainRec = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        {
          onRich: async () => {
            throw createGrammyError(400, "Bad Request: rich failed");
          },
          onMessage: async () => ({ message_id: 301 }),
        },
      );
      const plainRes = await deliverOutboundMessage({
        chatId,
        text: rtlSample,
        config: makeConfig(),
        transport: plainRec.transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 72 },
      });
      expect(plainRes).toEqual({ ok: true, mode: "plain", message_ids: [301] });
      const plainRaw: unknown = JSON.parse(
        fs.readFileSync(path.join(archiveDir, "301.json"), "utf8"),
      );
      expect(parseSentArchiveRecord(plainRaw)).toMatchObject({
        message_id: 301,
        text: rtlSample,
        update_id: 72,
        mode: "plain",
      });
      expect(
        typeof plainRaw === "object" && plainRaw !== null && "is_rtl" in plainRaw,
      ).toBe(false);

      // 4. Oversize document -> mode: "document", no is_rtl
      const docRec = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        { onDocument: async () => ({ message_id: 401 }) },
      );
      const docText = "D".repeat(32_769);
      const docRes = await deliverOutboundMessage({
        chatId,
        text: docText,
        config: makeConfig(),
        transport: docRec.transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 73 },
      });
      expect(docRes).toEqual({ ok: true, mode: "document", message_ids: [401] });
      const docRaw: unknown = JSON.parse(
        fs.readFileSync(path.join(archiveDir, "401.json"), "utf8"),
      );
      expect(parseSentArchiveRecord(docRaw)).toMatchObject({
        message_id: 401,
        update_id: 73,
        mode: "document",
      });
      expect(
        typeof docRaw === "object" && docRaw !== null && "is_rtl" in docRaw,
      ).toBe(false);

      // 5. Chunked plain -> mode: "chunked" on primary, alias omits mode/is_rtl
      const chunkRec = createRecordingTransport(
        clock.now() + DEFAULT_DELIVERY_DEADLINE_MS,
        clock.now,
        {
          onMessage: async (idx) => ({ message_id: 500 + idx }),
        },
      );
      const chunkText = `${"A".repeat(200)}\n\n${"B".repeat(200)}`;
      const chunkRes = await deliverOutboundMessage({
        chatId,
        text: chunkText,
        config: makeConfig({ richMessagesEnabled: false, maxChunkLength: 256 }),
        transport: chunkRec.transport,
        sleep: clock.sleep,
        now: clock.now,
        archive: { archiveDir, maxEntries: 50, updateId: 74 },
      });
      expect(chunkRes).toEqual({ ok: true, mode: "chunked", message_ids: [501, 502] });
      const primaryChunkRaw: unknown = JSON.parse(
        fs.readFileSync(path.join(archiveDir, "501.json"), "utf8"),
      );
      const aliasChunkRaw: unknown = JSON.parse(
        fs.readFileSync(path.join(archiveDir, "502.json"), "utf8"),
      );
      expect(parseSentArchiveRecord(primaryChunkRaw)).toMatchObject({
        message_id: 501,
        text: chunkText,
        update_id: 74,
        mode: "chunked",
      });
      expect(
        typeof primaryChunkRaw === "object" &&
          primaryChunkRaw !== null &&
          "is_rtl" in primaryChunkRaw,
      ).toBe(false);
      expect(parseSentArchiveRecord(aliasChunkRaw)).toMatchObject({
        message_id: 502,
        alias_of: 501,
      });
    });
  });
});
