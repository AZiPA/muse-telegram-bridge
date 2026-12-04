import fs from "node:fs";
import path from "node:path";
import type {
  ClearMediaStoresResult,
  MediaPruneLimits,
  MediaPruneResult,
  MediaStoresStats,
  MediaStoreStats,
} from "./media-types";
import { isPositiveMediaId, parseMessageMediaIndexEntry } from "./media-validate";

const POSITIVE_INT_DIR_PATTERN = /^[1-9]\d*$/;
const NUMERIC_JSON_PATTERN = /^[1-9]\d*\.json$/;
const BY_MESSAGE_DIR_NAME = "by-message";
const MANIFEST_FILENAME = "manifest.json";
const BYTES_PER_MB = 1024 * 1024;
const MS_PER_HOUR = 3_600 * 1000;

type MediaStoreName = "inbound" | "outbound";

interface ScannedMediaEntry {
  readonly store: MediaStoreName;
  readonly id: number;
  readonly dirPath: string;
  readonly bytes: number;
  readonly fileCount: number;
  readonly mtimeMs: number;
}

function isErrnoCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

function scanDirectoryRecursive(
  dirPath: string,
  excludeTopManifestFromCount: boolean,
  isTopLevel: boolean,
): { bytes: number; fileCount: number; minMtimeMs: number } | null {
  let dirStat: fs.Stats;
  try {
    dirStat = fs.lstatSync(dirPath);
  } catch (error) {
    if (isErrnoCode(error, "ENOENT")) return null;
    throw error;
  }
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) return null;

  let bytes = 0;
  let fileCount = 0;
  let minMtimeMs = dirStat.mtimeMs;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch (error) {
    if (isErrnoCode(error, "ENOENT")) return null;
    throw error;
  }

  for (const entry of entries) {
    const childPath = path.join(dirPath, entry.name);
    let childStat: fs.Stats;
    try {
      childStat = fs.lstatSync(childPath);
    } catch (error) {
      if (isErrnoCode(error, "ENOENT")) continue;
      throw error;
    }
    if (childStat.isSymbolicLink()) continue;
    if (childStat.isFile()) {
      bytes += childStat.size;
      if (!(excludeTopManifestFromCount && isTopLevel && entry.name === MANIFEST_FILENAME)) {
        fileCount += 1;
      }
      if (childStat.mtimeMs < minMtimeMs) {
        minMtimeMs = childStat.mtimeMs;
      }
    } else if (childStat.isDirectory()) {
      const nested = scanDirectoryRecursive(childPath, false, false);
      if (nested !== null) {
        bytes += nested.bytes;
        fileCount += nested.fileCount;
        if (nested.minMtimeMs < minMtimeMs) {
          minMtimeMs = nested.minMtimeMs;
        }
      }
    }
  }
  return { bytes, fileCount, minMtimeMs };
}

function listStoreEntries(
  storeDir: string,
  store: MediaStoreName,
): ScannedMediaEntry[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(storeDir, { withFileTypes: true });
  } catch (error) {
    if (isErrnoCode(error, "ENOENT")) return [];
    throw error;
  }
  const scanned: ScannedMediaEntry[] = [];
  const excludeManifest = store === "outbound";
  for (const entry of entries) {
    if (!entry.isDirectory() || !POSITIVE_INT_DIR_PATTERN.test(entry.name)) {
      continue;
    }
    const id = Number(entry.name);
    if (!isPositiveMediaId(id)) continue;
    const dirPath = path.resolve(storeDir, entry.name);
    const metrics = scanDirectoryRecursive(dirPath, excludeManifest, true);
    if (metrics === null) continue;
    scanned.push({
      store,
      id,
      dirPath,
      bytes: metrics.bytes,
      fileCount: metrics.fileCount,
      mtimeMs: metrics.minMtimeMs,
    });
  }
  return scanned;
}

function validatePruneLimits(limits: MediaPruneLimits, nowMs: number): void {
  if (
    typeof limits.retentionHours !== "number" ||
    !Number.isFinite(limits.retentionHours) ||
    limits.retentionHours < 0
  ) {
    throw new RangeError(`Invalid retentionHours: ${String(limits.retentionHours)}`);
  }
  if (
    typeof limits.maxStorageMb !== "number" ||
    !Number.isFinite(limits.maxStorageMb) ||
    limits.maxStorageMb < 0
  ) {
    throw new RangeError(`Invalid maxStorageMb: ${String(limits.maxStorageMb)}`);
  }
  if (
    typeof limits.maxEntries !== "number" ||
    !Number.isSafeInteger(limits.maxEntries) ||
    limits.maxEntries < 0
  ) {
    throw new RangeError(`Invalid maxEntries: ${String(limits.maxEntries)}`);
  }
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
    throw new RangeError(`Invalid nowMs: ${String(nowMs)}`);
  }
}

function isExistingDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function pruneOrphanByMessageIndices(mediaDir: string): number {
  const resolvedMediaDir = path.resolve(mediaDir);
  const byMessageDir = path.join(resolvedMediaDir, BY_MESSAGE_DIR_NAME);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(byMessageDir, { withFileTypes: true });
  } catch (error) {
    if (isErrnoCode(error, "ENOENT")) return 0;
    throw error;
  }

  let removed = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !NUMERIC_JSON_PATTERN.test(entry.name)) continue;
    const indexPath = path.join(byMessageDir, entry.name);
    let isOrphan = true;
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(indexPath, "utf8"));
      const record = parseMessageMediaIndexEntry(parsed);
      if (record !== null) {
        const updateDir = path.join(resolvedMediaDir, String(record.update_id));
        if (isExistingDirectory(updateDir)) {
          isOrphan = false;
        }
      }
    } catch {
      isOrphan = true;
    }
    if (isOrphan) {
      try {
        fs.unlinkSync(indexPath);
        removed += 1;
      } catch (error) {
        if (!isErrnoCode(error, "ENOENT")) throw error;
      }
    }
  }
  return removed;
}

function buildStoreStats(
  entries: readonly ScannedMediaEntry[],
  nowMs: number,
): MediaStoreStats {
  let fileCount = 0;
  let totalBytes = 0;
  let oldestMtimeMs: number | null = null;
  for (const entry of entries) {
    fileCount += entry.fileCount;
    totalBytes += entry.bytes;
    if (oldestMtimeMs === null || entry.mtimeMs < oldestMtimeMs) {
      oldestMtimeMs = entry.mtimeMs;
    }
  }
  const oldestAgeSeconds =
    oldestMtimeMs === null
      ? null
      : Math.max(0, Math.floor((nowMs - oldestMtimeMs) / 1000));
  return {
    entryCount: entries.length,
    fileCount,
    totalBytes,
    oldestAgeSeconds,
  };
}

export function pruneMediaStores(
  mediaDir: string,
  sentMediaDir: string,
  limits: MediaPruneLimits,
  nowMs: number = Date.now(),
): MediaPruneResult {
  validatePruneLimits(limits, nowMs);

  const allEntries = [
    ...listStoreEntries(mediaDir, "inbound"),
    ...listStoreEntries(sentMediaDir, "outbound"),
  ];
  allEntries.sort((a, b) => {
    if (a.mtimeMs !== b.mtimeMs) return a.mtimeMs - b.mtimeMs;
    if (a.id !== b.id) return a.id - b.id;
    return a.store.localeCompare(b.store);
  });

  const cutoffMs = nowMs - limits.retentionHours * MS_PER_HOUR;
  const maxBytes = limits.maxStorageMb * BYTES_PER_MB;

  let removedInboundEntries = 0;
  let removedOutboundEntries = 0;
  let freedBytes = 0;

  const evictEntry = (entry: ScannedMediaEntry): void => {
    fs.rmSync(entry.dirPath, { recursive: true, force: true });
    freedBytes += entry.bytes;
    if (entry.store === "inbound") {
      removedInboundEntries += 1;
    } else {
      removedOutboundEntries += 1;
    }
  };

  const remaining: ScannedMediaEntry[] = [];
  for (const entry of allEntries) {
    if (entry.mtimeMs < cutoffMs) {
      evictEntry(entry);
    } else {
      remaining.push(entry);
    }
  }

  let remainingCount = remaining.length;
  let remainingBytes = 0;
  for (const entry of remaining) {
    remainingBytes += entry.bytes;
  }

  for (const entry of remaining) {
    if (remainingCount <= limits.maxEntries && remainingBytes <= maxBytes) {
      break;
    }
    evictEntry(entry);
    remainingCount -= 1;
    remainingBytes -= entry.bytes;
  }

  const removedOrphanIndices = pruneOrphanByMessageIndices(mediaDir);

  return {
    removedInboundEntries,
    removedOutboundEntries,
    removedEntries: removedInboundEntries + removedOutboundEntries,
    removedOrphanIndices,
    freedBytes,
  };
}

export function readMediaStoresStats(
  mediaDir: string,
  sentMediaDir: string,
  nowMs: number = Date.now(),
): MediaStoresStats {
  const inboundEntries = listStoreEntries(mediaDir, "inbound");
  const outboundEntries = listStoreEntries(sentMediaDir, "outbound");
  const inbound = buildStoreStats(inboundEntries, nowMs);
  const outbound = buildStoreStats(outboundEntries, nowMs);
  const oldestAgeSeconds =
    inbound.oldestAgeSeconds === null && outbound.oldestAgeSeconds === null
      ? null
      : Math.max(inbound.oldestAgeSeconds ?? 0, outbound.oldestAgeSeconds ?? 0);

  return {
    inbound,
    outbound,
    entryCount: inbound.entryCount + outbound.entryCount,
    fileCount: inbound.fileCount + outbound.fileCount,
    totalBytes: inbound.totalBytes + outbound.totalBytes,
    oldestAgeSeconds,
  };
}

export function clearMediaStores(
  mediaDir: string,
  sentMediaDir: string,
): ClearMediaStoresResult {
  const allEntries = [
    ...listStoreEntries(mediaDir, "inbound"),
    ...listStoreEntries(sentMediaDir, "outbound"),
  ];
  let removedEntries = 0;
  let freedBytes = 0;

  for (const entry of allEntries) {
    fs.rmSync(entry.dirPath, { recursive: true, force: true });
    removedEntries += 1;
    freedBytes += entry.bytes;
  }

  const byMessageDir = path.join(path.resolve(mediaDir), BY_MESSAGE_DIR_NAME);
  try {
    const indexEntries = fs.readdirSync(byMessageDir, { withFileTypes: true });
    for (const entry of indexEntries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      try {
        fs.unlinkSync(path.join(byMessageDir, entry.name));
      } catch (error) {
        if (!isErrnoCode(error, "ENOENT")) throw error;
      }
    }
  } catch (error) {
    if (!isErrnoCode(error, "ENOENT")) throw error;
  }

  return { removedEntries, freedBytes };
}
