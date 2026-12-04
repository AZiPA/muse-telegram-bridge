import type { RuntimeConfig } from "./types";

export const LOCKOUT_ERROR_REASON =
  "Disabling both fallbackEnabled and daemonDesired is blocked without force.";

export function isLockoutConfig(config: RuntimeConfig): boolean {
  return !config.fallbackEnabled && !config.daemonDesired;
}
