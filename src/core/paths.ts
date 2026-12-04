import fs from "node:fs";
import path from "node:path";

export interface StatePaths {
  readonly bridgeRoot: string;
  readonly bridgeEnv: string;
  readonly stateDir: string;
  readonly inboxDir: string;
  readonly claimsDir: string;
  readonly deadDir: string;
  readonly sentArchiveDir: string;
  readonly mediaDir: string;
  readonly sentMediaDir: string;
  readonly offsetFile: string;
  readonly lastUpdateFile: string;
  readonly expectedChatFile: string;
  readonly botInfoCacheFile: string;
  readonly configOverridesFile: string;
  readonly configSnapshotFile: string;
  readonly pollerLockFile: string;
  readonly daemonPidFile: string;
  readonly daemonHeartbeatFile: string;
  readonly daemonLogFile: string;
  readonly daemonWakeFile: string;
}

export type BridgeStatePaths = StatePaths;

const DEFAULT_PROJECT_ROOT = path.resolve(import.meta.dir, "..", "..");
const MAX_PROJECT_SEARCH_DEPTH = 4;

function resolveProjectRoot(fromDir: string): string {
  let current = path.resolve(fromDir);
  for (let depth = 0; depth <= MAX_PROJECT_SEARCH_DEPTH; depth += 1) {
    if (fs.existsSync(path.join(current, "package.json"))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  current = path.resolve(fromDir);
  for (let depth = 0; depth <= MAX_PROJECT_SEARCH_DEPTH; depth += 1) {
    const name = path.basename(current);
    if (name === "ts") return current;
    if (name === "src") return path.dirname(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(fromDir);
}

/** Resolves the parent bridge root from ts/ or any nested source directory. */
export function resolveBridgeRoot(fromDir: string = DEFAULT_PROJECT_ROOT): string {
  return path.resolve(resolveProjectRoot(fromDir), "..");
}

export function resolveStatePaths(bridgeRoot: string): StatePaths {
  const root = path.resolve(bridgeRoot);
  const stateDir = path.join(root, "state");
  return {
    bridgeRoot: root,
    bridgeEnv: path.join(root, "bridge.env"),
    stateDir,
    inboxDir: path.join(stateDir, "inbox"),
    claimsDir: path.join(stateDir, "claims"),
    deadDir: path.join(stateDir, "dead"),
    sentArchiveDir: path.join(stateDir, "sent-archive"),
    mediaDir: path.join(stateDir, "media"),
    sentMediaDir: path.join(stateDir, "sent-media"),
    offsetFile: path.join(stateDir, "offset.txt"),
    lastUpdateFile: path.join(stateDir, "last_update_at.txt"),
    expectedChatFile: path.join(stateDir, "expected_chat_id.txt"),
    botInfoCacheFile: path.join(stateDir, "bot_info.json"),
    configOverridesFile: path.join(stateDir, "config-overrides.json"),
    configSnapshotFile: path.join(stateDir, "bridge-config.json"),
    pollerLockFile: path.join(stateDir, "poller.lock"),
    daemonPidFile: path.join(stateDir, "daemon.pid"),
    daemonHeartbeatFile: path.join(stateDir, "daemon_heartbeat.txt"),
    daemonLogFile: path.join(stateDir, "daemon.log"),
    daemonWakeFile: path.join(stateDir, "daemon_wake_at.txt"),
  };
}
