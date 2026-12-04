import { CONFIG_SCHEMA, isConfigKey } from "./schema-meta";
import type { ConfigKey, ConfigValidationResult, RuntimeConfig } from "./types";
import { validateConfigValue } from "./validate-value";

const TRUE_LITERALS = new Set(["true", "on", "1"]);
const FALSE_LITERALS = new Set(["false", "off", "0"]);
const STRICT_INTEGER_PATTERN = /^-?\d+$/;

export function parseConfigInput<K extends ConfigKey>(
  key: K,
  rawInput: string,
): ConfigValidationResult<RuntimeConfig[K]> {
  if (!isConfigKey(key)) {
    return { ok: false, error: "unknown_key", reason: `Unknown key: ${String(key)}` };
  }
  const meta = CONFIG_SCHEMA[key];
  const trimmed = rawInput.trim();
  if (meta.kind === "enum") {
    return validateConfigValue(key, trimmed.toLowerCase());
  }
  if (meta.kind === "boolean") {
    const normalized = trimmed.toLowerCase();
    if (TRUE_LITERALS.has(normalized)) return validateConfigValue(key, true);
    if (FALSE_LITERALS.has(normalized)) return validateConfigValue(key, false);
    return {
      ok: false,
      error: "invalid_type",
      reason: "Expected true/false/on/off/1/0.",
    };
  }
  if (!STRICT_INTEGER_PATTERN.test(trimmed)) {
    return { ok: false, error: "invalid_type", reason: "Expected an integer." };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    return { ok: false, error: "out_of_range", reason: "Integer out of safe range." };
  }
  return validateConfigValue(key, parsed);
}
