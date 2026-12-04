import fs from "node:fs";
import { writeFileAtomic } from "../core/fs-atomic";
import { nowUnixSeconds } from "../core/time";
import type { BotInfoCache, UserFromGetMe } from "./types";

const DIGITS_ONLY_PATTERN = /^\d+$/;

function deleteInvalidCache(cacheFile: string): void {
  try {
    fs.unlinkSync(cacheFile);
  } catch {
    // Ignore missing or already-removed cache files.
  }
}

function isValidBotInfo(value: unknown, expectedBotId: number): value is UserFromGetMe {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const info = value as Record<string, unknown>;
  return (
    info.id === expectedBotId &&
    info.is_bot === true &&
    typeof info.first_name === "string" &&
    info.first_name.length > 0 &&
    (info.username === undefined || typeof info.username === "string")
  );
}

function parseCachedBotInfo(raw: string, expectedBotId: number): UserFromGetMe | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const cache = parsed as Record<string, unknown>;
  const validTs =
    typeof cache.cachedAt === "number" && Number.isFinite(cache.cachedAt) && cache.cachedAt >= 0;
  return cache.botId === expectedBotId && validTs && isValidBotInfo(cache.botInfo, expectedBotId)
    ? cache.botInfo
    : null;
}

export function extractBotIdFromToken(token: string): number | null {
  const colonIndex = token.indexOf(":");
  if (colonIndex <= 0 || colonIndex >= token.length - 1) return null;
  const prefix = token.slice(0, colonIndex);
  if (!DIGITS_ONLY_PATTERN.test(prefix)) return null;
  const botId = Number(prefix);
  return Number.isSafeInteger(botId) && botId > 0 ? botId : null;
}

export function readCachedBotInfo(cacheFile: string, expectedBotId: number): UserFromGetMe | null {
  if (!Number.isSafeInteger(expectedBotId) || expectedBotId <= 0) return null;
  let raw: string;
  try {
    raw = fs.readFileSync(cacheFile, "utf8");
  } catch {
    return null;
  }
  const cached = parseCachedBotInfo(raw, expectedBotId);
  if (cached !== null) return cached;
  deleteInvalidCache(cacheFile);
  return null;
}

export function writeCachedBotInfo(
  cacheFile: string,
  botId: number,
  botInfo: UserFromGetMe,
  cachedAt: number = nowUnixSeconds(),
): void {
  if (!Number.isSafeInteger(botId) || botId <= 0) {
    throw new RangeError(`Invalid bot ID: ${String(botId)}`);
  }
  const payload: BotInfoCache = { botId, botInfo, cachedAt };
  writeFileAtomic(cacheFile, `${JSON.stringify(payload, null, 2)}\n`);
}
