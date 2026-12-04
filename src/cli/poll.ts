import { logError, resolveBridgeRoot } from "../core";
import { runOneshot } from "../runtime";

runOneshot({ bridgeRoot: resolveBridgeRoot(import.meta.dir) })
  .then((code) => {
    process.exit(code);
  })
  .catch((error: unknown) => {
    logError("cli:poll", "Unhandled poll CLI error", error);
    process.exit(0);
  });
