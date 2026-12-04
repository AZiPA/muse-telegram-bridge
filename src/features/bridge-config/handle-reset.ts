import { DEFAULT_RUNTIME_CONFIG } from "../../config/defaults";
import { isLockoutConfig } from "../../config/lockout";
import { resetAllConfig, resetConfigKey } from "../../config/save-runtime";
import { isConfigKey } from "../../config/schema";
import type { BridgeCommandContext } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import type { LocaleCode } from "../../i18n/types";

export async function handleConfigReset(
  commandCtx: BridgeCommandContext,
  target: string,
  force: boolean,
): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  if (target.toLowerCase() === "all") {
    resetAllConfig(deps.paths);
    await reply(
      translateMessage(DEFAULT_RUNTIME_CONFIG.locale, "cmd.config.resetAllSuccess"),
    );
    return;
  }
  if (!isConfigKey(target)) {
    await reply(translateMessage(locale, "error.unknownConfigKey", { key: target }));
    return;
  }
  const saved = resetConfigKey(deps.paths, target, { force });
  if (!saved.ok) {
    const errorKey =
      saved.error === "lockout_blocked" ? "error.lockout" : "error.invalidConfigValue";
    await reply(
      translateMessage(locale, errorKey, { key: target, reason: saved.reason }),
    );
    return;
  }
  const replyLocale: LocaleCode = target === "locale" ? saved.config.locale : locale;
  const base = translateMessage(replyLocale, "cmd.config.resetKeySuccess", {
    key: target,
    value: String(saved.config[target]),
  });
  const text = isLockoutConfig(saved.config)
    ? `${base}\n${translateMessage(replyLocale, "error.lockoutForced")}`
    : base;
  await reply(text);
  if (
    target === "daemonDesired" &&
    saved.config.daemonDesired === false &&
    deps.mode === "daemon"
  ) {
    deps.requestDaemonStop();
  }
}
