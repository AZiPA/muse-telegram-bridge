import fs from "node:fs";
import { writeFileAtomic } from "../core/fs-atomic";

const SECONDS_PER_DAY = 86_400;

function parseUnixTimestamp(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    const floored = Math.floor(value);
    return Number.isSafeInteger(floored) ? floored : 0;
  }
  return 0;
}

export function readLastUpdateAt(filePath: string): number {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    return 0;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "number") {
      return parseUnixTimestamp(parsed);
    }
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      return parseUnixTimestamp(
        record.last_update_at ?? record.lastUpdateAt ?? record.ts,
      );
    }
  } catch {
    return 0;
  }
  return 0;
}

export function writeLastUpdateAt(filePath: string, unixSeconds: number): void {
  if (!Number.isFinite(unixSeconds) || unixSeconds < 0) {
    throw new RangeError(`Invalid unix timestamp: ${String(unixSeconds)}`);
  }
  const normalized = Math.floor(unixSeconds);
  writeFileAtomic(filePath, `${JSON.stringify({ last_update_at: normalized })}\n`);
}

export function isIdleResetDue(
  lastUpdateAt: number,
  nowSeconds: number,
  idleResetDays: number,
): boolean {
  return (
    lastUpdateAt > 0 && nowSeconds - lastUpdateAt > idleResetDays * SECONDS_PER_DAY
  );
}
