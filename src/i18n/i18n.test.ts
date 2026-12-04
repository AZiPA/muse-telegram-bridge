import { describe, expect, it } from "bun:test";
import { EN_MESSAGES } from "../locales/en";
import { FA_MESSAGES } from "../locales/fa";
import {
  interpolateTemplate,
  LOCALE_REGISTRY,
  translateMessage,
} from "./index";
import type { LocaleCode, MessageKey } from "./types";

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{[a-zA-Z0-9_]+\}/g) ?? [];
  return [...new Set(matches)].sort();
}

describe("i18n engine and locale dictionaries", () => {
  it("maintains exact key and placeholder parity between EN_MESSAGES and FA_MESSAGES", () => {
    const enKeys = Object.keys(EN_MESSAGES).sort();
    const faKeys = Object.keys(FA_MESSAGES).sort();
    expect(faKeys).toEqual(enKeys);

    for (const key of enKeys as MessageKey[]) {
      expect(EN_MESSAGES[key].trim().length).toBeGreaterThan(0);
      expect(FA_MESSAGES[key].trim().length).toBeGreaterThan(0);
      expect(extractPlaceholders(FA_MESSAGES[key])).toEqual(
        extractPlaceholders(EN_MESSAGES[key]),
      );
    }
  });

  it("interpolates placeholders and preserves unmatched tokens", () => {
    expect(
      interpolateTemplate("Set {key} to {value} ({count})", {
        key: "locale",
        value: "fa",
        count: 2,
      }),
    ).toBe("Set locale to fa (2)");

    expect(interpolateTemplate("Keep {missing} and {toString}", {})).toBe(
      "Keep {missing} and {toString}",
    );
  });

  it("translates English and Persian messages programmatically without hardcoded Persian", () => {
    const sampleParams = {
      subcommand: "bogus",
      mode: "daemon",
      uptimeSeconds: 42,
      locale: "fa",
      daemonDesired: "enabled",
      daemonPid: 1234,
      daemonHeartbeat: "5s ago (running)",
      fallbackEnabled: "enabled",
      inboxCount: 3,
      claimsCount: 1,
      deadCount: 0,
      ageSeconds: 5,
      state: "enabled",
      usage: "/bridge ping",
      description: "Check bridge responsiveness",
      key: "pollTimeoutSeconds",
      value: 30,
      defaultValue: 25,
      allowed: "integer (5..50)",
      modified: "modified",
      min: 5,
      max: 50,
      reason: "out of range",
      count: 15,
      updateId: 1001,
      preview: "Hello Muse",
      attempts: 2,
      remainingSeconds: 45,
      filename: "muse-42.md",
      mediaEnabled: "enabled",
      fileButtonEnabled: "enabled",
      inboundEntries: 2,
      inboundFiles: 3,
      inboundSize: "1.2 MB",
      outboundEntries: 1,
      outboundFiles: 1,
      outboundSize: "256.0 KB",
      totalSize: "1.5 MB",
      maxMb: 500,
      totalEntries: 3,
      maxEntries: 200,
      hours: 48,
      oldestAge: "12m",
      removedEntries: 3,
      freedSize: "1.5 MB",
      part: 1,
      total: 2,
    };

    for (const key of Object.keys(EN_MESSAGES) as MessageKey[]) {
      expect(translateMessage("en", key, sampleParams)).toBe(
        interpolateTemplate(EN_MESSAGES[key], sampleParams),
      );
      expect(translateMessage("fa", key, sampleParams)).toBe(
        interpolateTemplate(FA_MESSAGES[key], sampleParams),
      );
    }
  });

  it("falls back to English when locale or translation string is missing or empty", () => {
    const unknownLocale = "xx" as LocaleCode;
    expect(translateMessage(unknownLocale, "cmd.help.header")).toBe(
      EN_MESSAGES["cmd.help.header"],
    );

    const partialRegistry = {
      en: LOCALE_REGISTRY.en,
      fa: {
        ...LOCALE_REGISTRY.fa,
        "cmd.ping.reply": "",
      },
    };
    expect(
      translateMessage(
        "fa",
        "cmd.ping.reply",
        { mode: "fallback", uptimeSeconds: 42 },
        partialRegistry,
      ),
    ).toBe("Pong (fallback mode, uptime 42s).");
  });
});
