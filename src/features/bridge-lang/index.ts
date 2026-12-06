import { saveConfigOverride } from "../../config/save-runtime";
import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import type { LocaleCode } from "../../i18n/types";

function parseLocaleArg(args: readonly string[]): LocaleCode | null {
  if (args.length !== 1) return null;
  const candidate = args[0]?.trim().toLowerCase();
  return candidate === "en" || candidate === "fa" ? candidate : null;
}

async function handleBridgeLang(commandCtx: BridgeCommandContext): Promise<void> {
  const { args, locale, deps, reply } = commandCtx;
  const nextLocale = parseLocaleArg(args);
  if (!nextLocale) {
    await reply(
      translateMessage(locale, "error.invalidArgs", {
        usage: translateMessage(locale, "cmd.lang.usage"),
      }),
    );
    return;
  }
  const result = saveConfigOverride(deps.paths, "locale", nextLocale);
  if (!result.ok) {
    const errorKey =
      result.error === "lockout_blocked" ? "error.lockout" : "error.invalidConfigValue";
    await reply(
      translateMessage(locale, errorKey, { key: "locale", reason: result.reason }),
    );
    return;
  }
  await reply(translateMessage(nextLocale, "cmd.lang.updated", { locale: nextLocale }));
}

export const bridgeLangFeature: BridgeFeature = {
  name: "bridge-lang",
  order: 140,
  commands: [
    {
      name: "lang",
      usageKey: "cmd.lang.usage",
      descriptionKey: "cmd.lang.desc",
      handle: handleBridgeLang,
    },
  ],
};
