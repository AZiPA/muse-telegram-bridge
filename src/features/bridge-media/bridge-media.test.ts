import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { saveConfigOverride } from "../../config/save-runtime";
import { translateMessage } from "../../i18n/translate";
import {
  writeInboundMediaFile,
  writeMessageMediaIndex,
} from "../../state/media-inbound";
import { writeSentMediaArchive } from "../../state/media-outbound";
import { readMediaStoresStats } from "../../state/media-prune";
import { bridgeRouterFeature } from "../bridge-router";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgeMediaFeature, formatByteSize, formatOldestAge } from "./index";

describe("bridgeMediaFeature (/bridge media)", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("formats byte sizes and oldest age durations cleanly", () => {
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(-10)).toBe("0 B");
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(12_698)).toBe("12.4 KB");
    expect(formatByteSize(3_355_443)).toBe("3.2 MB");
    expect(formatByteSize(1_610_612_736)).toBe("1.5 GB");

    expect(formatOldestAge(null, "en")).toBe(translateMessage("en", "state.none"));
    expect(formatOldestAge(null, "fa")).toBe(translateMessage("fa", "state.none"));
    expect(formatOldestAge(45, "en")).toBe("45s");
    expect(formatOldestAge(720, "en")).toBe("12m");
    expect(formatOldestAge(7200, "en")).toBe("2h");
    expect(formatOldestAge(172_800, "en")).toBe("2d");
  });

  it("reports empty and populated dual media store status in EN and FA for /bridge media and /bridge media status", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeMediaFeature,
    ]);

    // Empty stores (EN)
    await harness.bot.handleUpdate(createTextUpdate("/bridge media"));
    const emptyStatus = harness.sent[0]?.text ?? "";
    expect(emptyStatus).toContain("enabled");
    expect(emptyStatus).toContain("0 entries, 0 files (0 B)");
    expect(emptyStatus).toContain("0 B / 500 MB (0/200 entries)");
    expect(emptyStatus).toContain("48h");
    expect(emptyStatus).toContain(translateMessage("en", "state.none"));
    // Multi-line report is formatted via bridge-router's Rich reply helper
    expect(harness.sentRichMessages[0]?.rich_message.markdown).toContain("**");

    // Populate both inbound and outbound stores
    const inboundPath = writeInboundMediaFile(
      harness.paths.mediaDir,
      101,
      "01-photo.jpg",
      new Uint8Array(2048),
    );
    writeInboundMediaFile(
      harness.paths.mediaDir,
      101,
      "02-photo.jpg",
      new Uint8Array(1024),
    );
    writeMessageMediaIndex(harness.paths.mediaDir, {
      message_id: 501,
      update_id: 101,
      created_at: 1_750_000_000,
      media: [
        {
          kind: "photo",
          path: inboundPath,
          file_name: "photo.jpg",
          mime_type: "image/jpeg",
          file_size: 2048,
        },
      ],
    });
    writeSentMediaArchive(harness.paths.sentMediaDir, 202, [
      {
        kind: "document",
        fileName: "out.pdf",
        mimeType: "application/pdf",
        bytes: new Uint8Array(4096),
      },
    ]);

    saveConfigOverride(harness.paths, "mediaEnabled", false);
    saveConfigOverride(harness.paths, "mediaRetentionHours", 24);
    saveConfigOverride(harness.paths, "mediaMaxStorageMb", 250);
    saveConfigOverride(harness.paths, "mediaMaxEntries", 50);

    // Explicit `status` sub-arg (EN)
    await harness.bot.handleUpdate(createTextUpdate("/bridge media status"));
    const populatedEn = harness.sent[1]?.text ?? "";
    expect(populatedEn).toContain("disabled");
    expect(populatedEn).toContain("1 entries, 2 files (3.0 KB)");
    expect(populatedEn).toContain("1 entries, 1 files");
    expect(populatedEn).toContain("/ 250 MB (2/50 entries)");
    expect(populatedEn).toContain("24h");

    // Persian locale (`fa`)
    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge media STATUS"));
    const populatedFa = harness.sent[2]?.text ?? "";
    expect(populatedFa).toContain(translateMessage("fa", "state.disabled"));
    expect(populatedFa).toContain(translateMessage("fa", "state.enabled"));
    expect(populatedFa).toContain("2/50");
    expect(populatedFa).toContain("24");
    expect(harness.sentRichMessages[2]?.rich_message.is_rtl).toBe(true);
  });

  it("clears both inbound and outbound media stores on /bridge media clean in EN and FA", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeMediaFeature,
    ]);

    // Clean when already empty (EN)
    await harness.bot.handleUpdate(createTextUpdate("/bridge media clean"));
    expect(harness.sent[0]?.text).toBe(
      translateMessage("en", "cmd.media.cleaned", {
        removedEntries: 0,
        freedSize: "0 B",
      }),
    );

    // Populate both stores and clean (EN)
    const p1 = writeInboundMediaFile(
      harness.paths.mediaDir,
      11,
      "01-a.bin",
      new Uint8Array(2048),
    );
    writeMessageMediaIndex(harness.paths.mediaDir, {
      message_id: 11,
      update_id: 11,
      created_at: 1_750_000_000,
      media: [
        {
          kind: "document",
          path: p1,
          file_name: "a.bin",
          mime_type: null,
          file_size: 2048,
        },
      ],
    });
    writeSentMediaArchive(harness.paths.sentMediaDir, 22, [
      {
        kind: "photo",
        fileName: "chart.png",
        mimeType: "image/png",
        bytes: new Uint8Array(3072),
      },
    ]);
    const statsBefore = readMediaStoresStats(
      harness.paths.mediaDir,
      harness.paths.sentMediaDir,
    );

    await harness.bot.handleUpdate(createTextUpdate("/bridge media CLEAN"));
    expect(harness.sent[1]?.text).toBe(
      translateMessage("en", "cmd.media.cleaned", {
        removedEntries: 2,
        freedSize: formatByteSize(statsBefore.totalBytes),
      }),
    );
    expect(fs.existsSync(path.join(harness.paths.mediaDir, "11"))).toBe(false);
    expect(fs.existsSync(path.join(harness.paths.sentMediaDir, "22"))).toBe(false);
    expect(
      fs.existsSync(path.join(harness.paths.mediaDir, "by-message", "11.json")),
    ).toBe(false);

    // Populate again and clean in FA
    saveConfigOverride(harness.paths, "locale", "fa");
    writeInboundMediaFile(
      harness.paths.mediaDir,
      33,
      "01-b.jpg",
      new Uint8Array(1024),
    );
    await harness.bot.handleUpdate(createTextUpdate("/bridge media clean"));
    expect(harness.sent[2]?.text).toBe(
      translateMessage("fa", "cmd.media.cleaned", {
        removedEntries: 1,
        freedSize: "1.0 KB",
      }),
    );
  });

  it("rejects unknown sub-arguments and extra arguments with localized usage notice", async () => {
    const harness = createFeatureTestHarness();
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [
      bridgeRouterFeature,
      bridgeMediaFeature,
    ]);

    const badCommands = [
      "/bridge media bogus",
      "/bridge media status extra",
      "/bridge media clean now",
      "/bridge media a b c",
    ];
    for (const cmd of badCommands) {
      await harness.bot.handleUpdate(createTextUpdate(cmd));
    }
    const expectedEn = translateMessage("en", "cmd.media.invalidUsage", {
      usage: translateMessage("en", "cmd.media.usage"),
    });
    expect(harness.sent).toHaveLength(badCommands.length);
    for (const msg of harness.sent) {
      expect(msg.text).toBe(expectedEn);
    }

    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge media unknown"));
    expect(harness.sent[badCommands.length]?.text).toBe(
      translateMessage("fa", "cmd.media.invalidUsage", {
        usage: translateMessage("fa", "cmd.media.usage"),
      }),
    );
  });
});
