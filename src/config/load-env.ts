import fs from "node:fs";
import type { BridgeEnv } from "./types";

const STRICT_INTEGER_PATTERN = /^-?\d+$/;

function parseStrictInteger(raw: string | undefined): number | null {
  if (raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  if (!STRICT_INTEGER_PATTERN.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function stripMatchingQuotes(value: string): string {
  if (value.length < 2) {
    return value;
  }
  const first = value[0];
  const last = value[value.length - 1];
  if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
    return value.slice(1, -1);
  }
  return value;
}

function parseEnvContent(content: string): Map<string, string> {
  const entries = new Map<string, string>();
  const cleaned = content.replace(/^\uFEFF/, "");
  for (const line of cleaned.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim();
    const rawValue = trimmed.slice(eqIndex + 1).trim();
    entries.set(key, stripMatchingQuotes(rawValue));
  }
  return entries;
}

export function loadBridgeEnv(envFilePath: string): BridgeEnv | null {
  let content: string;
  try {
    content = fs.readFileSync(envFilePath, "utf8");
  } catch {
    return null;
  }
  const values = parseEnvContent(content);
  const botToken = values.get("TELEGRAM_BOT_TOKEN")?.trim() ?? "";
  const allowedUserId = parseStrictInteger(values.get("ALLOWED_TELEGRAM_USER_ID"));
  if (!botToken || allowedUserId === null) {
    return null;
  }
  const rawChatId = values.get("ALLOWED_CHAT_ID");
  const allowedChatId =
    rawChatId === undefined || rawChatId.trim() === ""
      ? allowedUserId
      : parseStrictInteger(rawChatId);
  if (allowedChatId === null) {
    return null;
  }
  return { botToken, allowedUserId, allowedChatId };
}
