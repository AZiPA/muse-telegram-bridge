import { redactSecrets } from "./redact";
import { nowIsoUtc } from "./time";

function formatErrorDetail(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function logError(
  scope: string,
  message: string,
  error?: unknown,
  token?: string,
): void {
  const detail = error === undefined ? "" : `: ${formatErrorDetail(error)}`;
  const rawLine = `[${nowIsoUtc()}] [${scope}] ${message}${detail}`;
  process.stderr.write(`${redactSecrets(rawLine, token)}\n`);
}
