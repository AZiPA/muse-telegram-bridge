import { describe, expect, it } from "bun:test";
import { translateMessage } from "../../i18n/translate";
import { FA_MESSAGES } from "../../locales/fa";
import { formatBridgeRichReply } from "./format-rich-reply";

describe("formatBridgeRichReply", () => {
  it("leaves single-line text untouched including lines ending with colon", () => {
    expect(formatBridgeRichReply("")).toBe("");
    expect(formatBridgeRichReply("Pong (daemon mode, uptime 12s).")).toBe(
      "Pong (daemon mode, uptime 12s).",
    );
    expect(formatBridgeRichReply("Runtime configuration:")).toBe(
      "Runtime configuration:",
    );
    expect(
      formatBridgeRichReply("pollTimeoutSeconds = 25 (default: 25; allowed: integer (5..50))"),
    ).toBe("pollTimeoutSeconds = 25 (default: 25; allowed: integer (5..50))");
  });

  it("leaves replies containing <pre> blocks untouched", () => {
    const logReply = [
      "Recent daemon logs (2 lines):",
      "<pre>line-1",
      "line-2</pre>",
    ].join("\n");
    expect(formatBridgeRichReply(logReply)).toBe(logReply);
  });

  it("formats header-led multi-line replies into bold header, blank line, and bullet items", () => {
    const input = [
      "Runtime configuration:",
      "locale = en",
      "fallbackEnabled = true",
      "claimTtlSeconds = 300",
    ].join("\n");

    expect(formatBridgeRichReply(input)).toBe(
      [
        "**Runtime configuration:**",
        "",
        "- locale = en",
        "- fallbackEnabled = true",
        "- claimTtlSeconds = 300",
      ].join("\n"),
    );
  });

  it("formats headerless multi-line replies as bullets and preserves sub-section headers", () => {
    const statusInput = [
      "Mode: daemon",
      "Locale: en",
      "Daemon PID: 42",
    ].join("\n");

    expect(formatBridgeRichReply(statusInput)).toBe(
      [
        "- Mode: daemon",
        "- Locale: en",
        "- Daemon PID: 42",
      ].join("\n"),
    );

    const mixedInput = [
      "Mode: daemon",
      "Locale: en",
      "Details:",
      "inbox = 2",
      "claims = 1",
    ].join("\n");

    expect(formatBridgeRichReply(mixedInput)).toBe(
      [
        "- Mode: daemon",
        "- Locale: en",
        "",
        "**Details:**",
        "",
        "- inbox = 2",
        "- claims = 1",
      ].join("\n"),
    );
  });

  it("skips bullet prefix for existing Markdown blocks and preserves paragraph breaks cleanly", () => {
    const input = [
      "Queue summary (inbox=1, claims=0, dead=0):",
      "Inbox:",
      "- #101 (5s): hello:",
      "* star item",
      "# Heading",
      "| col1 | col2 |",
      "> quoted line",
      "",
      "",
      "trailing note",
      "",
    ].join("\n");

    expect(formatBridgeRichReply(input)).toBe(
      [
        "**Queue summary (inbox=1, claims=0, dead=0):**",
        "",
        "**Inbox:**",
        "",
        "- #101 (5s): hello:",
        "* star item",
        "# Heading",
        "| col1 | col2 |",
        "> quoted line",
        "",
        "- trailing note",
      ].join("\n"),
    );
  });

  it("formats localized FA replies cleanly without collapsing lines", () => {
    const faConfigList = [
      translateMessage("fa", "cmd.config.listHeader"),
      "locale = fa",
      "claimTtlSeconds = 300",
    ].join("\n");

    expect(formatBridgeRichReply(faConfigList)).toBe(
      [
        `**${FA_MESSAGES["cmd.config.listHeader"]}**`,
        "",
        "- locale = fa",
        "- claimTtlSeconds = 300",
      ].join("\n"),
    );

    const faStatus = translateMessage("fa", "cmd.status.reply", {
      mode: "daemon",
      locale: "fa",
      daemonDesired: translateMessage("fa", "state.enabled"),
      fallbackEnabled: translateMessage("fa", "state.enabled"),
      daemonPid: "100",
      daemonHeartbeat: translateMessage("fa", "state.running"),
      inboxCount: 0,
      claimsCount: 0,
      deadCount: 0,
    });
    const formattedFaStatus = formatBridgeRichReply(faStatus);
    const expectedFaStatus = faStatus
      .split("\n")
      .map((line) => `- ${line}`)
      .join("\n");
    expect(formattedFaStatus).toBe(expectedFaStatus);
  });
});
