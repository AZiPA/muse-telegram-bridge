import { resolveRuntimeConfig } from "../../config/load-runtime";
import type {
  BridgeCommandContext,
  BridgeFeature,
} from "../../core/feature-contract";
import { redactSecrets } from "../../core/redact";
import { translateMessage } from "../../i18n/translate";
import { formatLogReply } from "./format-logs";
import { readTailLogLines } from "./read-tail";

export { escapeRichHtml, formatLogReply } from "./format-logs";

const DEFAULT_LOG_LINES = 15;
const MIN_LOG_LINES = 1;
const MAX_LOG_LINES = 50;
const POSITIVE_INT_PATTERN = /^\d+$/;

function parseLogCount(args: readonly string[]): number | null {
  if (args.length === 0) {
    return DEFAULT_LOG_LINES;
  }
  if (args.length !== 1) {
    return null;
  }
  const raw = args[0] ?? "";
  if (!POSITIVE_INT_PATTERN.test(raw)) {
    return null;
  }
  const count = Number(raw);
  return Number.isSafeInteger(count) && count >= MIN_LOG_LINES && count <= MAX_LOG_LINES
    ? count
    : null;
}

async function handleBridgeLogs(commandCtx: BridgeCommandContext): Promise<void> {
  const { args, locale, deps, reply } = commandCtx;
  const count = parseLogCount(args);
  if (count === null) {
    await reply(
      translateMessage(locale, "error.invalidArgs", {
        usage: translateMessage(locale, "cmd.logs.usage"),
      }),
    );
    return;
  }
  const rawLines = readTailLogLines(deps.paths.daemonLogFile, count);
  if (rawLines === null || rawLines.length === 0) {
    await reply(translateMessage(locale, "cmd.logs.empty"));
    return;
  }
  const redactedLines = redactSecrets(rawLines.join("\n"), deps.env.botToken).split("\n");
  const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
  const text = formatLogReply(
    (lineCount) => translateMessage(locale, "cmd.logs.header", { count: lineCount }),
    redactedLines,
    config.maxChunkLength,
    config.richMessagesEnabled,
  );
  await reply(text);
}

export const bridgeLogsFeature: BridgeFeature = {
  name: "bridge-logs",
  order: 155,
  commands: [
    {
      name: "logs",
      usageKey: "cmd.logs.usage",
      descriptionKey: "cmd.logs.desc",
      handle: handleBridgeLogs,
    },
  ],
};
