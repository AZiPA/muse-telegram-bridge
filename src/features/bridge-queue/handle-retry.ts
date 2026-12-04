import type { BridgeCommandContext } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import { retryDeadMessage } from "../../state/queue-details";

const NON_NEGATIVE_INT_PATTERN = /^\d+$/;

function parseUpdateIdArg(raw: string): number | null {
  if (!NON_NEGATIVE_INT_PATTERN.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export async function handleQueueRetry(
  commandCtx: BridgeCommandContext,
  rawUpdateId: string,
): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  const updateId = parseUpdateIdArg(rawUpdateId);
  if (updateId === null) {
    await reply(
      translateMessage(locale, "error.invalidArgs", {
        usage: translateMessage(locale, "cmd.queue.usage"),
      }),
    );
    return;
  }
  const result = retryDeadMessage(deps.paths, updateId);
  if (result.ok) {
    await reply(translateMessage(locale, "cmd.queue.retrySuccess", { updateId }));
    return;
  }
  if (result.reason === "not_found") {
    await reply(translateMessage(locale, "cmd.queue.retryNotFound", { updateId }));
    return;
  }
  if (result.reason === "already_in_inbox") {
    await reply(translateMessage(locale, "cmd.queue.retryAlreadyInInbox", { updateId }));
    return;
  }
  await reply(
    translateMessage(locale, "error.invalidArgs", {
      usage: translateMessage(locale, "cmd.queue.usage"),
    }),
  );
}
