import { isLockoutConfig } from "../../config/lockout";
import { parseConfigInput } from "../../config/parse-input";
import { saveConfigOverride } from "../../config/save-runtime";
import { isConfigKey } from "../../config/schema";
import type { BridgeCommandContext } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import type { LocaleCode } from "../../i18n/types";

export async function handleConfigSet(
  commandCtx: BridgeCommandContext,
  rawKey: string,
  rawValue: string,
  force: boolean,
): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  if (!isConfigKey(rawKey)) {
    await reply(translateMessage(locale, "error.unknownConfigKey", { key: rawKey }));
    return;
  }
  const parsed = parseConfigInput(rawKey, rawValue);
  if (!parsed.ok) {
    await reply(
      translateMessage(locale, "error.invalidConfigValue", {
        key: rawKey,
        reason: parsed.reason,
      }),
    );
    return;
  }
  const saved = saveConfigOverride(deps.paths, rawKey, parsed.value, { force });
  if (!saved.ok) {
    const errorKey =
      saved.error === "lockout_blocked" ? "error.lockout" : "error.invalidConfigValue";
    await reply(
      translateMessage(locale, errorKey, { key: rawKey, reason: saved.reason }),
    );
    return;
  }
  const replyLocale: LocaleCode = rawKey === "locale" ? saved.config.locale : locale;
  const base = translateMessage(replyLocale, "cmd.config.setSuccess", {
    key: rawKey,
    value: String(saved.config[rawKey]),
  });
  const text = isLockoutConfig(saved.config)
    ? `${base}\n${translateMessage(replyLocale, "error.lockoutForced")}`
    : base;
  await reply(text);
  if (
    rawKey === "daemonDesired" &&
    saved.config.daemonDesired === false &&
    deps.mode === "daemon"
  ) {
    deps.requestDaemonStop();
  }
}
