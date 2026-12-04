import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Api, BotError, GrammyError, HttpError } from "grammy";
import type { Transformer } from "grammy";
import type { Update } from "grammy/types";
import { resolveRuntimeConfig, saveConfigOverride } from "../config";
import {
  createAlbumBatchStager,
  resolveStatePaths,
  writeFileAtomic,
} from "../core";
import type { BridgeStatePaths } from "../core";
import {
  createAlbumPhotoUpdates,
  createPhotoUpdate,
  createTestBotInfo,
  createTextUpdate,
} from "../features/test-fixtures";
import type { SentChatAction, SentMessage } from "../features/test-fixtures";
import { translateMessage } from "../i18n";
import {
  readCachedBotInfo,
  readDaemonHeartbeat,
  readDaemonPid,
  readInboxRecord,
  readLastUpdateAt,
  readMessageMediaByMessageId,
  readOffset,
  readQueueSnapshot,
  resolveInboxFilePath,
  writeDaemonPid,
  writeInboxRecord,
  writeLastUpdateAt,
  writeOffset,
} from "../state";
import {
  collectTrailingAlbumUpdates,
  createBridgeBot,
  createTelegramFetcher,
  createTypingLoop,
  processUpdateBatch,
  runDaemon,
  runOneshot,
  shouldWaitForMediaGroup,
  sleepAbortable,
} from "./index";
import type { FetchUpdatesParams } from "./index";

const TEST_TOKEN = "123456:RUNTIME_SECRET_TOKEN_XYZ";
const TEST_USER_ID = 7001;
const TEST_CHAT_ID = 7001;

function writeTestEnv(bridgeEnvPath: string): void {
  writeFileAtomic(
    bridgeEnvPath,
    [
      `TELEGRAM_BOT_TOKEN=${TEST_TOKEN}`,
      `ALLOWED_TELEGRAM_USER_ID=${TEST_USER_ID}`,
      `ALLOWED_CHAT_ID=${TEST_CHAT_ID}`,
    ].join("\n") + "\n",
  );
}

function createGrammyApiError(
  errorCode: number,
  description: string,
  retryAfter?: number,
): GrammyError {
  return new GrammyError(
    `Call to 'getUpdates' failed! (${errorCode}: ${description})`,
    {
      ok: false,
      error_code: errorCode,
      description,
      ...(retryAfter !== undefined ? { parameters: { retry_after: retryAfter } } : {}),
    },
    "getUpdates",
    {},
  );
}

function createOfflineBotTransformer(options?: {
  readonly onGetMe?: () => void;
  readonly onMethod?: (method: string) => void;
  readonly sent?: SentMessage[];
  readonly chatActions?: SentChatAction[];
}): Transformer {
  const botInfo = createTestBotInfo("muse_bridge_bot");
  return async (_prev, method, payload) => {
    options?.onMethod?.(method);
    if (method === "getMe") {
      options?.onGetMe?.();
      return { ok: true, result: botInfo } as never;
    }
    if (method === "sendMessage") {
      const body = payload as { chat_id: number | string; text: string };
      options?.sent?.push({ chat_id: body.chat_id, text: body.text });
      return {
        ok: true,
        result: {
          message_id: (options?.sent?.length ?? 1),
          date: 1_750_000_000,
          chat: { id: Number(body.chat_id), type: "private", first_name: "Owner" },
          text: body.text,
        },
      } as never;
    }
    if (method === "sendRichMessage") {
      const body = payload as {
        chat_id: number | string;
        rich_message: { markdown?: string; html?: string };
      };
      const text = body.rich_message.markdown ?? body.rich_message.html ?? "";
      options?.sent?.push({ chat_id: body.chat_id, text });
      return {
        ok: true,
        result: {
          message_id: (options?.sent?.length ?? 1),
          date: 1_750_000_000,
          chat: { id: Number(body.chat_id), type: "private", first_name: "Owner" },
          text,
        },
      } as never;
    }
    if (method === "sendChatAction") {
      const body = payload as { chat_id: number | string; action: string };
      options?.chatActions?.push({ chat_id: body.chat_id, action: body.action });
      return { ok: true, result: true } as never;
    }
    if (method === "getFile") {
      const fileId =
        typeof payload === "object" &&
        payload !== null &&
        "file_id" in payload &&
        typeof payload.file_id === "string"
          ? payload.file_id
          : "file";
      return {
        ok: true,
        result: {
          file_id: fileId,
          file_unique_id: `u-${fileId}`,
          file_size: 16,
          file_path: `photos/${fileId}.jpg`,
        },
      } as never;
    }
    throw new Error(`Unexpected Telegram API call: ${method}`);
  };
}

describe("runtime core", () => {
  let tempDir: string;
  let paths: BridgeStatePaths;
  let stderrChunks: string[];
  let stdoutChunks: string[];
  let stderrSpy: ReturnType<typeof spyOn>;
  let stdoutSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-runtime-test-"));
    paths = resolveStatePaths(tempDir);
    stderrChunks = [];
    stdoutChunks = [];
    stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrChunks.push(String(chunk));
      return true;
    });
    stdoutSpy = spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdoutChunks.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    stderrSpy.mockRestore();
    stdoutSpy.mockRestore();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe("processUpdateBatch", () => {
    it("sorts ascending, skips < initialOffset, advances offset per update, and writes last_update_at", async () => {
      const handledOrder: number[] = [];
      const offsetsBeforeEach: number[] = [];
      const updates: Update[] = [
        createTextUpdate("third", { updateId: 103 }),
        createTextUpdate("stale", { updateId: 99 }),
        createTextUpdate("first", { updateId: 101 }),
        createTextUpdate("second", { updateId: 102 }),
      ];

      const result = await processUpdateBatch({
        updates,
        initialOffset: 100,
        paths,
        nowSeconds: () => 1_760_000_000,
        handleUpdate: async (update) => {
          offsetsBeforeEach.push(readOffset(paths.offsetFile));
          handledOrder.push(update.update_id);
        },
      });

      expect(handledOrder).toEqual([101, 102, 103]);
      expect(offsetsBeforeEach).toEqual([0, 102, 103]);
      expect(readOffset(paths.offsetFile)).toBe(104);
      expect(readLastUpdateAt(paths.lastUpdateFile)).toBe(1_760_000_000);
      expect(result).toEqual({
        processedCount: 3,
        nextOffset: 104,
        seenAny: true,
        stoppedOnError: false,
      });
    });

    it("stops immediately and preserves offset.txt when a handler throws mid-batch", async () => {
      const handled: number[] = [];
      const updates: Update[] = [
        createTextUpdate("ok", { updateId: 201 }),
        createTextUpdate("boom", { updateId: 202 }),
        createTextUpdate("never-reached", { updateId: 203 }),
      ];

      const result = await processUpdateBatch({
        updates,
        initialOffset: 200,
        paths,
        botToken: TEST_TOKEN,
        nowSeconds: () => 1_760_000_123,
        handleUpdate: async (update) => {
          handled.push(update.update_id);
          if (update.update_id === 202) {
            throw new Error(`Disk full for https://api.telegram.org/bot${TEST_TOKEN}/x`);
          }
        },
      });

      expect(handled).toEqual([201, 202]);
      expect(readOffset(paths.offsetFile)).toBe(202);
      expect(readLastUpdateAt(paths.lastUpdateFile)).toBe(1_760_000_123);
      expect(result).toEqual({
        processedCount: 1,
        nextOffset: 202,
        seenAny: true,
        stoppedOnError: true,
      });
      const stderrText = stderrChunks.join("");
      expect(stderrText).toContain("Failed handling update 202");
      expect(stderrText).not.toContain(TEST_TOKEN);
      expect(stderrText).not.toContain("api.telegram.org/bot");
    });

    it("does not touch offset.txt or last_update_at.txt when batch has no unseen updates", async () => {
      const result = await processUpdateBatch({
        updates: [createTextUpdate("old", { updateId: 50 })],
        initialOffset: 51,
        paths,
        handleUpdate: async () => {
          throw new Error("should not be called");
        },
      });

      expect(result).toEqual({
        processedCount: 0,
        nextOffset: 51,
        seenAny: false,
        stoppedOnError: false,
      });
      expect(fs.existsSync(paths.offsetFile)).toBe(false);
      expect(fs.existsSync(paths.lastUpdateFile)).toBe(false);
    });
  });

  describe("createBridgeBot", () => {
    it("calls getMe once on cache miss, populates state/bot_info.json, and reuses cache without getMe or deleteWebhook", async () => {
      let getMeCalls = 0;
      const calledMethods: string[] = [];
      const transformer = createOfflineBotTransformer({
        onGetMe: () => {
          getMeCalls += 1;
        },
        onMethod: (method) => {
          calledMethods.push(method);
        },
      });
      const env = {
        botToken: TEST_TOKEN,
        allowedUserId: TEST_USER_ID,
        allowedChatId: TEST_CHAT_ID,
      };

      const firstBot = await createBridgeBot({
        env,
        paths,
        mode: "fallback",
        apiTransformers: [transformer],
      });
      expect(getMeCalls).toBe(1);
      expect(firstBot.botInfo.id).toBe(123456);
      expect(fs.existsSync(paths.botInfoCacheFile)).toBe(true);
      expect(readCachedBotInfo(paths.botInfoCacheFile, 123456)?.username).toBe(
        "muse_bridge_bot",
      );

      const secondBot = await createBridgeBot({
        env,
        paths,
        mode: "daemon",
        apiTransformers: [transformer],
      });
      expect(getMeCalls).toBe(1);
      expect(secondBot.botInfo.username).toBe("muse_bridge_bot");
      expect(calledMethods).not.toContain("deleteWebhook");
    });
  });

  describe("createTelegramFetcher and sleepAbortable", () => {
    it("passes offset, timeout, allowed_updates, and signal cleanly without leaking token", async () => {
      const api = new Api(TEST_TOKEN);
      const calls: Array<{ method: string; payload: unknown; hasSignal: boolean }> = [];
      api.config.use(async (_prev, method, payload, signal) => {
        calls.push({ method, payload, hasSignal: signal !== undefined });
        return { ok: true, result: [] } as never;
      });
      const fetcher = createTelegramFetcher(api);
      const controller = new AbortController();

      await fetcher({ offset: 42, timeoutSeconds: 25, signal: controller.signal });
      await fetcher({ offset: undefined, timeoutSeconds: 0 });

      expect(calls).toEqual([
        {
          method: "getUpdates",
          payload: {
            offset: 42,
            timeout: 25,
            allowed_updates: ["message", "callback_query"],
          },
          hasSignal: true,
        },
        {
          method: "getUpdates",
          payload: {
            timeout: 0,
            allowed_updates: ["message", "callback_query"],
          },
          hasSignal: true,
        },
      ]);
    });

    it("combines caller AbortSignal with defensive (timeout + 15)s hard timeout ceiling", async () => {
      const api = new Api(TEST_TOKEN);
      const seenSignals: Array<{ readonly aborted: boolean } | undefined> = [];
      api.config.use(async (_prev, _method, _payload, signal) => {
        seenSignals.push(signal);
        return { ok: true, result: [] } as never;
      });

      const recordedTimeoutMs: number[] = [];
      const timeoutControllers: AbortController[] = [];
      const timeoutSpy = spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        recordedTimeoutMs.push(ms);
        const controller = new AbortController();
        timeoutControllers.push(controller);
        return controller.signal;
      });

      try {
        const fetcher = createTelegramFetcher(api);

        // 1. Caller abort propagates to combined signal and timeout ceiling is (25 + 15) * 1000 ms
        const callerA = new AbortController();
        await fetcher({ offset: 10, timeoutSeconds: 25, signal: callerA.signal });
        expect(recordedTimeoutMs[0]).toBe(40_000);
        expect(seenSignals[0]).toBeDefined();
        expect(seenSignals[0]?.aborted).toBe(false);
        callerA.abort();
        expect(seenSignals[0]?.aborted).toBe(true);

        // 2. Hard timeout firing aborts combined signal even when caller did not abort
        const callerB = new AbortController();
        await fetcher({ offset: 11, timeoutSeconds: 10, signal: callerB.signal });
        expect(recordedTimeoutMs[1]).toBe(25_000);
        expect(seenSignals[1]?.aborted).toBe(false);
        timeoutControllers[1]?.abort(new Error("Hard timeout"));
        expect(seenSignals[1]?.aborted).toBe(true);
        expect(callerB.signal.aborted).toBe(false);

        // 3. Undefined caller signal still receives timeout ceiling (0 + 15) * 1000 ms
        await fetcher({ offset: undefined, timeoutSeconds: 0 });
        expect(recordedTimeoutMs[2]).toBe(15_000);
        expect(seenSignals[2]?.aborted).toBe(false);
        timeoutControllers[2]?.abort(new Error("Hard timeout"));
        expect(seenSignals[2]?.aborted).toBe(true);
      } finally {
        timeoutSpy.mockRestore();
      }
    });

    it("resolves sleepAbortable early when aborted without unhandled rejections", async () => {
      const controller = new AbortController();
      const start = Date.now();
      setTimeout(() => controller.abort(), 15);
      await sleepAbortable(5_000, controller.signal);
      expect(Date.now() - start).toBeLessThan(1_000);

      // Already aborted signal resolves immediately
      await sleepAbortable(5_000, controller.signal);
    });
  });

  describe("runOneshot (Model A)", () => {
    it("exits quietly with code 0 when bridge.env is missing", async () => {
      const code = await runOneshot({ bridgeRoot: tempDir });
      expect(code).toBe(0);
      expect(stdoutChunks).toHaveLength(0);
      expect(stderrChunks.join("")).toContain("Bridge environment missing or invalid");
    });

    it("runs end-to-end text enqueue, /bridge ping, allowlist drop, config snapshot, and offset advancement", async () => {
      writeTestEnv(paths.bridgeEnv);
      const sent: SentMessage[] = [];
      const fetchCalls: FetchUpdatesParams[] = [];

      const code = await runOneshot({
        bridgeRoot: tempDir,
        nowSeconds: () => 1_760_000_500,
        apiTransformers: [createOfflineBotTransformer({ sent })],
        fetchUpdates: async (params) => {
          fetchCalls.push(params);
          return [
            createTextUpdate("intruder message", {
              updateId: 301,
              userId: 9999,
              chatId: 9999,
            }),
            createTextUpdate("/bridge ping", { updateId: 302 }),
            createTextUpdate("Hello Muse from fallback", { updateId: 303 }),
          ];
        },
      });

      expect(code).toBe(0);
      expect(stdoutChunks).toHaveLength(0);
      expect(fetchCalls).toHaveLength(1);
      expect(fetchCalls[0]?.offset).toBe(0);
      expect(fetchCalls[0]?.timeoutSeconds).toBe(0);
      expect(fetchCalls[0]?.signal).toBeDefined();

      expect(fs.existsSync(paths.configSnapshotFile)).toBe(true);
      expect(fs.readFileSync(paths.expectedChatFile, "utf8").trim()).toBe(
        String(TEST_CHAT_ID),
      );
      expect(readOffset(paths.offsetFile)).toBe(304);
      expect(readLastUpdateAt(paths.lastUpdateFile)).toBe(1_760_000_500);

      expect(readInboxRecord(paths.inboxDir, 301)).toBeNull();
      expect(readInboxRecord(paths.inboxDir, 302)).toBeNull();
      expect(readInboxRecord(paths.inboxDir, 303)?.text).toBe(
        "Hello Muse from fallback",
      );
      expect(sent).toHaveLength(1);
      expect(sent[0]?.text).toContain("fallback mode");
    });

    it("triggers offset-less fetch and initialOffset=0 when last_update_at exceeds idleResetDays", async () => {
      writeTestEnv(paths.bridgeEnv);
      writeOffset(paths.offsetFile, 999_999);
      const oldTimestamp = 1_700_000_000;
      const nowTimestamp = oldTimestamp + 7 * 86_400;
      writeLastUpdateAt(paths.lastUpdateFile, oldTimestamp);

      const seenOffsets: Array<number | undefined> = [];
      const code = await runOneshot({
        bridgeRoot: tempDir,
        nowSeconds: () => nowTimestamp,
        apiTransformers: [createOfflineBotTransformer()],
        fetchUpdates: async (params) => {
          seenOffsets.push(params.offset);
          return [createTextUpdate("after idle reset", { updateId: 50 })];
        },
      });

      expect(code).toBe(0);
      expect(seenOffsets).toEqual([undefined]);
      expect(readInboxRecord(paths.inboxDir, 50)?.text).toBe("after idle reset");
      expect(readOffset(paths.offsetFile)).toBe(51);
      expect(readLastUpdateAt(paths.lastUpdateFile)).toBe(nowTimestamp);
    });

    it("returns exit code 0 quietly with redacted stderr on 409 conflict and HttpError", async () => {
      writeTestEnv(paths.bridgeEnv);

      const conflictCode = await runOneshot({
        bridgeRoot: tempDir,
        apiTransformers: [createOfflineBotTransformer()],
        fetchUpdates: async () => {
          throw createGrammyApiError(
            409,
            `Conflict for https://api.telegram.org/bot${TEST_TOKEN}/getUpdates`,
          );
        },
      });
      const networkCode = await runOneshot({
        bridgeRoot: tempDir,
        apiTransformers: [createOfflineBotTransformer()],
        fetchUpdates: async () => {
          throw new HttpError(
            `Network failure for ${TEST_TOKEN}`,
            new Error("ECONNRESET"),
          );
        },
      });

      expect(conflictCode).toBe(0);
      expect(networkCode).toBe(0);
      expect(stdoutChunks).toHaveLength(0);
      const stderrText = stderrChunks.join("");
      expect(stderrText).toContain("Oneshot poll failed");
      expect(stderrText).not.toContain(TEST_TOKEN);
      expect(stderrText).not.toContain("api.telegram.org/bot");
    });
  });

  describe("runDaemon (Model B)", () => {
    it("exits quietly with code 0 when bridge.env is missing", async () => {
      const code = await runDaemon({ bridgeRoot: tempDir, registerSignals: false });
      expect(code).toBe(0);
      expect(stdoutChunks).toHaveLength(0);
      expect(stderrChunks.join("")).toContain("Bridge environment missing or invalid");
    });

    it("writes PID and heartbeats, reloads config between cycles, handles /bridge daemon stop, and cleans up own PID", async () => {
      writeTestEnv(paths.bridgeEnv);
      const sent: SentMessage[] = [];
      const timeoutsSeen: number[] = [];
      const heartbeatsSeen: Array<number | null> = [];
      let currentTime = 1_760_010_000;
      let cycle = 0;

      const code = await runDaemon({
        bridgeRoot: tempDir,
        registerSignals: false,
        pid: 42424,
        nowSeconds: () => {
          currentTime += 5;
          return currentTime;
        },
        sleep: async () => {},
        apiTransformers: [createOfflineBotTransformer({ sent })],
        fetchUpdates: async (params) => {
          cycle += 1;
          timeoutsSeen.push(params.timeoutSeconds);
          heartbeatsSeen.push(readDaemonHeartbeat(paths.daemonHeartbeatFile));
          expect(readDaemonPid(paths.daemonPidFile)).toBe(42424);

          if (cycle === 1) {
            saveConfigOverride(paths, "pollTimeoutSeconds", 12);
            return [createTextUpdate("hello daemon", { updateId: 401 })];
          }
          return [createTextUpdate("/bridge daemon stop", { updateId: 402 })];
        },
      });

      expect(code).toBe(0);
      expect(cycle).toBe(2);
      expect(timeoutsSeen).toEqual([25, 12]);
      expect(heartbeatsSeen[0]).not.toBeNull();
      expect(heartbeatsSeen[1]).toBeGreaterThan(heartbeatsSeen[0] ?? 0);
      expect(readInboxRecord(paths.inboxDir, 401)?.text).toBe("hello daemon");
      expect(readOffset(paths.offsetFile)).toBe(403);
      expect(resolveRuntimeConfig(paths.configOverridesFile).daemonDesired).toBe(false);
      expect(sent[0]?.text).toContain("Daemon disabled");
      expect(fs.existsSync(paths.daemonPidFile)).toBe(false);
    });

    it("does NOT delete daemon.pid if overwritten by a newer PID before exit", async () => {
      writeTestEnv(paths.bridgeEnv);
      const controller = new AbortController();

      const code = await runDaemon({
        bridgeRoot: tempDir,
        registerSignals: false,
        pid: 11111,
        signal: controller.signal,
        sleep: async () => {},
        apiTransformers: [createOfflineBotTransformer()],
        fetchUpdates: async () => {
          writeDaemonPid(paths.daemonPidFile, 22222);
          controller.abort();
          return [];
        },
      });

      expect(code).toBe(0);
      expect(readDaemonPid(paths.daemonPidFile)).toBe(22222);
    });

    it("backs off on 409 conflicts and exits cleanly after 3 consecutive 409s", async () => {
      writeTestEnv(paths.bridgeEnv);
      const sleepDelays: number[] = [];
      let attempts = 0;

      const code = await runDaemon({
        bridgeRoot: tempDir,
        registerSignals: false,
        pid: 33333,
        sleep: async (ms) => {
          sleepDelays.push(ms);
        },
        apiTransformers: [createOfflineBotTransformer()],
        fetchUpdates: async () => {
          attempts += 1;
          throw createGrammyApiError(
            409,
            `terminated by other getUpdates for ${TEST_TOKEN}`,
          );
        },
      });

      expect(code).toBe(0);
      expect(attempts).toBe(3);
      expect(sleepDelays).toEqual([5_000, 10_000]);
      expect(fs.existsSync(paths.daemonPidFile)).toBe(false);
      expect(stderrChunks.join("")).not.toContain(TEST_TOKEN);
    });

    it("honors 429 retry_after capped at 60s and recovers after HttpError exponential backoff", async () => {
      writeTestEnv(paths.bridgeEnv);
      const sleepDelays: number[] = [];
      const controller = new AbortController();
      let step = 0;

      const code = await runDaemon({
        bridgeRoot: tempDir,
        registerSignals: false,
        pid: 44444,
        signal: controller.signal,
        sleep: async (ms) => {
          sleepDelays.push(ms);
        },
        apiTransformers: [createOfflineBotTransformer()],
        fetchUpdates: async () => {
          step += 1;
          if (step === 1) throw createGrammyApiError(429, "Too Many Requests", 7);
          if (step === 2) throw createGrammyApiError(429, "Too Many Requests", 120);
          if (step >= 3 && step <= 8) {
            throw new HttpError("Network error", new Error("ETIMEDOUT"));
          }
          if (step === 9) {
            // Successful poll resets transient backoff counter
            return [createTextUpdate("recovered", { updateId: 501 })];
          }
          if (step === 10) {
            // Next HttpError starts back at 1s
            throw new HttpError("Transient again", new Error("ECONNRESET"));
          }
          controller.abort();
          return [];
        },
      });

      expect(code).toBe(0);
      expect(sleepDelays).toEqual([
        7_000,
        60_000,
        1_000,
        2_000,
        5_000,
        10_000,
        30_000,
        30_000,
        1_000,
      ]);
      expect(readInboxRecord(paths.inboxDir, 501)?.text).toBe("recovered");
      expect(fs.existsSync(paths.daemonPidFile)).toBe(false);
    });

    it("exits cleanly when aborted during an active long-poll fetchUpdates call", async () => {
      writeTestEnv(paths.bridgeEnv);
      const controller = new AbortController();

      const code = await runDaemon({
        bridgeRoot: tempDir,
        registerSignals: false,
        pid: 55555,
        signal: controller.signal,
        apiTransformers: [createOfflineBotTransformer()],
        fetchUpdates: async ({ signal }) => {
          setTimeout(() => controller.abort(), 15);
          await sleepAbortable(5_000, signal);
          if (signal?.aborted) {
            throw new Error("Aborted");
          }
          return [];
        },
      });

      expect(code).toBe(0);
      expect(fs.existsSync(paths.daemonPidFile)).toBe(false);
    });

    it("collects trailing album items with UNCHANGED offset and timeout 0, merges into one inbox record, and advances offset only after persistence", async () => {
      writeTestEnv(paths.bridgeEnv);
      writeOffset(paths.offsetFile, 700);
      saveConfigOverride(paths, "mediaGroupWindowMs", 450);

      const albumUpdates = createAlbumPhotoUpdates("daemon-alb-1", 3, {
        startUpdateId: 700,
        startMessageId: 800,
        firstCaption: "Daemon album caption",
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });

      const controller = new AbortController();
      const fetchCalls: FetchUpdatesParams[] = [];
      const sleepDelays: number[] = [];
      let callCount = 0;

      const code = await runDaemon({
        bridgeRoot: tempDir,
        registerSignals: false,
        pid: 66666,
        signal: controller.signal,
        apiTransformers: [createOfflineBotTransformer()],
        downloadFileBytes: async (filePath) =>
          new TextEncoder().encode(`bytes:${filePath}`),
        sleep: async (ms) => {
          sleepDelays.push(ms);
          // Offset MUST still be 700 during the album wait window!
          expect(readOffset(paths.offsetFile)).toBe(700);
        },
        fetchUpdates: async (params) => {
          callCount += 1;
          fetchCalls.push({
            offset: params.offset,
            timeoutSeconds: params.timeoutSeconds,
          });
          if (callCount === 1) {
            // Initial long-poll returns only item #1 of the 3-photo album
            return [albumUpdates[0]!];
          }
          if (callCount === 2) {
            // Follow-up unconfirmed re-poll MUST keep offset: 700 and timeoutSeconds: 0
            expect(params.offset).toBe(700);
            expect(params.timeoutSeconds).toBe(0);
            expect(readOffset(paths.offsetFile)).toBe(700);
            return albumUpdates;
          }
          if (callCount === 3) {
            // Quiet-confirmation re-poll MUST keep offset: 700 and timeoutSeconds: 0
            expect(params.offset).toBe(700);
            expect(params.timeoutSeconds).toBe(0);
            expect(readOffset(paths.offsetFile)).toBe(700);
            return albumUpdates;
          }
          // Fourth call confirms offset advanced to 703 only AFTER album persisted
          expect(params.offset).toBe(703);
          controller.abort();
          return [];
        },
      });

      expect(code).toBe(0);
      expect(sleepDelays).toEqual([450, 400]);
      expect(fetchCalls).toEqual([
        { offset: 700, timeoutSeconds: 25 },
        { offset: 700, timeoutSeconds: 0 },
        { offset: 700, timeoutSeconds: 0 },
        { offset: 703, timeoutSeconds: 25 },
      ]);
      expect(readOffset(paths.offsetFile)).toBe(703);

      const merged = readInboxRecord(paths.inboxDir, 700);
      expect(merged).not.toBeNull();
      expect(merged?.text).toBe("Daemon album caption");
      expect(merged?.media_group_id).toBe("daemon-alb-1");
      expect(merged?.media).toHaveLength(3);
      expect(readInboxRecord(paths.inboxDir, 701)).toBeNull();
      expect(readInboxRecord(paths.inboxDir, 702)).toBeNull();
      expect(readMessageMediaByMessageId(paths.mediaDir, 800)).toEqual(merged!.media!);
      expect(readMessageMediaByMessageId(paths.mediaDir, 801)).toEqual(merged!.media!);
      expect(readMessageMediaByMessageId(paths.mediaDir, 802)).toEqual(merged!.media!);
    });

    it("leaves offset.txt and inbox untouched when aborted during the mediaGroupWindowMs wait", async () => {
      writeTestEnv(paths.bridgeEnv);
      writeOffset(paths.offsetFile, 900);
      saveConfigOverride(paths, "mediaGroupWindowMs", 500);

      const controller = new AbortController();
      const fetchCalls: FetchUpdatesParams[] = [];

      const code = await runDaemon({
        bridgeRoot: tempDir,
        registerSignals: false,
        pid: 77777,
        signal: controller.signal,
        apiTransformers: [createOfflineBotTransformer()],
        downloadFileBytes: async () => new Uint8Array([1, 2, 3]),
        sleep: async (_ms, signal) => {
          controller.abort();
          await sleepAbortable(5_000, signal);
        },
        fetchUpdates: async (params) => {
          fetchCalls.push({
            offset: params.offset,
            timeoutSeconds: params.timeoutSeconds,
          });
          return [
            createPhotoUpdate({
              updateId: 900,
              messageId: 950,
              mediaGroupId: "abort-alb",
              userId: TEST_USER_ID,
              chatId: TEST_CHAT_ID,
            }),
          ];
        },
      });

      expect(code).toBe(0);
      // Only the initial fetch occurred; no follow-up confirm call, no inbox write, offset untouched!
      expect(fetchCalls).toEqual([{ offset: 900, timeoutSeconds: 25 }]);
      expect(readOffset(paths.offsetFile)).toBe(900);
      expect(readInboxRecord(paths.inboxDir, 900)).toBeNull();
      expect(fs.existsSync(paths.daemonPidFile)).toBe(false);
    });
  });

  describe("collectTrailingAlbumUpdates unit behavior", () => {
    it("skips wait for non-album, disabled media, or unauthorized albums and recovers from transient follow-up errors", async () => {
      const env = {
        botToken: TEST_TOKEN,
        allowedUserId: TEST_USER_ID,
        allowedChatId: TEST_CHAT_ID,
      };
      const textBatch = [createTextUpdate("plain", { updateId: 10 })];
      const albumBatch = [
        createPhotoUpdate({
          updateId: 20,
          mediaGroupId: "grp-x",
          userId: TEST_USER_ID,
          chatId: TEST_CHAT_ID,
        }),
      ];
      const unauthorizedAlbumBatch = [
        createPhotoUpdate({
          updateId: 21,
          mediaGroupId: "grp-unauth",
          userId: 9999,
          chatId: TEST_CHAT_ID,
        }),
      ];

      expect(
        shouldWaitForMediaGroup(textBatch, { mediaEnabled: true }, TEST_USER_ID, TEST_CHAT_ID),
      ).toBe(false);
      expect(
        shouldWaitForMediaGroup(albumBatch, { mediaEnabled: false }, TEST_USER_ID, TEST_CHAT_ID),
      ).toBe(false);
      expect(
        shouldWaitForMediaGroup(
          unauthorizedAlbumBatch,
          { mediaEnabled: true },
          TEST_USER_ID,
          TEST_CHAT_ID,
        ),
      ).toBe(false);
      expect(
        shouldWaitForMediaGroup(albumBatch, { mediaEnabled: true }, TEST_USER_ID, TEST_CHAT_ID),
      ).toBe(true);

      let sleepCalled = false;
      let fetchCalled = false;
      const immediate = await collectTrailingAlbumUpdates({
        initialUpdates: textBatch,
        initialOffset: 10,
        config: { mediaEnabled: true, mediaGroupWindowMs: 1200 },
        env,
        sleep: async () => {
          sleepCalled = true;
        },
        fetchUpdates: async () => {
          fetchCalled = true;
          return [];
        },
      });
      expect(immediate).toEqual(textBatch);
      expect(sleepCalled).toBe(false);
      expect(fetchCalled).toBe(false);

      // Transient follow-up error logs redacted warning and returns initial batch safely
      const fallbackResult = await collectTrailingAlbumUpdates({
        initialUpdates: albumBatch,
        initialOffset: 20,
        config: { mediaEnabled: true, mediaGroupWindowMs: 200 },
        env,
        sleep: async () => {},
        fetchUpdates: async () => {
          throw new HttpError(
            `Transient fail for https://api.telegram.org/bot${TEST_TOKEN}/getUpdates`,
            new Error("ECONNRESET"),
          );
        },
      });
      expect(fallbackResult).toEqual(albumBatch);
      const stderrText = stderrChunks.join("");
      expect(stderrText).toContain("Follow-up media group fetch failed");
      expect(stderrText).not.toContain(TEST_TOKEN);
      expect(stderrText).not.toContain("api.telegram.org/bot");
    });

    it("uses a single 1200ms wait when the first follow-up brings no new updates", async () => {
      const env = {
        botToken: TEST_TOKEN,
        allowedUserId: TEST_USER_ID,
        allowedChatId: TEST_CHAT_ID,
      };
      const albumOne = createPhotoUpdate({
        updateId: 710,
        messageId: 1710,
        mediaGroupId: "quiet-single",
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });
      const sleepDelays: number[] = [];
      const fetchCalls: FetchUpdatesParams[] = [];

      const collected = await collectTrailingAlbumUpdates({
        initialUpdates: [albumOne],
        initialOffset: 710,
        config: { mediaEnabled: true, mediaGroupWindowMs: 1200 },
        env,
        sleep: async (ms) => {
          sleepDelays.push(ms);
        },
        fetchUpdates: async (params) => {
          fetchCalls.push({
            offset: params.offset,
            timeoutSeconds: params.timeoutSeconds,
          });
          return [albumOne];
        },
      });

      expect(sleepDelays).toEqual([1200]);
      expect(fetchCalls).toEqual([{ offset: 710, timeoutSeconds: 0 }]);
      expect(collected.map((u) => u.update_id)).toEqual([710]);
    });

    it("captures staggered album items during 400ms quiet-confirmation polls with unchanged initialOffset and timeout 0", async () => {
      const env = {
        botToken: TEST_TOKEN,
        allowedUserId: TEST_USER_ID,
        allowedChatId: TEST_CHAT_ID,
      };
      const allFive = createAlbumPhotoUpdates("staggered-5", 5, {
        startUpdateId: 720,
        startMessageId: 1720,
        firstCaption: "Staggered caption",
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });
      const sleepDelays: number[] = [];
      const fetchCalls: FetchUpdatesParams[] = [];
      let fakeNow = 10_000;
      let poll = 0;

      const collected = await collectTrailingAlbumUpdates({
        initialUpdates: allFive.slice(0, 1),
        initialOffset: 720,
        config: { mediaEnabled: true, mediaGroupWindowMs: 1200 },
        env,
        now: () => fakeNow,
        sleep: async (ms) => {
          sleepDelays.push(ms);
          fakeNow += ms;
        },
        fetchUpdates: async (params) => {
          poll += 1;
          fetchCalls.push({
            offset: params.offset,
            timeoutSeconds: params.timeoutSeconds,
          });
          if (poll === 1) {
            return allFive.slice(0, 3);
          }
          if (poll === 2) {
            return allFive;
          }
          return allFive;
        },
      });

      expect(sleepDelays).toEqual([1200, 400, 400]);
      expect(fetchCalls).toEqual([
        { offset: 720, timeoutSeconds: 0 },
        { offset: 720, timeoutSeconds: 0 },
        { offset: 720, timeoutSeconds: 0 },
      ]);
      expect(collected.map((u) => u.update_id)).toEqual([720, 721, 722, 723, 724]);
    });

    it("exits immediately without extra quiet sleep when 10 album items arrive or when a non-album update ends the batch", async () => {
      const env = {
        botToken: TEST_TOKEN,
        allowedUserId: TEST_USER_ID,
        allowedChatId: TEST_CHAT_ID,
      };

      // Case 1: 1st follow-up reaches Telegram's 10-item album cap -> zero extra 400ms sleep
      const allTen = createAlbumPhotoUpdates("cap-10", 10, {
        startUpdateId: 800,
        startMessageId: 1800,
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });
      const tenSleeps: number[] = [];
      const tenFetches: FetchUpdatesParams[] = [];
      const collectedTen = await collectTrailingAlbumUpdates({
        initialUpdates: allTen.slice(0, 4),
        initialOffset: 800,
        config: { mediaEnabled: true, mediaGroupWindowMs: 1200 },
        env,
        sleep: async (ms) => {
          tenSleeps.push(ms);
        },
        fetchUpdates: async (params) => {
          tenFetches.push({
            offset: params.offset,
            timeoutSeconds: params.timeoutSeconds,
          });
          return allTen;
        },
      });
      expect(tenSleeps).toEqual([1200]);
      expect(tenFetches).toEqual([{ offset: 800, timeoutSeconds: 0 }]);
      expect(collectedTen).toHaveLength(10);

      // Case 2: All 10 items already present in initial poll -> zero sleeps and zero follow-up fetches
      const alreadyTenSleeps: number[] = [];
      const alreadyTenFetches: FetchUpdatesParams[] = [];
      const immediateTen = await collectTrailingAlbumUpdates({
        initialUpdates: allTen,
        initialOffset: 800,
        config: { mediaEnabled: true, mediaGroupWindowMs: 1200 },
        env,
        sleep: async (ms) => {
          alreadyTenSleeps.push(ms);
        },
        fetchUpdates: async (params) => {
          alreadyTenFetches.push({
            offset: params.offset,
            timeoutSeconds: params.timeoutSeconds,
          });
          return allTen;
        },
      });
      expect(alreadyTenSleeps).toEqual([]);
      expect(alreadyTenFetches).toEqual([]);
      expect(immediateTen).toHaveLength(10);

      // Case 3: Non-album text arrives after album -> zero extra 400ms sleep
      const albumTwo = createAlbumPhotoUpdates("tail-text", 2, {
        startUpdateId: 820,
        startMessageId: 1820,
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });
      const trailingText = createTextUpdate("done sending photos", {
        updateId: 822,
        messageId: 1822,
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });
      const tailSleeps: number[] = [];
      const tailFetches: FetchUpdatesParams[] = [];
      const collectedTail = await collectTrailingAlbumUpdates({
        initialUpdates: albumTwo.slice(0, 1),
        initialOffset: 820,
        config: { mediaEnabled: true, mediaGroupWindowMs: 1200 },
        env,
        sleep: async (ms) => {
          tailSleeps.push(ms);
        },
        fetchUpdates: async (params) => {
          tailFetches.push({
            offset: params.offset,
            timeoutSeconds: params.timeoutSeconds,
          });
          return [...albumTwo, trailingText];
        },
      });
      expect(tailSleeps).toEqual([1200]);
      expect(tailFetches).toEqual([{ offset: 820, timeoutSeconds: 0 }]);
      expect(collectedTail.map((u) => u.update_id)).toEqual([820, 821, 822]);
    });

    it("honors maxTotalWaitMs ceiling and leaves offset.txt untouched on abort during quiet-confirmation", async () => {
      const env = {
        botToken: TEST_TOKEN,
        allowedUserId: TEST_USER_ID,
        allowedChatId: TEST_CHAT_ID,
      };
      const allEight = createAlbumPhotoUpdates("ceiling-alb", 8, {
        startUpdateId: 850,
        startMessageId: 1850,
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });

      let fakeNow = 50_000;
      let poll = 0;
      const sleepDelays: number[] = [];
      const collected = await collectTrailingAlbumUpdates({
        initialUpdates: allEight.slice(0, 1),
        initialOffset: 850,
        config: { mediaEnabled: true, mediaGroupWindowMs: 1200 },
        env,
        quietCheckMs: 400,
        maxTotalWaitMs: 2000,
        now: () => fakeNow,
        sleep: async (ms) => {
          sleepDelays.push(ms);
          fakeNow += ms;
        },
        fetchUpdates: async (params) => {
          expect(params.offset).toBe(850);
          expect(params.timeoutSeconds).toBe(0);
          poll += 1;
          return allEight.slice(0, poll + 1);
        },
      });
      // 1200 + 400 + 400 = 2000ms exact ceiling (3 follow-up fetches, 4 items total)
      expect(sleepDelays).toEqual([1200, 400, 400]);
      expect(fakeNow - 50_000).toBe(2000);
      expect(collected.map((u) => u.update_id)).toEqual([850, 851, 852, 853]);

      // Abort during the 400ms quiet-confirmation sleep inside runDaemon leaves offset.txt and inbox untouched
      writeTestEnv(paths.bridgeEnv);
      writeOffset(paths.offsetFile, 950);
      saveConfigOverride(paths, "mediaGroupWindowMs", 450);

      const abortAlbum = createAlbumPhotoUpdates("abort-quiet", 3, {
        startUpdateId: 950,
        startMessageId: 1950,
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });
      const controller = new AbortController();
      const daemonSleeps: number[] = [];
      let daemonFetchCount = 0;

      const code = await runDaemon({
        bridgeRoot: tempDir,
        registerSignals: false,
        pid: 77778,
        signal: controller.signal,
        apiTransformers: [createOfflineBotTransformer()],
        downloadFileBytes: async () => new Uint8Array([1, 2, 3]),
        sleep: async (ms, signal) => {
          daemonSleeps.push(ms);
          if (daemonSleeps.length === 2) {
            controller.abort();
            await sleepAbortable(5_000, signal);
          }
        },
        fetchUpdates: async () => {
          daemonFetchCount += 1;
          if (daemonFetchCount === 1) {
            return abortAlbum.slice(0, 1);
          }
          return abortAlbum.slice(0, 2);
        },
      });

      expect(code).toBe(0);
      expect(daemonSleeps).toEqual([450, 400]);
      expect(readOffset(paths.offsetFile)).toBe(950);
      expect(readQueueSnapshot(paths).inboxCount).toBe(0);
    });
  });

  describe("atomic batch album staging (Phase 7e)", () => {
    it("stages a 6-photo album (605..610) atomically without exposing partial inbox files or advancing offset mid-download", async () => {
      const env = {
        botToken: TEST_TOKEN,
        allowedUserId: TEST_USER_ID,
        allowedChatId: TEST_CHAT_ID,
      };
      writeOffset(paths.offsetFile, 605);

      const albumUpdates = createAlbumPhotoUpdates("album-race-6", 6, {
        startUpdateId: 605,
        startMessageId: 1605,
        firstCaption: "Six photo album caption",
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });

      const chatActions: SentChatAction[] = [];
      const inboxCountsDuringDownload: number[] = [];
      const offsetsDuringDownload: number[] = [];
      const albumStager = createAlbumBatchStager();

      const bot = await createBridgeBot({
        env,
        paths,
        mode: "daemon",
        albumStager,
        apiTransformers: [createOfflineBotTransformer({ chatActions })],
        downloadFileBytes: async (filePath) => {
          inboxCountsDuringDownload.push(readQueueSnapshot(paths).inboxCount);
          offsetsDuringDownload.push(readOffset(paths.offsetFile));
          return new TextEncoder().encode(`photo-bytes:${filePath}`);
        },
      });

      const result = await processUpdateBatch({
        updates: albumUpdates,
        initialOffset: 605,
        paths,
        albumStager,
        botToken: env.botToken,
        handleUpdate: (update) => bot.handleUpdate(update),
      });

      // Zero partial inbox files and zero offset advances while Photos #1..#6 were downloading!
      expect(inboxCountsDuringDownload).toEqual([0, 0, 0, 0, 0, 0]);
      expect(offsetsDuringDownload).toEqual([605, 605, 605, 605, 605, 605]);

      // Typing fired ONCE for the entire staged album
      expect(chatActions).toEqual([{ chat_id: TEST_CHAT_ID, action: "typing" }]);

      // Immediately after Photo #6 finished: ONE atomic inbox record + all 6 media + offset=611
      expect(result).toEqual({
        processedCount: 6,
        nextOffset: 611,
        seenAny: true,
        stoppedOnError: false,
      });
      expect(readOffset(paths.offsetFile)).toBe(611);
      expect(readQueueSnapshot(paths).inboxCount).toBe(1);

      const committed = readInboxRecord(paths.inboxDir, 605);
      expect(committed).not.toBeNull();
      expect(committed?.id).toBe(605);
      expect(committed?.telegram_update_id).toBe(605);
      expect(committed?.message_id).toBe(1605);
      expect(committed?.text).toBe("Six photo album caption");
      expect(committed?.media_group_id).toBe("album-race-6");
      expect(committed?.media).toHaveLength(6);
      expect(committed?.media?.map((m) => path.basename(m.path))).toEqual([
        "01-photo.jpg",
        "02-photo.jpg",
        "03-photo.jpg",
        "04-photo.jpg",
        "05-photo.jpg",
        "06-photo.jpg",
      ]);

      // No split records 606..610 exist
      for (let uid = 606; uid <= 610; uid += 1) {
        expect(readInboxRecord(paths.inboxDir, uid)).toBeNull();
      }
      // Every album message_id 1605..1610 indexes all 6 attachments
      for (let msgId = 1605; msgId <= 1610; msgId += 1) {
        expect(readMessageMediaByMessageId(paths.mediaDir, msgId)).toEqual(
          committed!.media!,
        );
      }
    });

    it("aborts cleanly on mid-album transient HttpError with empty inbox and preserved offset 605, then retries all 6 cleanly", async () => {
      const env = {
        botToken: TEST_TOKEN,
        allowedUserId: TEST_USER_ID,
        allowedChatId: TEST_CHAT_ID,
      };
      writeOffset(paths.offsetFile, 605);

      const albumUpdates = createAlbumPhotoUpdates("album-transient-6", 6, {
        startUpdateId: 605,
        startMessageId: 2605,
        firstCaption: "Retryable album",
        userId: TEST_USER_ID,
        chatId: TEST_CHAT_ID,
      });

      let failThirdPhoto = true;
      const rethrownErrors: unknown[] = [];
      const albumStager = createAlbumBatchStager();

      const bot = await createBridgeBot({
        env,
        paths,
        mode: "daemon",
        albumStager,
        apiTransformers: [createOfflineBotTransformer()],
        downloadFileBytes: async (filePath) => {
          if (failThirdPhoto && filePath.includes("album-transient-6-3")) {
            throw new HttpError("Transient network reset", new Error("ECONNRESET"));
          }
          return new TextEncoder().encode(`bytes:${filePath}`);
        },
      });

      const firstAttempt = await processUpdateBatch({
        updates: albumUpdates,
        initialOffset: 605,
        paths,
        albumStager,
        botToken: env.botToken,
        handleUpdate: async (update) => {
          try {
            await bot.handleUpdate(update);
          } catch (error) {
            rethrownErrors.push(error);
            throw error;
          }
        },
      });

      // Photo #3 rethrew HttpError (wrapped by grammY BotError) and halted the batch without leaking any partial inbox file!
      expect(rethrownErrors).toHaveLength(1);
      const thrown = rethrownErrors[0];
      expect(thrown).toBeInstanceOf(BotError);
      if (thrown instanceof BotError) {
        expect(thrown.error).toBeInstanceOf(HttpError);
      }
      expect(firstAttempt).toEqual({
        processedCount: 0,
        nextOffset: 605,
        seenAny: true,
        stoppedOnError: true,
      });
      expect(readQueueSnapshot(paths).inboxCount).toBe(0);
      expect(readOffset(paths.offsetFile)).toBe(605);
      expect(fs.existsSync(paths.lastUpdateFile)).toBe(false);
      expect(readMessageMediaByMessageId(paths.mediaDir, 2605)).toBeNull();
      expect(readMessageMediaByMessageId(paths.mediaDir, 2606)).toBeNull();

      // Network recovers: next poll retries all 6 and commits ONE clean 6-photo record
      failThirdPhoto = false;
      const retryAttempt = await processUpdateBatch({
        updates: albumUpdates,
        initialOffset: 605,
        paths,
        albumStager,
        botToken: env.botToken,
        handleUpdate: (update) => bot.handleUpdate(update),
      });

      expect(retryAttempt).toEqual({
        processedCount: 6,
        nextOffset: 611,
        seenAny: true,
        stoppedOnError: false,
      });
      expect(readOffset(paths.offsetFile)).toBe(611);
      expect(readQueueSnapshot(paths).inboxCount).toBe(1);
      const recovered = readInboxRecord(paths.inboxDir, 605);
      expect(recovered?.message_id).toBe(2605);
      expect(recovered?.text).toBe("Retryable album");
      expect(recovered?.media).toHaveLength(6);
      expect(readMessageMediaByMessageId(paths.mediaDir, 2610)).toEqual(
        recovered!.media!,
      );
    });

    it("commits surviving photos atomically when a mid-album or tail-album item is too_large or unauthorized", async () => {
      const env = {
        botToken: TEST_TOKEN,
        allowedUserId: TEST_USER_ID,
        allowedChatId: TEST_CHAT_ID,
      };
      saveConfigOverride(paths, "mediaMaxDownloadMb", 1);
      writeOffset(paths.offsetFile, 620);

      const oneMb = 1024 * 1024;
      const mixedAlbum: Update[] = [
        createPhotoUpdate({
          updateId: 620,
          messageId: 3620,
          mediaGroupId: "mixed-oversize",
          caption: "Keep photos 1 and 3",
          userId: TEST_USER_ID,
          chatId: TEST_CHAT_ID,
          photos: [
            {
              file_id: "mix-1",
              file_unique_id: "u-mix-1",
              width: 1200,
              height: 900,
              file_size: 40_000,
            },
          ],
        }),
        createPhotoUpdate({
          updateId: 621,
          messageId: 3621,
          mediaGroupId: "mixed-oversize",
          userId: TEST_USER_ID,
          chatId: TEST_CHAT_ID,
          photos: [
            {
              file_id: "mix-2-huge",
              file_unique_id: "u-mix-2",
              width: 4000,
              height: 3000,
              file_size: oneMb + 1024,
            },
          ],
        }),
        createPhotoUpdate({
          updateId: 622,
          messageId: 3622,
          mediaGroupId: "mixed-oversize",
          userId: TEST_USER_ID,
          chatId: TEST_CHAT_ID,
          photos: [
            {
              file_id: "mix-3",
              file_unique_id: "u-mix-3",
              width: 1200,
              height: 900,
              file_size: 45_000,
            },
          ],
        }),
      ];

      const sent: SentMessage[] = [];
      const inboxCountsDuringDownload: number[] = [];
      const albumStager = createAlbumBatchStager();

      const bot = await createBridgeBot({
        env,
        paths,
        mode: "daemon",
        albumStager,
        apiTransformers: [createOfflineBotTransformer({ sent })],
        downloadFileBytes: async (filePath) => {
          inboxCountsDuringDownload.push(readQueueSnapshot(paths).inboxCount);
          return new TextEncoder().encode(`ok:${filePath}`);
        },
      });

      const batch = await processUpdateBatch({
        updates: mixedAlbum,
        initialOffset: 620,
        paths,
        albumStager,
        botToken: env.botToken,
        handleUpdate: (update) => bot.handleUpdate(update),
      });

      expect(inboxCountsDuringDownload).toEqual([0, 0]);
      expect(batch).toEqual({
        processedCount: 3,
        nextOffset: 623,
        seenAny: true,
        stoppedOnError: false,
      });
      expect(readOffset(paths.offsetFile)).toBe(623);
      expect(sent.map((m) => m.text)).toEqual([
        translateMessage("en", "media.tooLarge", { maxMb: 1 }),
      ]);

      expect(readQueueSnapshot(paths).inboxCount).toBe(1);
      const record = readInboxRecord(paths.inboxDir, 620);
      expect(record?.message_id).toBe(3620);
      expect(record?.text).toBe("Keep photos 1 and 3");
      expect(record?.media).toHaveLength(2);
      expect(record?.media?.map((m) => path.basename(m.path))).toEqual([
        "01-photo.jpg",
        "02-photo.jpg",
      ]);
      expect(readMessageMediaByMessageId(paths.mediaDir, 3620)).toEqual(record!.media!);
      expect(readMessageMediaByMessageId(paths.mediaDir, 3622)).toEqual(record!.media!);
      expect(readMessageMediaByMessageId(paths.mediaDir, 3621)).toBeNull();

      // Tail unauthorized update sharing media_group_id MUST still flush valid earlier items!
      const tailUnauthUpdates: Update[] = [
        createPhotoUpdate({
          updateId: 630,
          messageId: 3630,
          mediaGroupId: "tail-unauth",
          caption: "Valid first photo",
          userId: TEST_USER_ID,
          chatId: TEST_CHAT_ID,
          photos: [
            {
              file_id: "tu-1",
              file_unique_id: "u-tu-1",
              width: 800,
              height: 600,
              file_size: 20_000,
            },
          ],
        }),
        createPhotoUpdate({
          updateId: 631,
          messageId: 3631,
          mediaGroupId: "tail-unauth",
          userId: 9999,
          chatId: TEST_CHAT_ID,
          photos: [
            {
              file_id: "tu-2-intruder",
              file_unique_id: "u-tu-2",
              width: 800,
              height: 600,
              file_size: 20_000,
            },
          ],
        }),
      ];

      const tailBatch = await processUpdateBatch({
        updates: tailUnauthUpdates,
        initialOffset: 630,
        paths,
        albumStager,
        botToken: env.botToken,
        handleUpdate: (update) => bot.handleUpdate(update),
      });

      expect(tailBatch).toEqual({
        processedCount: 2,
        nextOffset: 632,
        seenAny: true,
        stoppedOnError: false,
      });
      expect(readOffset(paths.offsetFile)).toBe(632);
      const flushed = readInboxRecord(paths.inboxDir, 630);
      expect(flushed?.message_id).toBe(3630);
      expect(flushed?.text).toBe("Valid first photo");
      expect(flushed?.media).toHaveLength(1);
    });
  });

  describe("typing loop and oneshot typing refresh", () => {
    it("refreshes typing while fresh inbox exists and stops when empty, stale, or disabled", async () => {
      let fakeNowMs = Date.now();
      const actions: Array<{ chatId: number; action: string }> = [];
      const controller = new AbortController();

      writeInboxRecord(paths.inboxDir, {
        id: 801,
        telegram_update_id: 801,
        chat_id: TEST_CHAT_ID,
        user_id: TEST_USER_ID,
        username: "owner",
        text: "thinking...",
        ts: new Date(fakeNowMs).toISOString(),
      });
      const inboxPath = resolveInboxFilePath(paths.inboxDir, 801);
      fs.utimesSync(inboxPath, fakeNowMs / 1000, fakeNowMs / 1000);
      saveConfigOverride(paths, "typingMaxSeconds", 30);

      const loop = createTypingLoop({
        paths,
        chatId: TEST_CHAT_ID,
        botToken: TEST_TOKEN,
        intervalMs: 15,
        signal: controller.signal,
        nowMs: () => fakeNowMs,
        sendAction: async (chatId, action) => {
          actions.push({ chatId, action });
        },
      });

      try {
        await sleepAbortable(65);
        expect(actions.length).toBeGreaterThanOrEqual(2);
        expect(actions.every((a) => a.chatId === TEST_CHAT_ID && a.action === "typing")).toBe(
          true,
        );

        // Disable via runtime override -> stops emitting
        saveConfigOverride(paths, "typingEnabled", false);
        await sleepAbortable(25);
        const countAfterDisable = actions.length;
        await sleepAbortable(50);
        expect(actions.length).toBe(countAfterDisable);

        // Re-enable, then age past typingMaxSeconds -> stays quiet
        saveConfigOverride(paths, "typingEnabled", true);
        fakeNowMs += 35_000;
        await sleepAbortable(50);
        expect(actions.length).toBe(countAfterDisable);

        // Fresh again, then remove inbox file -> emits once, then stops
        fakeNowMs -= 35_000;
        await sleepAbortable(35);
        expect(actions.length).toBeGreaterThan(countAfterDisable);
        fs.unlinkSync(inboxPath);
        await sleepAbortable(25);
        const countAfterEmpty = actions.length;
        await sleepAbortable(50);
        expect(actions.length).toBe(countAfterEmpty);
      } finally {
        controller.abort();
        loop.stop();
      }
    });

    it("refreshes typing in runOneshot when a fresh pending inbox exists and respects typingEnabled", async () => {
      writeTestEnv(paths.bridgeEnv);
      writeInboxRecord(paths.inboxDir, {
        id: 901,
        telegram_update_id: 901,
        chat_id: TEST_CHAT_ID,
        user_id: TEST_USER_ID,
        username: "owner",
        text: "pending work",
        ts: new Date().toISOString(),
      });

      const chatActions: SentChatAction[] = [];
      const code = await runOneshot({
        bridgeRoot: tempDir,
        apiTransformers: [createOfflineBotTransformer({ chatActions })],
        fetchUpdates: async () => [],
      });
      expect(code).toBe(0);
      expect(chatActions).toEqual([{ chat_id: TEST_CHAT_ID, action: "typing" }]);

      // Disabled -> no typing refresh
      saveConfigOverride(paths, "typingEnabled", false);
      const disabledActions: SentChatAction[] = [];
      const codeDisabled = await runOneshot({
        bridgeRoot: tempDir,
        apiTransformers: [createOfflineBotTransformer({ chatActions: disabledActions })],
        fetchUpdates: async () => [],
      });
      expect(codeDisabled).toBe(0);
      expect(disabledActions).toEqual([]);
    });
  });
});
