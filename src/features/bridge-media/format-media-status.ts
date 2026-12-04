import type { RuntimeConfig } from "../../config/types";
import { translateMessage } from "../../i18n/translate";
import type { LocaleCode } from "../../i18n/types";
import type { MediaStoresStats } from "../../state/media-types";

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 * 1024 * 1024;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < BYTES_PER_KB) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < BYTES_PER_MB) {
    return `${(bytes / BYTES_PER_KB).toFixed(1)} KB`;
  }
  if (bytes < BYTES_PER_GB) {
    return `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
  }
  return `${(bytes / BYTES_PER_GB).toFixed(1)} GB`;
}

export function formatOldestAge(
  ageSeconds: number | null,
  locale: LocaleCode,
): string {
  if (ageSeconds === null || !Number.isFinite(ageSeconds)) {
    return translateMessage(locale, "state.none");
  }
  const safeSeconds = Math.max(0, Math.floor(ageSeconds));
  if (safeSeconds < SECONDS_PER_MINUTE) {
    return `${safeSeconds}s`;
  }
  if (safeSeconds < SECONDS_PER_HOUR) {
    return `${Math.floor(safeSeconds / SECONDS_PER_MINUTE)}m`;
  }
  if (safeSeconds < SECONDS_PER_DAY) {
    return `${Math.floor(safeSeconds / SECONDS_PER_HOUR)}h`;
  }
  return `${Math.floor(safeSeconds / SECONDS_PER_DAY)}d`;
}

export function formatMediaStatus(
  locale: LocaleCode,
  config: Pick<
    RuntimeConfig,
    | "mediaEnabled"
    | "fileButtonEnabled"
    | "mediaMaxStorageMb"
    | "mediaRetentionHours"
    | "mediaMaxEntries"
  >,
  stats: MediaStoresStats,
): string {
  const mediaEnabled = translateMessage(
    locale,
    config.mediaEnabled ? "state.enabled" : "state.disabled",
  );
  const fileButtonEnabled = translateMessage(
    locale,
    config.fileButtonEnabled ? "state.enabled" : "state.disabled",
  );
  return translateMessage(locale, "cmd.media.status", {
    mediaEnabled,
    fileButtonEnabled,
    inboundEntries: stats.inbound.entryCount,
    inboundFiles: stats.inbound.fileCount,
    inboundSize: formatByteSize(stats.inbound.totalBytes),
    outboundEntries: stats.outbound.entryCount,
    outboundFiles: stats.outbound.fileCount,
    outboundSize: formatByteSize(stats.outbound.totalBytes),
    totalSize: formatByteSize(stats.totalBytes),
    maxMb: config.mediaMaxStorageMb,
    totalEntries: stats.entryCount,
    maxEntries: config.mediaMaxEntries,
    hours: config.mediaRetentionHours,
    oldestAge: formatOldestAge(stats.oldestAgeSeconds, locale),
  });
}
