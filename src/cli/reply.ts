import { logError, resolveBridgeRoot } from "../core";
import { parseReplyArgs, runReply } from "../features/reply-sender";

async function runReplyCli(): Promise<number> {
  const args = parseReplyArgs(process.argv.slice(2));
  if (args === null) {
    logError(
      "cli:reply",
      "Invalid arguments. Expected: --update-id <id> [--embed <id>=<path>] [--file <path> [--media-type <type>] [--caption <text>]] [--react <emoji> | --react-only <emoji>]",
    );
    return 1;
  }
  const bridgeRoot = resolveBridgeRoot(import.meta.dir);
  const result =
    args.reactOnly !== undefined
      ? await runReply({
          bridgeRoot,
          updateId: args.updateId,
          reactOnly: args.reactOnly,
        })
      : await runReply({
          bridgeRoot,
          updateId: args.updateId,
          text: await Bun.stdin.text(),
          ...(args.react !== undefined ? { react: args.react } : {}),
          ...(args.embeds !== undefined ? { embeds: args.embeds } : {}),
          ...(args.files !== undefined ? { files: args.files } : {}),
          ...(args.mediaType !== undefined ? { mediaType: args.mediaType } : {}),
          ...(args.caption !== undefined ? { caption: args.caption } : {}),
        });
  if (!result.ok) {
    return 1;
  }
  await Bun.write(Bun.stdout, `${JSON.stringify(result)}\n`);
  return 0;
}

runReplyCli()
  .then((code) => {
    process.exit(code);
  })
  .catch((error: unknown) => {
    logError("cli:reply", "Unhandled reply CLI error", error);
    process.exit(1);
  });
