const MAX_FILENAME_LENGTH = 64;
const MD_EXTENSION = ".md";
const MAX_STEM_LENGTH = MAX_FILENAME_LENGTH - MD_EXTENSION.length;
const DISALLOWED_CHARS_PATTERN = /[^A-Za-z0-9._-]+/g;
const LEADING_DOTS_PATTERN = /^\.+/;
const TRAILING_DOTS_PATTERN = /\.+$/;
const CONSECUTIVE_DOTS_PATTERN = /\.{2,}/g;
const MD_SUFFIX_PATTERN = /\.md$/i;

export function sanitizeMarkdownFilename(
  rawInput: string | undefined,
  fallbackId: number | string,
): string {
  const fallback = `muse-${fallbackId}${MD_EXTENSION}`;
  if (rawInput === undefined) {
    return fallback;
  }
  const allowedOnly = rawInput.trim().replace(DISALLOWED_CHARS_PATTERN, "");
  const withoutSuffix = allowedOnly.replace(MD_SUFFIX_PATTERN, "");
  const cleanedStem = withoutSuffix
    .replace(LEADING_DOTS_PATTERN, "")
    .replace(CONSECUTIVE_DOTS_PATTERN, ".")
    .slice(0, MAX_STEM_LENGTH)
    .replace(TRAILING_DOTS_PATTERN, "");
  if (cleanedStem.length === 0) {
    return fallback;
  }
  return `${cleanedStem}${MD_EXTENSION}`;
}
