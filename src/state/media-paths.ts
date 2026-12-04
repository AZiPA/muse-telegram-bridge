import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "../core/fs-atomic";
import { isPositiveMediaId } from "./media-validate";

const MAX_MEDIA_FILENAME_LENGTH = 64;
const MAX_MEDIA_EXT_LENGTH = 16;
const DEFAULT_FALLBACK_STEM = "media";
const DEFAULT_FALLBACK_EXT = ".bin";
const SAFE_SEGMENT_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const SAFE_EXT_PATTERN = /^\.[A-Za-z0-9]{1,15}$/;
const HAS_ALNUM_PATTERN = /[A-Za-z0-9]/;

function resolveDefaultExt(rawExt: string): string {
  const stripped = rawExt
    .trim()
    .replace(/^\.+/, "")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, MAX_MEDIA_EXT_LENGTH - 1);
  return stripped.length > 0 ? `.${stripped}` : DEFAULT_FALLBACK_EXT;
}

function extractSafeStemAndExt(
  rawName: string | null | undefined,
  fallbackExt: string,
): { readonly stem: string; readonly ext: string } {
  if (typeof rawName !== "string") {
    return { stem: DEFAULT_FALLBACK_STEM, ext: fallbackExt };
  }
  const normalized = rawName.trim().replaceAll("\\", "/").replace(/\/+$/, "");
  if (normalized.length === 0) {
    return { stem: DEFAULT_FALLBACK_STEM, ext: fallbackExt };
  }
  const segments = normalized.split("/");
  const lastSegment = segments[segments.length - 1] ?? "";
  if (lastSegment.length === 0 || /^\.+$/.test(lastSegment)) {
    return { stem: DEFAULT_FALLBACK_STEM, ext: fallbackExt };
  }
  const withoutLeadingDots = lastSegment.replace(/^\.+/, "");
  const cleaned = withoutLeadingDots
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/_+/g, "_");
  if (cleaned.length === 0) {
    return { stem: DEFAULT_FALLBACK_STEM, ext: fallbackExt };
  }

  let rawStem = cleaned;
  let ext = "";
  const lastDot = cleaned.lastIndexOf(".");
  if (lastDot > 0 && lastDot < cleaned.length - 1) {
    const candidateExt = cleaned.slice(lastDot);
    if (SAFE_EXT_PATTERN.test(candidateExt)) {
      rawStem = cleaned.slice(0, lastDot);
      ext = candidateExt;
    }
  }
  const trimmedStem = rawStem.replace(/^[._-]+|[._-]+$/g, "");
  const stem = HAS_ALNUM_PATTERN.test(trimmedStem)
    ? trimmedStem
    : DEFAULT_FALLBACK_STEM;
  return { stem, ext: ext.length > 0 ? ext : fallbackExt };
}

export function sanitizeMediaFilename(
  rawName: string | null | undefined,
  index: number,
  defaultExt: string,
): string {
  const safeIndex =
    typeof index === "number" && Number.isSafeInteger(index) && index >= 1
      ? index
      : 1;
  const prefix = `${String(safeIndex).padStart(2, "0")}-`;
  const fallbackExt = resolveDefaultExt(defaultExt);
  const { stem, ext } = extractSafeStemAndExt(rawName, fallbackExt);
  const maxStemLength = Math.max(
    1,
    MAX_MEDIA_FILENAME_LENGTH - prefix.length - ext.length,
  );
  const sliced = stem.slice(0, maxStemLength);
  const finalStem =
    sliced.replace(/[._-]+$/, "") || sliced.replace(/\.+$/, "") || "m";
  return `${prefix}${finalStem}${ext}`;
}

export function isPathInsideDir(parentDir: string, candidatePath: string): boolean {
  const resolvedParent = path.resolve(parentDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const relative = path.relative(resolvedParent, resolvedCandidate);
  return (
    relative.length > 0 &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

export function isExistingFileInsideDir(
  parentDir: string,
  candidatePath: string,
): boolean {
  if (!isPathInsideDir(parentDir, candidatePath)) return false;
  try {
    const realParent = fs.realpathSync(parentDir);
    const realCandidate = fs.realpathSync(candidatePath);
    if (!isPathInsideDir(realParent, realCandidate)) return false;
    return fs.statSync(realCandidate).isFile();
  } catch {
    return false;
  }
}

export function resolveSafeMediaEntryDir(baseDir: string, numericId: number): string {
  if (!isPositiveMediaId(numericId)) {
    throw new RangeError(`Invalid media entry ID: ${String(numericId)}`);
  }
  const resolvedBase = path.resolve(baseDir);
  const entryDir = path.resolve(resolvedBase, String(numericId));
  if (!isPathInsideDir(resolvedBase, entryDir)) {
    throw new RangeError(`Unsafe media entry path for ID: ${String(numericId)}`);
  }
  return entryDir;
}

export function validateSafeMediaFilenameSegment(filename: string): string {
  if (
    typeof filename !== "string" ||
    filename.length === 0 ||
    filename.length > 255 ||
    filename.includes("..") ||
    !SAFE_SEGMENT_PATTERN.test(filename)
  ) {
    throw new RangeError(`Invalid media filename: ${String(filename)}`);
  }
  return filename;
}

export function writeBinaryFileAtomic(filePath: string, bytes: Uint8Array): void {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("Expected Uint8Array payload for binary write");
  }
  writeFileAtomic(filePath, bytes);
}
