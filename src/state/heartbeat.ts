import fs from "node:fs";
import { writeFileAtomic } from "../core/fs-atomic";
import type { StatePaths } from "../core/paths";
import type { DaemonStatusSnapshot } from "./types";

const DIGITS_ONLY_PATTERN = /^\d+$/;

function readIntegerFile(filePath: string, minValue: number): number | null {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
  const trimmed = raw.trim();
  if (!DIGITS_ONLY_PATTERN.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= minValue ? parsed : null;
}

export function writeDaemonPid(pidFile: string, pid: number): void {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    throw new RangeError(`Invalid daemon PID: ${String(pid)}`);
  }
  writeFileAtomic(pidFile, `${pid}\n`);
}

export function readDaemonPid(pidFile: string): number | null {
  return readIntegerFile(pidFile, 1);
}

export function writeDaemonHeartbeat(
  heartbeatFile: string,
  unixSeconds: number,
): void {
  if (!Number.isFinite(unixSeconds) || unixSeconds < 0) {
    throw new RangeError(`Invalid heartbeat timestamp: ${String(unixSeconds)}`);
  }
  writeFileAtomic(heartbeatFile, `${Math.floor(unixSeconds)}\n`);
}

export function readDaemonHeartbeat(heartbeatFile: string): number | null {
  return readIntegerFile(heartbeatFile, 0);
}

export function readDaemonStatus(
  paths: Pick<StatePaths, "daemonPidFile" | "daemonHeartbeatFile">,
): DaemonStatusSnapshot {
  return {
    pid: readDaemonPid(paths.daemonPidFile),
    heartbeatAt: readDaemonHeartbeat(paths.daemonHeartbeatFile),
  };
}
