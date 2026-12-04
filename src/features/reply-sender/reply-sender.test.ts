import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GrammyError, HttpError } from "grammy";
import { resolveStatePaths, writeFileAtomic } from "../../core";
import type { StatePaths } from "../../core";
import {
  hasInboxRecord,
  readSentArchiveText,
  resolveClaimFilePath,
  writeInboxRecord,
} from "../../state";
import type { InboxRecord } from "../../state";
import {
  normalizeReactionEmoji,
  parseReplyArgs,
  runReply,
  sendChunkWithRetry,
  sendReaction,
  splitTelegramText,
  TELEGRAM_REACTION_EMOJIS,
} from "./index";
import type { DeliveryTransport } from "./index";

function createGrammyError(
  errorCode: number,
  description: string,
  retryAfter?: number,
): GrammyError {
  return new GrammyError(
    `Call to 'sendMessage' failed! (${errorCode}: ${description})`,
    {
      ok: false,
      error_code: errorCode,
      description,
      ...(retryAfter === undefined ? {} : { parameters: { retry_after: retryAfter } }),
    },
    "sendMessage",
    {},
  );
}

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        return true;
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

describe("parseReplyArgs", () => {
  it("accepts --update-id <id> and --update-id=<id> with positive integers", () => {
    expect(parseReplyArgs(["--update-id", "123"])).toEqual({ updateId: 123 });
    expect(parseReplyArgs(["--update-id=456789"])).toEqual({ updateId: 456789 });
    expect(parseReplyArgs(["--update-id", "123", "--react", "👍"])).toEqual({
      updateId: 123,
      react: "👍",
    });
    expect(parseReplyArgs(["--react=❤️", "--update-id=456"])).toEqual({
      updateId: 456,
      react: "❤️",
    });
    expect(parseReplyArgs(["--update-id", "789", "--react-only", "👀"])).toEqual({
      updateId: 789,
      reactOnly: "👀",
    });
    expect(parseReplyArgs(["--react-only=🔥", "--update-id", "789"])).toEqual({
      updateId: 789,
      reactOnly: "🔥",
    });
  });

  it("rejects missing, invalid, negative, float, zero, conflicting, empty emoji, and extra arguments", () => {
    expect(parseReplyArgs([])).toBeNull();
    expect(parseReplyArgs(["--update-id"])).toBeNull();
    expect(parseReplyArgs(["--update-id="])).toBeNull();
    expect(parseReplyArgs(["--update-id", "0"])).toBeNull();
    expect(parseReplyArgs(["--update-id", "-5"])).toBeNull();
    expect(parseReplyArgs(["--update-id=-5"])).toBeNull();
    expect(parseReplyArgs(["--update-id", "12.5"])).toBeNull();
    expect(parseReplyArgs(["--update-id", "abc"])).toBeNull();
    expect(parseReplyArgs(["--update-id", "123", "--chat-id", "999"])).toBeNull();
    expect(parseReplyArgs(["--update-id", "123", "--text", "hi"])).toBeNull();
    expect(parseReplyArgs(["123"])).toBeNull();
    expect(parseReplyArgs(["--update-id", "123", "--react"])).toBeNull();
    expect(parseReplyArgs(["--update-id", "123", "--react="])).toBeNull();
    expect(parseReplyArgs(["--update-id", "123", "--react", "   "])).toBeNull();
    expect(parseReplyArgs(["--update-id", "123", "--react-only="])).toBeNull();
    expect(parseReplyArgs(["--update-id", "123", "--react-only", "  "])).toBeNull();
    expect(
      parseReplyArgs(["--update-id", "123", "--react", "👍", "--react-only", "🔥"]),
    ).toBeNull();
    expect(
      parseReplyArgs(["--update-id", "123", "--react", "👍", "--react", "🔥"]),
    ).toBeNull();
  });
});

describe("normalizeReactionEmoji", () => {
  it("normalizes variation-selector emojis to official Telegram ReactionTypeEmoji values and preserves ZWJ", () => {
    expect(TELEGRAM_REACTION_EMOJIS).toHaveLength(73);
    for (const emoji of TELEGRAM_REACTION_EMOJIS) {
      expect(normalizeReactionEmoji(emoji)).toBe(emoji);
    }
    expect(normalizeReactionEmoji("❤️")).toBe("❤");
    expect(normalizeReactionEmoji("❤")).toBe("❤");
    expect(normalizeReactionEmoji("⚡️")).toBe("⚡");
    expect(normalizeReactionEmoji("❤️‍🔥")).toBe("❤‍🔥");
    expect(normalizeReactionEmoji("🤷‍♂️")).toBe("🤷‍♂");
    expect(normalizeReactionEmoji("🤷‍♀️")).toBe("🤷‍♀");
    expect(normalizeReactionEmoji("🕊️")).toBe("🕊");
    expect(normalizeReactionEmoji("✍️")).toBe("✍");
    expect(normalizeReactionEmoji("☃️")).toBe("☃");
    expect(normalizeReactionEmoji("👨‍💻")).toBe("👨‍💻");
    expect(normalizeReactionEmoji("  👍  ")).toBe("👍");
  });

  it("returns null for unsupported or empty reaction strings", () => {
    expect(normalizeReactionEmoji("")).toBeNull();
    expect(normalizeReactionEmoji("   ")).toBeNull();
    expect(normalizeReactionEmoji("\uFE0F")).toBeNull();
    expect(normalizeReactionEmoji("🚀")).toBeNull();
    expect(normalizeReactionEmoji("✅")).toBeNull();
    expect(normalizeReactionEmoji("hello")).toBeNull();
    expect(normalizeReactionEmoji("👍🔥")).toBeNull();
  });
});

describe("sendReaction", () => {
  it("retries 429 and HttpError up to 2 retries and fails fast on 4xx", async () => {
    const delays: number[] = [];
    const payloads: unknown[] = [];
    let calls = 0;
    const ok = await sendReaction(
      async (chatId, messageId, reaction) => {
        calls += 1;
        payloads.push({ chatId, messageId, reaction });
        if (calls === 1) throw createGrammyError(429, "Too Many Requests", 2);
        if (calls === 2) throw new HttpError("Net blip", new Error("ECONNRESET"));
        return true;
      },
      100,
      55,
      "❤",
      async (ms) => {
        delays.push(ms);
      },
    );
    expect(ok).toBe(true);
    expect(calls).toBe(3);
    expect(delays).toEqual([2000, 1500]);
    expect(payloads[2]).toEqual({
      chatId: 100,
      messageId: 55,
      reaction: [{ type: "emoji", emoji: "❤" }],
    });

    const badDelays: number[] = [];
    let badCalls = 0;
    await expect(
      sendReaction(
        async () => {
          badCalls += 1;
          throw createGrammyError(400, "REACTION_INVALID");
        },
        100,
        55,
        "👍",
        async (ms) => {
          badDelays.push(ms);
        },
      ),
    ).rejects.toThrow("REACTION_INVALID");
    expect(badCalls).toBe(1);
    expect(badDelays).toEqual([]);
  });
});

describe("splitTelegramText", () => {
  it("handles empty, short, and exact-boundary text without empty chunks", () => {
    expect(splitTelegramText("")).toEqual([]);
    expect(splitTelegramText("   \n\n\t  ")).toEqual([]);
    expect(splitTelegramText("Hello world", 20)).toEqual(["Hello world"]);

    const exact = "a".repeat(20);
    expect(splitTelegramText(exact, 20)).toEqual([exact]);
  });

  it("prefers paragraph, newline, and space boundaries before hard splitting", () => {
    expect(splitTelegramText("Para one\n\nPara two\nLine three", 14)).toEqual([
      "Para one",
      "Para two",
      "Line three",
    ]);

    expect(splitTelegramText("Line one\nLine two words", 12)).toEqual([
      "Line one",
      "Line two",
      "words",
    ]);

    expect(splitTelegramText("alpha beta gamma delta", 11)).toEqual([
      "alpha beta",
      "gamma delta",
    ]);

    expect(splitTelegramText("abcdefghijklmnop", 6)).toEqual([
      "abcdef",
      "ghijkl",
      "mnop",
    ]);
  });

  it("never splits UTF-16 surrogate pairs in half", () => {
    const emojis = "a😀😀😀😀";
    const chunks = splitTelegramText(emojis, 4);
    expect(chunks).toEqual(["a😀", "😀😀", "😀"]);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(4);
      expect(hasLoneSurrogate(chunk)).toBe(false);
    }
  });
});

describe("sendChunkWithRetry", () => {
  it("honors retry_after on 429 errors and caps extreme values", async () => {
    const delays: number[] = [];
    let calls = 0;
    const sendMessage = async () => {
      calls += 1;
      if (calls === 1) throw createGrammyError(429, "Too Many Requests", 3);
      if (calls === 2) throw createGrammyError(429, "Too Many Requests", 120);
      if (calls === 3) throw createGrammyError(429, "Too Many Requests");
      return { message_id: 77 };
    };

    const result = await sendChunkWithRetry(sendMessage, 100, "hello", async (ms) => {
      delays.push(ms);
    });
    expect(result).toEqual({ message_id: 77 });
    expect(calls).toBe(4);
    expect(delays).toEqual([3000, 60000, 1000]);
  });

  it("retries HttpError with exponential backoff and recovers", async () => {
    const delays: number[] = [];
    let calls = 0;
    const sendMessage = async () => {
      calls += 1;
      if (calls <= 2) {
        throw new HttpError("Network error", new Error("ECONNRESET"));
      }
      return { message_id: 88 };
    };

    const result = await sendChunkWithRetry(sendMessage, 100, "hello", async (ms) => {
      delays.push(ms);
    });
    expect(result).toEqual({ message_id: 88 });
    expect(calls).toBe(3);
    expect(delays).toEqual([500, 1500]);
  });

  it("exhausts retries on 5xx GrammyError after 3 retries", async () => {
    const delays: number[] = [];
    let calls = 0;
    const sendMessage = async () => {
      calls += 1;
      throw createGrammyError(502, "Bad Gateway");
    };

    await expect(
      sendChunkWithRetry(sendMessage, 100, "hello", async (ms) => {
        delays.push(ms);
      }),
    ).rejects.toThrow("Bad Gateway");
    expect(calls).toBe(4);
    expect(delays).toEqual([500, 1500, 3000]);
  });

  it("fails immediately without retrying on 400 and 403 GrammyError", async () => {
    for (const code of [400, 403]) {
      const delays: number[] = [];
      let calls = 0;
      const sendMessage = async () => {
        calls += 1;
        throw createGrammyError(code, "Client Error");
      };

      await expect(
        sendChunkWithRetry(sendMessage, 100, "hello", async (ms) => {
          delays.push(ms);
        }),
      ).rejects.toThrow("Client Error");
      expect(calls).toBe(1);
      expect(delays).toEqual([]);
    }
  });
});

describe("runReply end-to-end", () => {
  const token = "123456789:AAH_SecretToken-XYZ";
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

  function seedInboxAndClaim(
    updateId: number,
    chatId: number = allowedChatId,
    messageId?: number,
  ): void {
    const record: InboxRecord = {
      id: updateId,
      telegram_update_id: updateId,
      chat_id: chatId,
      user_id: allowedChatId,
      username: "tester",
      text: "Incoming question",
      ts: "2026-01-01T00:00:00.000Z",
      ...(messageId !== undefined ? { message_id: messageId } : {}),
    };
    writeInboxRecord(paths.inboxDir, record);
    writeFileAtomic(resolveClaimFilePath(paths.claimsDir, updateId), '{"claimed":true}\n');
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-reply-test-"));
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

  it("sends multi-chunk replies sequentially and deletes inbox and claim only after all succeed", async () => {
    seedEnv();
    seedInboxAndClaim(501);
    writeFileAtomic(paths.configOverridesFile, JSON.stringify({ maxChunkLength: 256 }));

    const sentChunks: Array<{ chatId: number; text: string }> = [];
    let nextMessageId = 1000;
    const text = `${"A".repeat(200)}\n\n${"B".repeat(200)}\n\n${"C".repeat(120)}`;

    const result = await runReply({
      bridgeRoot: tempDir,
      updateId: 501,
      text,
      sendMessage: async (chatId, chunk) => {
        sentChunks.push({ chatId, text: chunk });
        nextMessageId += 1;
        return { message_id: nextMessageId };
      },
      sleep: async () => {},
    });

    expect(result).toEqual({ ok: true, mode: "chunked", message_ids: [1001, 1002, 1003] });
    expect(sentChunks).toHaveLength(3);
    expect(sentChunks.every((item) => item.chatId === allowedChatId)).toBe(true);
    expect(hasInboxRecord(paths.inboxDir, 501)).toBe(false);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 501))).toBe(false);
  });

  it("leaves both inbox and claim files untouched on partial failure and redacts secrets", async () => {
    seedEnv();
    seedInboxAndClaim(502);
    writeFileAtomic(paths.configOverridesFile, JSON.stringify({ maxChunkLength: 256 }));

    let calls = 0;
    const text = `${"First ".repeat(40)}\n\n${"Second ".repeat(40)}`;

    const result = await runReply({
      bridgeRoot: tempDir,
      updateId: 502,
      text,
      sendMessage: async () => {
        calls += 1;
        if (calls === 1) {
          return { message_id: 2001 };
        }
        throw createGrammyError(
          400,
          `Failed POST https://api.telegram.org/bot${token}/sendMessage with ${token}`,
        );
      },
      sleep: async () => {},
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).not.toContain(token);
      expect(result.error).not.toContain("api.telegram.org/bot");
    }
    expect(calls).toBe(2);
    expect(hasInboxRecord(paths.inboxDir, 502)).toBe(true);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 502))).toBe(true);
    const stderrOutput = stderrChunks.join("");
    expect(stderrOutput).not.toContain(token);
    expect(stderrOutput).not.toContain("api.telegram.org/bot");
  });

  it("fails cleanly without touching files on missing inbox, empty text, chat_id mismatch, or missing bridge.env", async () => {
    const claim503 = resolveClaimFilePath(paths.claimsDir, 503);
    let sendCalls = 0;
    const mockSend = async () => {
      sendCalls += 1;
      return { message_id: 1 };
    };

    // Missing bridge.env
    seedInboxAndClaim(503);
    const noEnv = await runReply({
      bridgeRoot: tempDir,
      updateId: 503,
      text: "Hello",
      sendMessage: mockSend,
    });
    expect(noEnv.ok).toBe(false);
    expect(hasInboxRecord(paths.inboxDir, 503)).toBe(true);
    expect(fs.existsSync(claim503)).toBe(true);

    // Empty / whitespace text
    seedEnv();
    const emptyText = await runReply({
      bridgeRoot: tempDir,
      updateId: 503,
      text: "   \n\t  ",
      sendMessage: mockSend,
    });
    expect(emptyText.ok).toBe(false);
    expect(hasInboxRecord(paths.inboxDir, 503)).toBe(true);
    expect(fs.existsSync(claim503)).toBe(true);

    // Missing inbox file
    const missingInbox = await runReply({
      bridgeRoot: tempDir,
      updateId: 999,
      text: "Hello",
      sendMessage: mockSend,
    });
    expect(missingInbox.ok).toBe(false);

    // chat_id mismatch with ALLOWED_CHAT_ID
    seedInboxAndClaim(504, 888999);
    const mismatch = await runReply({
      bridgeRoot: tempDir,
      updateId: 504,
      text: "Hello",
      sendMessage: mockSend,
    });
    expect(mismatch.ok).toBe(false);
    expect(hasInboxRecord(paths.inboxDir, 504)).toBe(true);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 504))).toBe(true);

    expect(sendCalls).toBe(0);
    expect(stderrChunks.join("")).not.toContain(token);
  });

  it("handles --react-only by calling setMessageReaction and leaving inbox and claim untouched", async () => {
    seedEnv();
    seedInboxAndClaim(601, allowedChatId, 9001);
    const reactionCalls: unknown[] = [];

    const okResult = await runReply({
      bridgeRoot: tempDir,
      updateId: 601,
      reactOnly: "❤️",
      setMessageReaction: async (chatId, messageId, reaction) => {
        reactionCalls.push({ chatId, messageId, reaction });
        return true;
      },
      sleep: async () => {},
    });

    expect(okResult).toEqual({ ok: true, reacted: true, emoji: "❤" });
    expect(reactionCalls).toEqual([
      {
        chatId: allowedChatId,
        messageId: 9001,
        reaction: [{ type: "emoji", emoji: "❤" }],
      },
    ]);
    expect(hasInboxRecord(paths.inboxDir, 601)).toBe(true);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 601))).toBe(true);

    // Invalid emoji fails cleanly without touching files
    const badEmoji = await runReply({
      bridgeRoot: tempDir,
      updateId: 601,
      reactOnly: "🚀",
      setMessageReaction: async () => true,
    });
    expect(badEmoji.ok).toBe(false);
    expect(hasInboxRecord(paths.inboxDir, 601)).toBe(true);

    // Missing message_id in legacy record fails cleanly
    seedInboxAndClaim(602, allowedChatId);
    const missingMsgId = await runReply({
      bridgeRoot: tempDir,
      updateId: 602,
      reactOnly: "👍",
      setMessageReaction: async () => true,
    });
    expect(missingMsgId.ok).toBe(false);
    expect(hasInboxRecord(paths.inboxDir, 602)).toBe(true);

    // API error redacts secrets and leaves files untouched
    const apiErr = await runReply({
      bridgeRoot: tempDir,
      updateId: 601,
      reactOnly: "👍",
      setMessageReaction: async () => {
        throw createGrammyError(
          400,
          `Error for https://api.telegram.org/bot${token}/setMessageReaction`,
        );
      },
      sleep: async () => {},
    });
    expect(apiErr.ok).toBe(false);
    expect(stderrChunks.join("")).not.toContain(token);
    expect(stderrChunks.join("")).not.toContain("api.telegram.org/bot");
    expect(hasInboxRecord(paths.inboxDir, 601)).toBe(true);
  });

  it("handles --react alongside reply and STILL delivers reply + cleans up when reaction fails or emoji is invalid", async () => {
    seedEnv();
    seedInboxAndClaim(701, allowedChatId, 9101);
    const reactionsSent: unknown[] = [];

    const bothOk = await runReply({
      bridgeRoot: tempDir,
      updateId: 701,
      text: "Here is your answer",
      react: "⚡️",
      sendMessage: async () => ({ message_id: 3001 }),
      setMessageReaction: async (chatId, messageId, reaction) => {
        reactionsSent.push({ chatId, messageId, reaction });
        return true;
      },
      sleep: async () => {},
    });
    expect(bothOk).toEqual({ ok: true, mode: "plain", message_ids: [3001], reacted: true });
    expect(reactionsSent).toEqual([
      {
        chatId: allowedChatId,
        messageId: 9101,
        reaction: [{ type: "emoji", emoji: "⚡" }],
      },
    ]);
    expect(hasInboxRecord(paths.inboxDir, 701)).toBe(false);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 701))).toBe(false);

    // Invalid emoji still delivers text and cleans up inbox + claim
    seedInboxAndClaim(702, allowedChatId, 9102);
    const badEmoji = await runReply({
      bridgeRoot: tempDir,
      updateId: 702,
      text: "Delivered despite invalid emoji",
      react: "🚀",
      sendMessage: async () => ({ message_id: 3002 }),
      setMessageReaction: async () => true,
      sleep: async () => {},
    });
    expect(badEmoji).toEqual({ ok: true, mode: "plain", message_ids: [3002], reacted: false });
    expect(hasInboxRecord(paths.inboxDir, 702)).toBe(false);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 702))).toBe(false);

    // Reaction API failure still delivers text, cleans up, and redacts token
    seedInboxAndClaim(703, allowedChatId, 9103);
    const reactFail = await runReply({
      bridgeRoot: tempDir,
      updateId: 703,
      text: "Delivered despite API error",
      react: "👍",
      sendMessage: async () => ({ message_id: 3003 }),
      setMessageReaction: async () => {
        throw createGrammyError(
          400,
          `Failed https://api.telegram.org/bot${token}/setMessageReaction`,
        );
      },
      sleep: async () => {},
    });
    expect(reactFail).toEqual({ ok: true, mode: "plain", message_ids: [3003], reacted: false });
    expect(hasInboxRecord(paths.inboxDir, 703)).toBe(false);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 703))).toBe(false);
    expect(stderrChunks.join("")).not.toContain(token);
    expect(stderrChunks.join("")).not.toContain("api.telegram.org/bot");

    // Reject specifying both react and reactOnly programmatically
    seedInboxAndClaim(704, allowedChatId, 9104);
    const conflict = await runReply({
      bridgeRoot: tempDir,
      updateId: 704,
      text: "conflict",
      react: "👍",
      reactOnly: "🔥",
      sendMessage: async () => ({ message_id: 3004 }),
      setMessageReaction: async () => true,
    });
    expect(conflict.ok).toBe(false);
    expect(hasInboxRecord(paths.inboxDir, 704)).toBe(true);
  });

  it("delivers rich replies via transport, persists sent-archive, outputs mode in JSON, and cleans up", async () => {
    seedEnv();
    seedInboxAndClaim(801, allowedChatId, 9201);
    const methods: string[] = [];
    const transport: DeliveryTransport = {
      async sendRichMessage() {
        methods.push("sendRichMessage");
        return { message_id: 4001 };
      },
      async sendMessage() {
        methods.push("sendMessage");
        return { message_id: 4002 };
      },
      async sendDocument() {
        methods.push("sendDocument");
        return { message_id: 4003 };
      },
    };

    const replyText = "# Heading\n\nRich response body.".repeat(15);
    const result = await runReply({
      bridgeRoot: tempDir,
      updateId: 801,
      text: replyText,
      transport,
      sleep: async () => {},
    });

    expect(result).toEqual({ ok: true, mode: "rich", message_ids: [4001] });
    expect(JSON.stringify(result)).toBe('{"ok":true,"mode":"rich","message_ids":[4001]}');
    expect(methods).toEqual(["sendRichMessage"]);
    expect(readSentArchiveText(paths.sentArchiveDir, 4001)).toBe(replyText);
    expect(hasInboxRecord(paths.inboxDir, 801)).toBe(false);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 801))).toBe(false);
  });

  it("never downgrades on 429 exhaustion and leaves inbox and claim untouched", async () => {
    seedEnv();
    seedInboxAndClaim(802, allowedChatId, 9202);
    let clockMs = 1_000_000;
    const sleeps: number[] = [];
    const calls: string[] = [];
    const transport: DeliveryTransport = {
      async sendRichMessage() {
        calls.push("sendRichMessage");
        throw createGrammyError(429, "Too Many Requests", 1);
      },
      async sendMessage() {
        calls.push("sendMessage");
        return { message_id: 4100 };
      },
      async sendDocument() {
        calls.push("sendDocument");
        return { message_id: 4101 };
      },
    };

    const result = await runReply({
      bridgeRoot: tempDir,
      updateId: 802,
      text: "Rate limited reply",
      transport,
      now: () => clockMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
    });

    expect(result.ok).toBe(false);
    expect(calls).toEqual([
      "sendRichMessage",
      "sendRichMessage",
      "sendRichMessage",
      "sendRichMessage",
    ]);
    expect(sleeps).toEqual([1000, 1000, 1000]);
    expect(hasInboxRecord(paths.inboxDir, 802)).toBe(true);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 802))).toBe(true);
  });

  it("returns sent_message_ids and keeps inbox and claim untouched on partial chunked 500 failure", async () => {
    seedEnv();
    seedInboxAndClaim(803, allowedChatId, 9203);
    writeFileAtomic(
      paths.configOverridesFile,
      JSON.stringify({ richMessagesEnabled: false, maxChunkLength: 256 }),
    );
    let clockMs = 1_000_000;
    const sleeps: number[] = [];
    let msgCalls = 0;
    const transport: DeliveryTransport = {
      async sendRichMessage() {
        throw new Error("should not call sendRichMessage");
      },
      async sendMessage() {
        msgCalls += 1;
        if (msgCalls === 1) {
          return { message_id: 4201 };
        }
        throw createGrammyError(500, "Internal Server Error");
      },
      async sendDocument() {
        throw new Error("should not call sendDocument");
      },
    };

    const text = `${"A".repeat(200)}\n\n${"B".repeat(200)}`;
    const result = await runReply({
      bridgeRoot: tempDir,
      updateId: 803,
      text,
      transport,
      now: () => clockMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.sent_message_ids).toEqual([4201]);
    }
    expect(sleeps).toEqual([500, 1500, 3000]);
    expect(hasInboxRecord(paths.inboxDir, 803)).toBe(true);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 803))).toBe(true);
  });

  it("still delivers, deletes inbox and claim, and logs redacted stderr when sentArchiveDir is a regular file", async () => {
    seedEnv();
    seedInboxAndClaim(804, allowedChatId, 9204);
    // OS-independent archive failure: create a regular FILE at paths.sentArchiveDir
    writeFileAtomic(paths.sentArchiveDir, "blocking-regular-file\n");

    const transport: DeliveryTransport = {
      async sendRichMessage() {
        return { message_id: 4301 };
      },
      async sendMessage() {
        return { message_id: 4302 };
      },
      async sendDocument() {
        return { message_id: 4303 };
      },
    };

    const result = await runReply({
      bridgeRoot: tempDir,
      updateId: 804,
      text: "Delivered despite broken archive path",
      transport,
      sleep: async () => {},
    });

    expect(result).toEqual({ ok: true, mode: "rich", message_ids: [4301] });
    expect(hasInboxRecord(paths.inboxDir, 804)).toBe(false);
    expect(fs.existsSync(resolveClaimFilePath(paths.claimsDir, 804))).toBe(false);
    const stderrText = stderrChunks.join("");
    expect(stderrText).toContain("Failed persisting sent-archive entry");
    expect(stderrText).not.toContain(token);
    expect(stderrText).not.toContain("api.telegram.org/bot");
  });
});
