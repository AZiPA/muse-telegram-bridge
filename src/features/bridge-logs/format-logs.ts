const PRE_OPEN_TAG = "<pre>";
const PRE_CLOSE_TAG = "</pre>";
const PRE_WRAPPER_LENGTH = PRE_OPEN_TAG.length + PRE_CLOSE_TAG.length;

function sliceUtf16Safe(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  let end = Math.max(0, maxLength);
  if (end > 0) {
    const last = value.charCodeAt(end - 1);
    const next = value.charCodeAt(end);
    if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      end -= 1;
    }
  }
  return value.slice(0, end);
}

export function escapeRichHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRichHtmlWithinBudget(text: string, maxLength: number): string {
  let out = "";
  for (const ch of text) {
    const escaped =
      ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch;
    if (out.length + escaped.length > maxLength) {
      break;
    }
    out += escaped;
  }
  return out;
}

function formatLogBody(lines: readonly string[], useRichPre: boolean): string {
  const joined = lines.join("\n");
  return useRichPre
    ? `${PRE_OPEN_TAG}${escapeRichHtml(joined)}${PRE_CLOSE_TAG}`
    : joined;
}

export function formatLogReply(
  formatHeader: (lineCount: number) => string,
  lines: readonly string[],
  maxLength: number,
  useRichPre = false,
): string {
  const kept = [...lines];
  while (kept.length > 1) {
    const candidate = `${formatHeader(kept.length)}\n${formatLogBody(kept, useRichPre)}`;
    if (candidate.length <= maxLength) {
      return candidate;
    }
    kept.shift();
  }
  const header = formatHeader(kept.length);
  const newest = kept[0] ?? "";
  const singleCandidate = `${header}\n${formatLogBody(kept, useRichPre)}`;
  if (singleCandidate.length <= maxLength) {
    return singleCandidate;
  }
  if (useRichPre) {
    const budget = Math.max(0, maxLength - header.length - 1 - PRE_WRAPPER_LENGTH);
    if (budget === 0) {
      return sliceUtf16Safe(header, maxLength);
    }
    return `${header}\n${PRE_OPEN_TAG}${escapeRichHtmlWithinBudget(newest, budget)}${PRE_CLOSE_TAG}`;
  }
  const budget = Math.max(0, maxLength - header.length - 1);
  if (budget === 0) {
    return sliceUtf16Safe(header, maxLength);
  }
  return `${header}\n${sliceUtf16Safe(newest, budget)}`;
}
