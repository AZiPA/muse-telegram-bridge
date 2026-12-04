import type { LocaleCode } from "../../i18n/types";
import { translateMessage } from "../../i18n/translate";
import type { QueueDetails } from "../../state/queue-details";

function buildQueueLines(locale: LocaleCode, details: QueueDetails): string[] {
  const none = translateMessage(locale, "state.none");
  const lines = [
    translateMessage(locale, "cmd.queue.header", {
      inboxCount: details.inbox.length,
      claimsCount: details.claims.length,
      deadCount: details.dead.length,
    }),
  ];
  if (details.inbox.length > 0) {
    lines.push(translateMessage(locale, "cmd.queue.inboxSection"));
    for (const item of details.inbox) {
      const key = item.claimed ? "cmd.queue.inboxItemClaimed" : "cmd.queue.inboxItem";
      lines.push(
        translateMessage(locale, key, {
          updateId: item.updateId,
          ageSeconds: item.ageSeconds,
          preview: item.preview || none,
        }),
      );
    }
  }
  if (details.claims.length > 0) {
    lines.push(translateMessage(locale, "cmd.queue.claimsSection"));
    for (const claim of details.claims) {
      const attempts = claim.attempts ?? "?";
      lines.push(
        claim.expired
          ? translateMessage(locale, "cmd.queue.claimItemExpired", { updateId: claim.updateId, attempts })
          : translateMessage(locale, "cmd.queue.claimItem", {
              updateId: claim.updateId,
              attempts,
              remainingSeconds: claim.remainingSeconds ?? "?",
            }),
      );
    }
  }
  if (details.dead.length > 0) {
    lines.push(translateMessage(locale, "cmd.queue.deadSection"));
    for (const item of details.dead) {
      lines.push(
        translateMessage(locale, "cmd.queue.deadItem", {
          updateId: item.updateId,
          ageSeconds: item.ageSeconds,
          preview: item.preview || none,
        }),
      );
    }
  }
  return lines;
}

export function formatQueueSummary(
  locale: LocaleCode,
  details: QueueDetails,
  maxChunkLength: number,
  measureLength: (candidate: string) => number = (candidate) => candidate.length,
): string {
  if (details.inbox.length === 0 && details.claims.length === 0 && details.dead.length === 0) {
    return translateMessage(locale, "cmd.queue.empty");
  }
  const lines = buildQueueLines(locale, details);
  const full = lines.join("\n");
  if (measureLength(full) <= maxChunkLength) return full;
  const marker = translateMessage(locale, "cmd.queue.truncated");
  const kept: string[] = [];
  for (const line of lines) {
    const candidate = `${[...kept, line].join("\n")}\n${marker}`;
    if (measureLength(candidate) > maxChunkLength) break;
    kept.push(line);
  }
  return kept.length > 0 ? `${kept.join("\n")}\n${marker}` : marker.slice(0, maxChunkLength);
}
