const TELEGRAM_API_URL_PATTERN =
  /https?:\/\/api\.telegram\.org\/(?:file\/)?bot[^\s"'\])}]*/gi;

const TELEGRAM_BOT_TOKEN_PATTERN = /\bbot\d+:[A-Za-z0-9_-]+/g;

export function redactSecrets(input: string, token?: string): string {
  let sanitized = input.replace(
    TELEGRAM_API_URL_PATTERN,
    "[REDACTED_TELEGRAM_URL]",
  );
  sanitized = sanitized.replace(TELEGRAM_BOT_TOKEN_PATTERN, "bot[REDACTED]");
  if (token && token.length > 0) {
    sanitized = sanitized.split(token).join("[REDACTED]");
  }
  return sanitized;
}
