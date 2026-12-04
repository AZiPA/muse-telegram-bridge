export interface ParsedBridgeInvocation {
  readonly subcommand: string | null;
  readonly args: readonly string[];
}

export function parseBridgeInvocation(
  text: string,
  botUsername?: string,
): ParsedBridgeInvocation | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const tokens = trimmed.split(/\s+/);
  const commandToken = tokens[0];
  if (!commandToken) {
    return null;
  }
  const normalizedCommand = commandToken.toLowerCase();
  const cleanUsername = botUsername?.trim().replace(/^@/, "");
  const expectedMention =
    cleanUsername && cleanUsername.length > 0
      ? `/bridge@${cleanUsername.toLowerCase()}`
      : null;
  if (
    normalizedCommand !== "/bridge" &&
    (expectedMention === null || normalizedCommand !== expectedMention)
  ) {
    return null;
  }
  const subcommandToken = tokens[1];
  if (!subcommandToken) {
    return { subcommand: null, args: [] };
  }
  return {
    subcommand: subcommandToken.toLowerCase(),
    args: tokens.slice(2),
  };
}
