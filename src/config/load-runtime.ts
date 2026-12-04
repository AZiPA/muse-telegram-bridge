import fs from "node:fs";
import { logError } from "../core/logger";
import { DEFAULT_RUNTIME_CONFIG } from "./defaults";
import { isConfigKey, validateConfigValue } from "./schema";
import type { ConfigOverrides, RuntimeConfig } from "./types";

function parseOverridesObject(
  overridesPath: string,
): Record<string, unknown> | null {
  let raw: string;
  try {
    raw = fs.readFileSync(overridesPath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      logError("config", `Failed to read ${overridesPath}`, error);
    }
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      logError("config", `Ignoring non-object JSON in ${overridesPath}`);
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    logError("config", `Corrupt JSON in ${overridesPath}; using defaults`, error);
    return null;
  }
}

export function loadConfigOverrides(overridesPath: string): ConfigOverrides {
  const parsed = parseOverridesObject(overridesPath);
  if (!parsed) {
    return {};
  }
  const validated: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!isConfigKey(key)) {
      logError("config", `Ignoring unknown config override key "${key}"`);
      continue;
    }
    const result = validateConfigValue(key, value);
    if (!result.ok) {
      logError("config", `Ignoring invalid override for "${key}": ${result.reason}`);
      continue;
    }
    validated[key] = result.value;
  }
  return validated as ConfigOverrides;
}

export function resolveRuntimeConfig(overridesPath: string): RuntimeConfig {
  return {
    ...DEFAULT_RUNTIME_CONFIG,
    ...loadConfigOverrides(overridesPath),
  };
}
