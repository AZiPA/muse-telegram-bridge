import fs from "node:fs";
import { readDaemonPid } from "../state/heartbeat";

export interface DaemonLifecycle {
  readonly controller: AbortController;
  readonly isRunning: () => boolean;
  readonly requestStop: () => void;
  readonly dispose: () => void;
}

export function deleteOwnedDaemonPid(pidFile: string, expectedPid: number): void {
  const storedPid = readDaemonPid(pidFile);
  if (storedPid !== expectedPid) {
    return;
  }
  try {
    fs.unlinkSync(pidFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}

export function createDaemonLifecycle(
  registerSignals: boolean,
  externalSignal?: AbortSignal,
): DaemonLifecycle {
  let running = !(externalSignal?.aborted ?? false);
  const controller = new AbortController();
  if (!running) {
    controller.abort();
  }

  const requestStop = (): void => {
    if (!running) {
      return;
    }
    running = false;
    controller.abort();
  };

  if (registerSignals) {
    process.on("SIGINT", requestStop);
    process.on("SIGTERM", requestStop);
  }
  externalSignal?.addEventListener("abort", requestStop, { once: true });

  const dispose = (): void => {
    if (registerSignals) {
      process.off("SIGINT", requestStop);
      process.off("SIGTERM", requestStop);
    }
    externalSignal?.removeEventListener("abort", requestStop);
  };

  return {
    controller,
    isRunning: () => running,
    requestStop,
    dispose,
  };
}
