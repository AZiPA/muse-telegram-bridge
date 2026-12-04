const RTL_RATIO_THRESHOLD = 0.3;
const FENCED_CODE_RE = /```[\s\S]*?```/g;
const INLINE_CODE_RE = /`[^`\r\n]+`/g;
const MARKDOWN_LINK_RE = /!?\[([^\]]*)\]\((?:[^()\r\n]|\([^()\r\n]*\))*\)/g;
const HTML_TAG_RE = /<[^>]+>/g;
const RAW_URL_RE = /(?:https?|tg):\/\/\S+/gi;
const UNICODE_LETTER_RE = /^\p{L}$/u;
const RTL_LETTER_RANGE_RE = /^[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]$/u;
const LTR_SCRIPT_RE = /^(?:\p{Script=Latin}|\p{Script=Greek}|\p{Script=Cyrillic})$/u;

function stripNonProseMarkup(text: string): string {
  return text
    .replace(FENCED_CODE_RE, " ")
    .replace(INLINE_CODE_RE, " ")
    .replace(MARKDOWN_LINK_RE, "$1")
    .replace(HTML_TAG_RE, " ")
    .replace(RAW_URL_RE, " ");
}

/** Detects whether prose text is predominantly RTL (>= 30% strong RTL letters). */
export function detectRtlText(text: string): boolean {
  const stripped = stripNonProseMarkup(text);
  let rtlCount = 0;
  let ltrCount = 0;

  for (const ch of stripped) {
    if (!UNICODE_LETTER_RE.test(ch)) {
      continue;
    }
    if (RTL_LETTER_RANGE_RE.test(ch)) {
      rtlCount += 1;
    } else if (LTR_SCRIPT_RE.test(ch)) {
      ltrCount += 1;
    }
  }

  const totalStrong = rtlCount + ltrCount;
  if (totalStrong === 0) {
    return false;
  }
  return rtlCount / totalStrong >= RTL_RATIO_THRESHOLD;
}
