import { logError, resolveBridgeRoot } from "../core";
import { runDaemon } from "../runtime";

runDaemon({ bridgeRoot: resolveBridgeRoot(import.meta.dir) })
  .then((code) => {
    process.exit(code);
  })
  .catch((error: unknown) => {
    logError("cli:daemon", "Unhandled daemon CLI error", error);
    process.exit(1);
  });
