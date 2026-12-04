function isExistingMarkdownBlock(line: string): boolean {
  return (
    line.startsWith("- ") ||
    line.startsWith("* ") ||
    /^#{1,6}\s/.test(line) ||
    line.startsWith("|") ||
    line.startsWith(">")
  );
}

function isSectionHeader(line: string): boolean {
  return !isExistingMarkdownBlock(line) && line.length > 1 && line.endsWith(":");
}

function appendBlankLineIfNeeded(output: string[]): void {
  if (output.length > 0 && output[output.length - 1] !== "") {
    output.push("");
  }
}

export function formatBridgeRichReply(text: string): string {
  if (!text.includes("\n") || text.includes("<pre>")) {
    return text;
  }

  const rawLines = text.split("\n");
  const output: string[] = [];
  let hasContent = false;

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (line.length === 0) {
      appendBlankLineIfNeeded(output);
      continue;
    }
    hasContent = true;
    if (isSectionHeader(line)) {
      appendBlankLineIfNeeded(output);
      output.push(`**${line}**`, "");
    } else if (isExistingMarkdownBlock(line)) {
      output.push(line);
    } else {
      output.push(`- ${line}`);
    }
  }

  if (!hasContent) {
    return text;
  }
  while (output.length > 0 && output[output.length - 1] === "") {
    output.pop();
  }
  return output.join("\n");
}
