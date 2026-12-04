import { GrammyError, HttpError } from "grammy";
import type { Api } from "grammy";
import type { FileBytesDownloader } from "../../core/feature-contract";
import { redactSecrets } from "../../core/redact";
import type { InboundMediaDescriptor } from "./extract-media";

export type { FileBytesDownloader };

type GrammyGetFileSignal = Parameters<Api["getFile"]>[1];

export const TELEGRAM_FILE_DOWNLOAD_TIMEOUT_MS = 60_000;

export class MediaTooLargeError extends Error {
  readonly maxBytes: number;
  readonly actualBytes?: number;

  constructor(maxBytes: number, actualBytes?: number) {
    super(
      actualBytes !== undefined
        ? `Media payload (${actualBytes} bytes) exceeds download limit (${maxBytes} bytes)`
        : `Media payload exceeds download limit (${maxBytes} bytes)`,
    );
    this.name = "MediaTooLargeError";
    this.maxBytes = maxBytes;
    if (actualBytes !== undefined) {
      this.actualBytes = actualBytes;
    }
  }
}

export class MediaDownloadHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "MediaDownloadHttpError";
    this.status = status;
  }
}

export interface DownloadInboundMediaParams {
  readonly api: Pick<Api, "getFile">;
  readonly downloader: FileBytesDownloader;
  readonly descriptor: InboundMediaDescriptor;
  readonly maxDownloadBytes: number;
  readonly botToken: string;
  readonly signal?: AbortSignal;
}

export type DownloadInboundMediaResult =
  | {
      readonly ok: true;
      readonly bytes: Uint8Array;
      readonly telegramFilePath: string;
    }
  | { readonly ok: false; readonly reason: "too_large" }
  | { readonly ok: false; readonly reason: "permanent_error"; readonly detail: string }
  | { readonly ok: false; readonly reason: "transient_error"; readonly error: Error };

function formatErrorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sanitizeErrorForRethrow(error: unknown, botToken: string): Error {
  if (error instanceof Error) {
    const redactedMessage = redactSecrets(error.message, botToken);
    if (redactedMessage === error.message) {
      return error;
    }
    const sanitized = new Error(redactedMessage);
    sanitized.name = error.name;
    return sanitized;
  }
  return new Error(redactSecrets(String(error), botToken));
}

function createDownloadAbortSignal(callerSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(TELEGRAM_FILE_DOWNLOAD_TIMEOUT_MS);
  return callerSignal !== undefined
    ? AbortSignal.any([callerSignal, timeoutSignal])
    : timeoutSignal;
}

function concatenateChunks(
  chunks: readonly Uint8Array[],
  totalBytes: number,
): Uint8Array {
  if (chunks.length === 1 && chunks[0] !== undefined) {
    return chunks[0];
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

async function readStreamWithLimit(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new MediaTooLargeError(maxBytes, totalBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return concatenateChunks(chunks, totalBytes);
}

export function createTelegramFileDownloader(
  botToken: string,
  fetchImpl: typeof fetch = fetch,
): FileBytesDownloader {
  return async (
    filePath: string,
    maxBytes: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array> => {
    const normalizedPath = filePath.replace(/^\/+/, "");
    const url = `https://api.telegram.org/file/bot${botToken}/${normalizedPath}`;
    const requestSignal = createDownloadAbortSignal(signal);

    let response: Response;
    try {
      response = await fetchImpl(url, { signal: requestSignal });
    } catch (error) {
      throw new Error(
        redactSecrets(
          `Telegram file download request failed: ${formatErrorDetail(error)}`,
          botToken,
        ),
      );
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new MediaDownloadHttpError(
        response.status,
        redactSecrets(
          `Telegram file download failed with HTTP ${response.status}`,
          botToken,
        ),
      );
    }

    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader !== null) {
      const declaredLength = Number(contentLengthHeader.trim());
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        await response.body?.cancel().catch(() => {});
        throw new MediaTooLargeError(maxBytes, declaredLength);
      }
    }

    try {
      if (response.body !== null) {
        return await readStreamWithLimit(response.body, maxBytes);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > maxBytes) {
        throw new MediaTooLargeError(maxBytes, bytes.byteLength);
      }
      return bytes;
    } catch (error) {
      if (error instanceof MediaTooLargeError) {
        throw error;
      }
      throw new Error(
        redactSecrets(
          `Telegram file download stream failed: ${formatErrorDetail(error)}`,
          botToken,
        ),
      );
    }
  };
}

function classifyGetFileError(
  error: unknown,
  botToken: string,
): Exclude<DownloadInboundMediaResult, { readonly ok: true }> {
  if (error instanceof GrammyError) {
    if (error.error_code === 400) {
      if (error.description.toLowerCase().includes("file is too big")) {
        return { ok: false, reason: "too_large" };
      }
      return {
        ok: false,
        reason: "permanent_error",
        detail: redactSecrets(error.description || error.message, botToken),
      };
    }
    if (error.error_code === 429 || error.error_code >= 500) {
      return {
        ok: false,
        reason: "transient_error",
        error: sanitizeErrorForRethrow(error, botToken),
      };
    }
    return {
      ok: false,
      reason: "transient_error",
      error: sanitizeErrorForRethrow(error, botToken),
    };
  }
  if (error instanceof HttpError) {
    return {
      ok: false,
      reason: "transient_error",
      error: sanitizeErrorForRethrow(error, botToken),
    };
  }
  return {
    ok: false,
    reason: "transient_error",
    error: sanitizeErrorForRethrow(error, botToken),
  };
}

function classifyDownloadBytesError(
  error: unknown,
  botToken: string,
): Exclude<DownloadInboundMediaResult, { readonly ok: true }> {
  if (error instanceof MediaTooLargeError) {
    return { ok: false, reason: "too_large" };
  }
  if (error instanceof MediaDownloadHttpError) {
    if (error.status === 400 || error.status === 404) {
      return {
        ok: false,
        reason: "permanent_error",
        detail: redactSecrets(error.message, botToken),
      };
    }
    return {
      ok: false,
      reason: "transient_error",
      error: sanitizeErrorForRethrow(error, botToken),
    };
  }
  return {
    ok: false,
    reason: "transient_error",
    error: sanitizeErrorForRethrow(error, botToken),
  };
}

export async function downloadInboundMediaFile(
  params: DownloadInboundMediaParams,
): Promise<DownloadInboundMediaResult> {
  const { api, downloader, descriptor, maxDownloadBytes, botToken, signal } =
    params;

  // Stage 1: pre-getFile declared size guard (avoids unnecessary getFile call).
  if (
    descriptor.declaredFileSize !== undefined &&
    descriptor.declaredFileSize > maxDownloadBytes
  ) {
    return { ok: false, reason: "too_large" };
  }

  // Stage 2: resolve Telegram file_path and verify server-reported file_size.
  let telegramFilePath: string;
  try {
    const file =
      signal !== undefined
        ? await api.getFile(descriptor.fileId, signal as GrammyGetFileSignal)
        : await api.getFile(descriptor.fileId);
    if (file.file_size !== undefined && file.file_size > maxDownloadBytes) {
      return { ok: false, reason: "too_large" };
    }
    if (
      typeof file.file_path !== "string" ||
      file.file_path.trim().length === 0
    ) {
      return {
        ok: false,
        reason: "permanent_error",
        detail: "Telegram getFile response omitted file_path",
      };
    }
    telegramFilePath = file.file_path;
  } catch (error) {
    return classifyGetFileError(error, botToken);
  }

  // Stage 3: stream/download file bytes with hard byte cap.
  try {
    const bytes = await downloader(telegramFilePath, maxDownloadBytes, signal);
    if (bytes.byteLength > maxDownloadBytes) {
      return { ok: false, reason: "too_large" };
    }
    return {
      ok: true,
      bytes,
      telegramFilePath,
    };
  } catch (error) {
    return classifyDownloadBytesError(error, botToken);
  }
}
