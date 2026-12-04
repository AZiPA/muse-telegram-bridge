import fs from "node:fs";
import { resolveRuntimeConfig } from "../config/load-runtime";
import type { RuntimeConfig } from "../config/types";
import { writeFileAtomic } from "../core/fs-atomic";
import type { BridgeStatePaths } from "../core/paths";

type SnapshotPaths = Pick<
  BridgeStatePaths,
  "configOverridesFile" | "configSnapshotFile"
>;

function isValidSnapshotFile(filePath: string): boolean {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

export function ensureConfigSnapshot(paths: SnapshotPaths): RuntimeConfig {
  const config = resolveRuntimeConfig(paths.configOverridesFile);
  if (!isValidSnapshotFile(paths.configSnapshotFile)) {
    writeFileAtomic(paths.configSnapshotFile, `${JSON.stringify(config, null, 2)}\n`);
  }
  return config;
}
