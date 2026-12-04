import type { RuntimeConfig } from "../../config/types";
import type { BridgeMode } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import type { LocaleCode } from "../../i18n/types";
import type { DaemonStatusSnapshot, QueueSnapshot } from "../../state/types";

function formatDaemonHeartbeat(
  locale: LocaleCode,
  daemon: DaemonStatusSnapshot,
  staleThresholdSeconds: number,
  nowSeconds: number,
): string {
  if (daemon.heartbeatAt === null) {
    const stateKey = daemon.pid === null ? "state.stopped" : "state.stale";
    return translateMessage(locale, stateKey);
  }
  const ageSeconds = Math.max(0, nowSeconds - daemon.heartbeatAt);
  const isStale = ageSeconds > staleThresholdSeconds;
  const state = translateMessage(locale, isStale ? "state.stale" : "state.running");
  return translateMessage(locale, "cmd.status.heartbeatAge", {
    ageSeconds,
    state,
  });
}

export function formatBridgeStatus(
  locale: LocaleCode,
  mode: BridgeMode,
  config: RuntimeConfig,
  daemon: DaemonStatusSnapshot,
  queue: QueueSnapshot,
  nowSeconds: number,
): string {
  const daemonDesired = translateMessage(
    locale,
    config.daemonDesired ? "state.enabled" : "state.disabled",
  );
  const fallbackEnabled = translateMessage(
    locale,
    config.fallbackEnabled ? "state.enabled" : "state.disabled",
  );
  const daemonPid =
    daemon.pid === null ? translateMessage(locale, "state.none") : String(daemon.pid);
  const daemonHeartbeat = formatDaemonHeartbeat(
    locale,
    daemon,
    config.daemonStaleHeartbeatSeconds,
    nowSeconds,
  );
  return translateMessage(locale, "cmd.status.reply", {
    mode,
    locale: config.locale,
    daemonDesired,
    fallbackEnabled,
    daemonPid,
    daemonHeartbeat,
    inboxCount: queue.inboxCount,
    claimsCount: queue.claimsCount,
    deadCount: queue.deadCount,
  });
}
