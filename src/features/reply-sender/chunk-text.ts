const DEFAULT_MAX_CHUNK_LENGTH = 4096;
const SPLIT_SEPARATORS = ["\n\n", "\n", " "] as const;

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function resolveHardSplitIndex(text: string, maxLength: number): number {
  if (
    maxLength > 1 &&
    isHighSurrogate(text.charCodeAt(maxLength - 1)) &&
    isLowSurrogate(text.charCodeAt(maxLength))
  ) {
    return maxLength - 1;
  }
  return maxLength;
}

function resolveNaturalSplitIndex(text: string, maxLength: number): number | null {
  for (const separator of SPLIT_SEPARATORS) {
    const index = text.lastIndexOf(separator, maxLength);
    if (index > 0 && text.slice(0, index).trimEnd().length > 0) {
      return index;
    }
  }
  return null;
}

export function splitTelegramText(
  text: string,
  maxLength: number = DEFAULT_MAX_CHUNK_LENGTH,
): string[] {
  if (!Number.isSafeInteger(maxLength) || maxLength < 1) {
    throw new RangeError(`Invalid maxLength: ${String(maxLength)}`);
  }
  const chunks: string[] = [];
  let remaining = text.trim();
  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      chunks.push(remaining);
      break;
    }
    const splitAt =
      resolveNaturalSplitIndex(remaining, maxLength) ??
      resolveHardSplitIndex(remaining, maxLength);
    const chunk = remaining.slice(0, splitAt).trimEnd();
    if (chunk.length > 0) {
      chunks.push(chunk);
    }
    remaining = remaining.slice(splitAt).trimStart();
  }
  return chunks;
}
