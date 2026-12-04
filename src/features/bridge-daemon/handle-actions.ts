import fs from "node:fs";
import { isLockoutConfig } from "../../config/lockout";
import { saveConfigOverride } from "../../config/save-runtime";
import type { BridgeCommandContext } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";

function deleteWakeFileIfPresent(wakeFile: string): void {
  try {
    fs.unlinkSync(wakeFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}

export async function handleDaemonStop(
  commandCtx: BridgeCommandContext,
  force: boolean,
): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  const result = saveConfigOverride(deps.paths, "daemonDesired", false, { force });
  if (!result.ok) {
    const key =
      result.error === "lockout_blocked" ? "error.lockout" : "error.invalidConfigValue";
    await reply(
      translateMessage(locale, key, { key: "daemonDesired", reason: result.reason }),
    );
    return;
  }
  const base = translateMessage(locale, "cmd.daemon.stopped");
  const text = isLockoutConfig(result.config)
    ? `${base}\n${translateMessage(locale, "error.lockoutForced")}`
    : base;
  await reply(text);
  if (deps.mode === "daemon") {
    deps.requestDaemonStop();
  }
}

export async function handleDaemonStart(
  commandCtx: BridgeCommandContext,
): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  saveConfigOverride(deps.paths, "daemonDesired", true);
  deleteWakeFileIfPresent(deps.paths.daemonWakeFile);
  const messageKey =
    deps.mode === "daemon" ? "cmd.daemon.alreadyRunning" : "cmd.daemon.started";
  await reply(translateMessage(locale, messageKey));
}
