import type { ReactionEmoji } from "./types";

export const TELEGRAM_REACTION_EMOJIS = [
  "👍", "👎", "❤", "🔥", "🥰", "👏", "😁", "🤔", "🤯", "😱",
  "🤬", "😢", "🎉", "🤩", "🤮", "💩", "🙏", "👌", "🕊", "🤡",
  "🥱", "🥴", "😍", "🐳", "❤‍🔥", "🌚", "🌭", "💯", "🤣", "⚡",
  "🍌", "🏆", "💔", "🤨", "😐", "🍓", "🍾", "💋", "🖕", "😈",
  "😴", "😭", "🤓", "👻", "👨‍💻", "👀", "🎃", "🙈", "😇", "😨",
  "🤝", "✍", "🤗", "🫡", "🎅", "🎄", "☃", "💅", "🤪", "🗿",
  "🆒", "💘", "🙉", "🦄", "😘", "💊", "🙊", "😎", "👾", "🤷‍♂",
  "🤷", "🤷‍♀", "😡",
] as const satisfies readonly ReactionEmoji[];

type MissingReactionEmoji = Exclude<
  ReactionEmoji,
  (typeof TELEGRAM_REACTION_EMOJIS)[number]
>;
const _EXHAUSTIVE_REACTION_CHECK: MissingReactionEmoji extends never ? true : never = true;
void _EXHAUSTIVE_REACTION_CHECK;

const VALID_REACTION_SET: ReadonlySet<string> = new Set(TELEGRAM_REACTION_EMOJIS);

export function normalizeReactionEmoji(raw: string): ReactionEmoji | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (VALID_REACTION_SET.has(trimmed)) {
    return trimmed as ReactionEmoji;
  }
  const stripped = trimmed.replaceAll("\uFE0F", "");
  if (VALID_REACTION_SET.has(stripped)) {
    return stripped as ReactionEmoji;
  }
  return null;
}
