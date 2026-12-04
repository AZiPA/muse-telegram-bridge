/** Counts Unicode scalar values (code points), matching Telegram rich-message limits. */
export function countUnicodeChars(text: string): number {
  return Array.from(text).length;
}
