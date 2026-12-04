import fs from "node:fs";
import { writeFileAtomic } from "../core/fs-atomic";

const NON_NEGATIVE_INT_PATTERN = /^\d+$/;

export function readOffset(offsetFile: string): number {
  let raw: string;
  try {
    raw = fs.readFileSync(offsetFile, "utf8");
  } catch {
    return 0;
  }
  const trimmed = raw.trim();
  if (!NON_NEGATIVE_INT_PATTERN.test(trimmed)) {
    return 0;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export function writeOffset(offsetFile: string, offset: number): void {
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError(`Invalid offset value: ${String(offset)}`);
  }
  writeFileAtomic(offsetFile, `${offset}\n`);
}
