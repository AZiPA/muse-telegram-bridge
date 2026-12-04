import { writeFileAtomic } from "../core/fs-atomic";
import type { StatePaths } from "../core/paths";
import { DEFAULT_RUNTIME_CONFIG } from "./defaults";
import { loadConfigOverrides } from "./load-runtime";
import { isLockoutConfig, LOCKOUT_ERROR_REASON } from "./lockout";
import { isConfigKey, validateConfigValue } from "./schema";
import type {
  ConfigKey,
  ConfigOverrides,
  ConfigSaveResult,
  RuntimeConfig,
  SaveConfigOptions,
} from "./types";

type ConfigFilePaths = Pick<StatePaths, "configOverridesFile" | "configSnapshotFile">;

function writeConfigFiles(
  paths: ConfigFilePaths,
  overrides: ConfigOverrides,
  config: RuntimeConfig,
): void {
  writeFileAtomic(paths.configOverridesFile, `${JSON.stringify(overrides, null, 2)}\n`);
  writeFileAtomic(paths.configSnapshotFile, `${JSON.stringify(config, null, 2)}\n`);
}

function saveValidatedOverrides(
  paths: ConfigFilePaths,
  overrides: ConfigOverrides,
  options?: SaveConfigOptions,
): ConfigSaveResult {
  const config: RuntimeConfig = { ...DEFAULT_RUNTIME_CONFIG, ...overrides };
  if (!options?.force && isLockoutConfig(config)) {
    return { ok: false, error: "lockout_blocked", reason: LOCKOUT_ERROR_REASON };
  }
  writeConfigFiles(paths, overrides, config);
  return { ok: true, config, overrides };
}

export function saveConfigOverride<K extends ConfigKey>(
  paths: ConfigFilePaths,
  key: K,
  value: unknown,
  options?: SaveConfigOptions,
): ConfigSaveResult {
  const validation = validateConfigValue(key, value);
  if (!validation.ok) return validation;
  const next: Record<string, unknown> = { ...loadConfigOverrides(paths.configOverridesFile) };
  if (validation.value === DEFAULT_RUNTIME_CONFIG[key]) {
    delete next[key];
  } else {
    next[key] = validation.value;
  }
  return saveValidatedOverrides(paths, next as ConfigOverrides, options);
}

export function resetConfigKey(
  paths: ConfigFilePaths,
  key: ConfigKey,
  options?: SaveConfigOptions,
): ConfigSaveResult {
  if (!isConfigKey(key)) {
    return { ok: false, error: "unknown_key", reason: `Unknown key: ${String(key)}` };
  }
  const next: Record<string, unknown> = { ...loadConfigOverrides(paths.configOverridesFile) };
  delete next[key];
  return saveValidatedOverrides(paths, next as ConfigOverrides, options);
}

export function resetAllConfig(paths: ConfigFilePaths): RuntimeConfig {
  const config: RuntimeConfig = { ...DEFAULT_RUNTIME_CONFIG };
  writeConfigFiles(paths, {}, config);
  return config;
}
