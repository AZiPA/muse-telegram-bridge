import type { BridgeStatePaths } from "../core/paths";
import { isIdleResetDue, readLastUpdateAt } from "../state/last-update";
import { readOffset } from "../state/offset";

export interface PollOffsetPlan {
  readonly fetchOffset: number | undefined;
  readonly initialOffset: number;
}

export function resolvePollOffset(
  paths: Pick<BridgeStatePaths, "offsetFile" | "lastUpdateFile">,
  idleResetDays: number,
  nowSeconds: number,
): PollOffsetPlan {
  const lastUpdateAt = readLastUpdateAt(paths.lastUpdateFile);
  if (isIdleResetDue(lastUpdateAt, nowSeconds, idleResetDays)) {
    return { fetchOffset: undefined, initialOffset: 0 };
  }
  const offset = readOffset(paths.offsetFile);
  return { fetchOffset: offset, initialOffset: offset };
}
