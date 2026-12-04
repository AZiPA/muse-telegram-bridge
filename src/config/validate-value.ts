import type { LocaleCode } from "../i18n/types";
import { CONFIG_SCHEMA, isConfigKey } from "./schema-meta";
import type { ConfigKey, ConfigValidationResult, RuntimeConfig } from "./types";

export function validateConfigValue<K extends ConfigKey>(
  key: K,
  rawValue: unknown,
): ConfigValidationResult<RuntimeConfig[K]> {
  if (!isConfigKey(key)) {
    return { ok: false, error: "unknown_key", reason: `Unknown key: ${String(key)}` };
  }
  const meta = CONFIG_SCHEMA[key];
  if (meta.kind === "enum") {
    if (typeof rawValue !== "string") {
      return { ok: false, error: "invalid_type", reason: "Expected a string." };
    }
    if (!meta.allowed.includes(rawValue as LocaleCode)) {
      return {
        ok: false,
        error: "out_of_range",
        reason: `Expected one of: ${meta.allowed.join(", ")}.`,
      };
    }
    return { ok: true, value: rawValue as RuntimeConfig[K] };
  }
  if (meta.kind === "boolean") {
    if (typeof rawValue !== "boolean") {
      return { ok: false, error: "invalid_type", reason: "Expected a boolean." };
    }
    return { ok: true, value: rawValue as RuntimeConfig[K] };
  }
  if (typeof rawValue !== "number" || !Number.isInteger(rawValue)) {
    return { ok: false, error: "invalid_type", reason: "Expected an integer." };
  }
  if (rawValue < meta.min || rawValue > meta.max) {
    return {
      ok: false,
      error: "out_of_range",
      reason: `Expected integer between ${meta.min} and ${meta.max}.`,
    };
  }
  return { ok: true, value: rawValue as RuntimeConfig[K] };
}
