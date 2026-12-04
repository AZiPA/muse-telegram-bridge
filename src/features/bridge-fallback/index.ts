import { isLockoutConfig } from "../../config/lockout";
import { saveConfigOverride } from "../../config/save-runtime";
import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";

interface ParsedFallbackArgs {
  readonly enabled: boolean;
  readonly force: boolean;
}

function parseFallbackArgs(args: readonly string[]): ParsedFallbackArgs | null {
  if (args.length < 1 || args.length > 2) return null;
  const rawValue = args[0]?.toLowerCase();
  const forceFlag = args[1];
  if (forceFlag !== undefined && forceFlag !== "--force") return null;
  if (rawValue === "on" || rawValue === "true") {
    return { enabled: true, force: forceFlag === "--force" };
  }
  if (rawValue === "off" || rawValue === "false") {
    return { enabled: false, force: forceFlag === "--force" };
  }
  return null;
}

async function handleBridgeFallback(commandCtx: BridgeCommandContext): Promise<void> {
  const { args, locale, deps, reply } = commandCtx;
  const parsed = parseFallbackArgs(args);
  if (!parsed) {
    await reply(
      translateMessage(locale, "error.invalidArgs", {
        usage: translateMessage(locale, "cmd.fallback.usage"),
      }),
    );
    return;
  }
  const result = saveConfigOverride(deps.paths, "fallbackEnabled", parsed.enabled, {
    force: parsed.force,
  });
  if (!result.ok) {
    const errorKey =
      result.error === "lockout_blocked" ? "error.lockout" : "error.invalidConfigValue";
    await reply(
      translateMessage(locale, errorKey, {
        key: "fallbackEnabled",
        reason: result.reason,
      }),
    );
    return;
  }
  const state = translateMessage(
    locale,
    parsed.enabled ? "state.enabled" : "state.disabled",
  );
  const base = translateMessage(locale, "cmd.fallback.updated", { state });
  const text = isLockoutConfig(result.config)
    ? `${base}\n${translateMessage(locale, "error.lockoutForced")}`
    : base;
  await reply(text);
}

export const bridgeFallbackFeature: BridgeFeature = {
  name: "bridge-fallback",
  order: 135,
  commands: [
    {
      name: "fallback",
      usageKey: "cmd.fallback.usage",
      descriptionKey: "cmd.fallback.desc",
      handle: handleBridgeFallback,
    },
  ],
};
