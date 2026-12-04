import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureDirSync, resolveStatePaths, writeFileAtomic } from "../core";
import type { StatePaths } from "../core";
import {
  clearMediaStores,
  findLatestSentMediaId,
  pruneMediaStores,
  readMediaStoresStats,
  readMessageMediaByMessageId,
  readSentMediaArchive,
  resolveSafeMediaEntryDir,
  sanitizeMediaFilename,
  writeBinaryFileAtomic,
  writeInboundMediaFile,
  writeMessageMediaIndex,
  writeSentMediaArchive,
} from "./index";
import type { MediaAttachment } from "./index";

function setTreeMtime(targetPath: string, timestampMs: number): void {
  const sec = timestampMs / 1000;
  const stat = fs.lstatSync(targetPath);
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(targetPath)) {
      setTreeMtime(path.join(targetPath, entry), timestampMs);
    }
  }
  fs.utimesSync(targetPath, sec, sec);
}

describe("media storage modules (inbound, outbound, and unified pruning)", () => {
  let tempDir: string;
  let paths: StatePaths;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-media-store-test-"));
    paths = resolveStatePaths(tempDir);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("sanitizes filenames with index prefix, traversal neutralization, 64-char cap, and safe fallbacks", () => {
    expect(sanitizeMediaFilename("photo.jpg", 1, ".jpg")).toBe("01-photo.jpg");
    expect(sanitizeMediaFilename("report final (v2)!.pdf", 2, ".bin")).toBe(
      "02-report_final_v2.pdf",
    );
    expect(sanitizeMediaFilename("clip.mp4", 12, ".mp4")).toBe("12-clip.mp4");

    // Traversal segments and Windows/POSIX separators neutralized
    expect(sanitizeMediaFilename("../../etc/passwd", 1, ".bin")).toBe(
      "01-passwd.bin",
    );
    expect(
      sanitizeMediaFilename("C:\\Users\\evil\\..\\secret.png", 3, ".jpg"),
    ).toBe("03-secret.png");
    expect(sanitizeMediaFilename("../../../", 4, ".jpg")).toBe("04-media.jpg");
    expect(sanitizeMediaFilename("dir/sub/..", 5, ".bin")).toBe("05-media.bin");

    // Leading dots and repeated dots neutralized
    expect(sanitizeMediaFilename("...hidden..png", 1, ".bin")).toBe(
      "01-hidden.png",
    );
    expect(sanitizeMediaFilename(".env", 2, ".txt")).toBe("02-env.txt");
    expect(sanitizeMediaFilename("a..b..c.tar.gz", 1, ".bin")).toBe(
      "01-a.b.c.tar.gz",
    );

    // Empty, null, undefined, and symbols-only inputs fall back cleanly
    expect(sanitizeMediaFilename("", 1, ".bin")).toBe("01-media.bin");
    expect(sanitizeMediaFilename(null, 1, ".jpg")).toBe("01-media.jpg");
    expect(sanitizeMediaFilename(undefined, 2, "ogg")).toBe("02-media.ogg");
    expect(sanitizeMediaFilename("!!!@@@###", 3, ".bin")).toBe("03-media.bin");
    expect(sanitizeMediaFilename("...!!!.webp", 4, ".bin")).toBe(
      "04-media.webp",
    );

    // 64-char total cap preserves extension
    const veryLong = `${"a".repeat(120)}.jpeg`;
    const capped = sanitizeMediaFilename(veryLong, 1, ".bin");
    expect(capped.length).toBeLessThanOrEqual(64);
    expect(capped.startsWith("01-")).toBe(true);
    expect(capped.endsWith(".jpeg")).toBe(true);
    expect(/^[A-Za-z0-9._-]+$/.test(capped)).toBe(true);
    expect(capped.includes("..")).toBe(false);
  });

  it("validates safe numeric entry directories and writes binary files atomically without temp leftovers", () => {
    const validDir = resolveSafeMediaEntryDir(paths.mediaDir, 42);
    expect(validDir).toBe(path.resolve(paths.mediaDir, "42"));

    for (const badId of [
      0,
      -1,
      -999,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() => resolveSafeMediaEntryDir(paths.mediaDir, badId)).toThrow(
        RangeError,
      );
    }
    expect(() =>
      Reflect.apply(resolveSafeMediaEntryDir, undefined, [
        paths.mediaDir,
        "../escape",
      ]),
    ).toThrow(RangeError);
    expect(() =>
      Reflect.apply(resolveSafeMediaEntryDir, undefined, [
        paths.mediaDir,
        "42",
      ]),
    ).toThrow(RangeError);

    const payload = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) {
      payload[i] = i;
    }
    const targetFile = path.join(validDir, "01-bytes.bin");
    writeBinaryFileAtomic(targetFile, payload);
    expect(new Uint8Array(fs.readFileSync(targetFile))).toEqual(payload);

    const updated = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    writeBinaryFileAtomic(targetFile, updated);
    expect(new Uint8Array(fs.readFileSync(targetFile))).toEqual(updated);
    expect(fs.readdirSync(validDir)).toEqual(["01-bytes.bin"]);

    expect(() =>
      Reflect.apply(writeBinaryFileAtomic, undefined, [targetFile, "not-bytes"]),
    ).toThrow(TypeError);
  });

  it("writes and reads inbound media files and by-message index with integrity and traversal guards", () => {
    const imgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);

    const photoPath = writeInboundMediaFile(
      paths.mediaDir,
      1001,
      "01-photo.jpg",
      imgBytes,
    );
    const pdfPath = writeInboundMediaFile(
      paths.mediaDir,
      1001,
      "02-spec.pdf",
      pdfBytes,
    );

    expect(path.isAbsolute(photoPath)).toBe(true);
    expect(new Uint8Array(fs.readFileSync(photoPath))).toEqual(imgBytes);
    expect(new Uint8Array(fs.readFileSync(pdfPath))).toEqual(pdfBytes);
    expect(fs.readdirSync(path.join(paths.mediaDir, "1001")).sort()).toEqual([
      "01-photo.jpg",
      "02-spec.pdf",
    ]);

    // Unsafe filenames rejected on write
    expect(() =>
      writeInboundMediaFile(paths.mediaDir, 1001, "../escape.jpg", imgBytes),
    ).toThrow(RangeError);
    expect(() =>
      writeInboundMediaFile(paths.mediaDir, 1001, "sub/file.jpg", imgBytes),
    ).toThrow(RangeError);
    expect(() =>
      writeInboundMediaFile(paths.mediaDir, 1001, ".hidden.jpg", imgBytes),
    ).toThrow(RangeError);
    expect(() =>
      writeInboundMediaFile(paths.mediaDir, 0, "01-photo.jpg", imgBytes),
    ).toThrow(RangeError);

    const attachments: MediaAttachment[] = [
      {
        kind: "photo",
        path: photoPath,
        file_name: "01-photo.jpg",
        mime_type: "image/jpeg",
        file_size: imgBytes.byteLength,
        width: 800,
        height: 600,
      },
      {
        kind: "document",
        path: pdfPath,
        file_name: "02-spec.pdf",
        mime_type: "application/pdf",
        file_size: pdfBytes.byteLength,
      },
    ];
    writeMessageMediaIndex(paths.mediaDir, {
      message_id: 501,
      update_id: 1001,
      media: attachments,
      created_at: 1_750_000_000,
    });

    expect(readMessageMediaByMessageId(paths.mediaDir, 501)).toEqual(attachments);
    expect(readMessageMediaByMessageId(paths.mediaDir, 999)).toBeNull();
    expect(readMessageMediaByMessageId(paths.mediaDir, 0)).toBeNull();
    expect(readMessageMediaByMessageId(paths.mediaDir, -5)).toBeNull();

    // Missing file is dropped while surviving file is still returned
    fs.unlinkSync(pdfPath);
    expect(readMessageMediaByMessageId(paths.mediaDir, 501)).toEqual([
      attachments[0]!,
    ]);

    // When all referenced files are missing, returns null
    fs.unlinkSync(photoPath);
    expect(readMessageMediaByMessageId(paths.mediaDir, 501)).toBeNull();

    // Corrupt JSON, mismatched message_id, and traversal paths are rejected
    const byMessageDir = path.join(paths.mediaDir, "by-message");
    writeFileAtomic(path.join(byMessageDir, "502.json"), "{corrupt json");
    expect(readMessageMediaByMessageId(paths.mediaDir, 502)).toBeNull();

    const outsideFile = path.join(tempDir, "outside.jpg");
    writeBinaryFileAtomic(outsideFile, imgBytes);
    writeFileAtomic(
      path.join(byMessageDir, "503.json"),
      JSON.stringify({
        message_id: 503,
        update_id: 1002,
        created_at: 1_750_000_001,
        media: [
          {
            kind: "photo",
            path: outsideFile,
            file_name: "outside.jpg",
            mime_type: "image/jpeg",
            file_size: imgBytes.byteLength,
          },
          {
            kind: "document",
            path: path.join(byMessageDir, "503.json"),
            file_name: "503.json",
            mime_type: "application/json",
            file_size: 10,
          },
        ],
      }),
    );
    expect(readMessageMediaByMessageId(paths.mediaDir, 503)).toBeNull();

    writeFileAtomic(
      path.join(byMessageDir, "504.json"),
      JSON.stringify({
        message_id: 9999,
        update_id: 1001,
        created_at: 1_750_000_002,
        media: attachments,
      }),
    );
    expect(readMessageMediaByMessageId(paths.mediaDir, 504)).toBeNull();
  });

  it("writes, reads, and discovers latest outbound sent-media archives with strict containment", () => {
    expect(findLatestSentMediaId(paths.sentMediaDir)).toBeNull();
    expect(readSentMediaArchive(paths.sentMediaDir, 100)).toBeNull();

    const firstBytes = new Uint8Array([1, 2, 3, 4, 5]);
    const secondBytes = new Uint8Array([10, 20, 30, 40, 50, 60]);

    const manifest = writeSentMediaArchive(
      paths.sentMediaDir,
      100,
      [
        {
          kind: "photo",
          fileName: "../../chart (Q1).png",
          mimeType: "image/png",
          bytes: firstBytes,
        },
        {
          kind: "document",
          fileName: "data.csv",
          mimeType: "text/csv",
          bytes: secondBytes,
        },
      ],
      42,
    );

    expect(manifest.message_id).toBe(100);
    expect(manifest.update_id).toBe(42);
    expect(manifest.files).toHaveLength(2);
    expect(manifest.files[0]?.file_name).toBe("01-chart_Q1.png");
    expect(manifest.files[1]?.file_name).toBe("02-data.csv");
    expect(new Uint8Array(fs.readFileSync(manifest.files[0]!.path))).toEqual(
      firstBytes,
    );
    expect(new Uint8Array(fs.readFileSync(manifest.files[1]!.path))).toEqual(
      secondBytes,
    );
    expect(readSentMediaArchive(paths.sentMediaDir, 100)).toEqual(manifest.files);
    expect(findLatestSentMediaId(paths.sentMediaDir)).toBe(100);

    // Second higher message_id becomes latest
    writeSentMediaArchive(paths.sentMediaDir, 250, [
      {
        kind: "audio",
        fileName: "",
        mimeType: "audio/mpeg",
        bytes: new Uint8Array([7, 8, 9]),
      },
    ]);
    expect(findLatestSentMediaId(paths.sentMediaDir)).toBe(250);

    // Higher numeric dir with corrupt/empty/deleted or traversal manifest is skipped
    ensureDirSync(path.join(paths.sentMediaDir, "300"));
    writeFileAtomic(path.join(paths.sentMediaDir, "301", "manifest.json"), "{bad");
    const siblingTarget = manifest.files[0]!.path;
    writeFileAtomic(
      path.join(paths.sentMediaDir, "302", "manifest.json"),
      JSON.stringify({
        message_id: 302,
        created_at: 1_750_000_010,
        files: [
          {
            kind: "photo",
            file_name: "01-chart_Q1.png",
            path: siblingTarget,
            mime_type: "image/png",
            file_size: firstBytes.byteLength,
          },
          {
            kind: "document",
            file_name: "manifest.json",
            path: path.join(paths.sentMediaDir, "302", "manifest.json"),
            mime_type: "application/json",
            file_size: 100,
          },
        ],
      }),
    );
    // Non-numeric and leading-zero dirs ignored
    ensureDirSync(path.join(paths.sentMediaDir, "00999"));
    ensureDirSync(path.join(paths.sentMediaDir, "0"));
    ensureDirSync(path.join(paths.sentMediaDir, "notes"));

    expect(readSentMediaArchive(paths.sentMediaDir, 302)).toBeNull();
    expect(findLatestSentMediaId(paths.sentMediaDir)).toBe(250);

    // Deleting the single file inside 250 falls back to 100
    const files250 = readSentMediaArchive(paths.sentMediaDir, 250);
    expect(files250).toHaveLength(1);
    fs.unlinkSync(files250![0]!.path);
    expect(readSentMediaArchive(paths.sentMediaDir, 250)).toBeNull();
    expect(findLatestSentMediaId(paths.sentMediaDir)).toBe(100);

    // Invalid inputs throw RangeError without partial writes
    expect(() => writeSentMediaArchive(paths.sentMediaDir, 0, [])).toThrow(
      RangeError,
    );
    expect(() => writeSentMediaArchive(paths.sentMediaDir, 400, [])).toThrow(
      RangeError,
    );
    expect(fs.existsSync(path.join(paths.sentMediaDir, "400"))).toBe(false);
    expect(readSentMediaArchive(paths.sentMediaDir, -1)).toBeNull();
  });

  it("prunes across both stores by TTL, combined maxEntries, and combined maxStorageMb, and removes orphaned indices", () => {
    const nowMs = Date.parse("2026-06-10T12:00:00.000Z");
    const hourMs = 3_600 * 1000;

    // 1. TTL expiry test across BOTH stores + orphan by-message index cleanup
    const inOldPath = writeInboundMediaFile(
      paths.mediaDir,
      10,
      "01-old.jpg",
      new Uint8Array(100),
    );
    const inFreshPath = writeInboundMediaFile(
      paths.mediaDir,
      20,
      "01-fresh.jpg",
      new Uint8Array(120),
    );
    writeMessageMediaIndex(paths.mediaDir, {
      message_id: 10,
      update_id: 10,
      created_at: 1_750_000_000,
      media: [
        {
          kind: "photo",
          path: inOldPath,
          file_name: "01-old.jpg",
          mime_type: "image/jpeg",
          file_size: 100,
        },
      ],
    });
    writeMessageMediaIndex(paths.mediaDir, {
      message_id: 20,
      update_id: 20,
      created_at: 1_750_000_100,
      media: [
        {
          kind: "photo",
          path: inFreshPath,
          file_name: "01-fresh.jpg",
          mime_type: "image/jpeg",
          file_size: 120,
        },
      ],
    });
    // Pre-existing orphan index pointing to non-existent update_id 999
    writeMessageMediaIndex(paths.mediaDir, {
      message_id: 999,
      update_id: 999,
      created_at: 1_750_000_000,
      media: [
        {
          kind: "photo",
          path: path.join(paths.mediaDir, "999", "01-gone.jpg"),
          file_name: "01-gone.jpg",
          mime_type: "image/jpeg",
          file_size: 50,
        },
      ],
    });

    writeSentMediaArchive(paths.sentMediaDir, 11, [
      {
        kind: "photo",
        fileName: "old-out.jpg",
        mimeType: "image/jpeg",
        bytes: new Uint8Array(150),
      },
    ]);
    writeSentMediaArchive(paths.sentMediaDir, 21, [
      {
        kind: "photo",
        fileName: "fresh-out.jpg",
        mimeType: "image/jpeg",
        bytes: new Uint8Array(160),
      },
    ]);
    // Non-numeric sibling dir must be ignored by pruning
    const notesFile = path.join(paths.mediaDir, "notes", "keep.txt");
    writeFileAtomic(notesFile, "do not delete\n");

    setTreeMtime(path.join(paths.mediaDir, "10"), nowMs - 49 * hourMs);
    setTreeMtime(path.join(paths.sentMediaDir, "11"), nowMs - 50 * hourMs);
    setTreeMtime(path.join(paths.mediaDir, "20"), nowMs - 48 * hourMs); // exact boundary -> kept
    setTreeMtime(path.join(paths.sentMediaDir, "21"), nowMs - 1 * hourMs);

    const ttlResult = pruneMediaStores(
      paths.mediaDir,
      paths.sentMediaDir,
      { retentionHours: 48, maxStorageMb: 500, maxEntries: 100 },
      nowMs,
    );
    expect(ttlResult.removedInboundEntries).toBe(1);
    expect(ttlResult.removedOutboundEntries).toBe(1);
    expect(ttlResult.removedEntries).toBe(2);
    expect(ttlResult.removedOrphanIndices).toBe(2); // 10.json + 999.json
    expect(ttlResult.freedBytes).toBeGreaterThanOrEqual(250);
    expect(fs.existsSync(path.join(paths.mediaDir, "10"))).toBe(false);
    expect(fs.existsSync(path.join(paths.sentMediaDir, "11"))).toBe(false);
    expect(fs.existsSync(path.join(paths.mediaDir, "20"))).toBe(true);
    expect(fs.existsSync(path.join(paths.sentMediaDir, "21"))).toBe(true);
    expect(fs.existsSync(path.join(paths.mediaDir, "by-message", "10.json"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(paths.mediaDir, "by-message", "999.json"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(paths.mediaDir, "by-message", "20.json"))).toBe(
      true,
    );
    expect(fs.existsSync(notesFile)).toBe(true);

    // 2. Combined maxEntries oldest-first eviction + deterministic tie-breaking
    writeInboundMediaFile(paths.mediaDir, 30, "01-a.bin", new Uint8Array(100));
    writeSentMediaArchive(paths.sentMediaDir, 30, [
      {
        kind: "document",
        fileName: "b.bin",
        mimeType: null,
        bytes: new Uint8Array(100),
      },
    ]);
    // Set identical mtime on id=30 in BOTH stores -> inbound evicted before outbound
    setTreeMtime(path.join(paths.mediaDir, "20"), nowMs - 5 * hourMs);
    setTreeMtime(path.join(paths.mediaDir, "30"), nowMs - 4 * hourMs);
    setTreeMtime(path.join(paths.sentMediaDir, "30"), nowMs - 4 * hourMs);
    setTreeMtime(path.join(paths.sentMediaDir, "21"), nowMs - 1 * hourMs);

    const entriesResult = pruneMediaStores(
      paths.mediaDir,
      paths.sentMediaDir,
      { retentionHours: 48, maxStorageMb: 500, maxEntries: 2 },
      nowMs,
    );
    expect(entriesResult.removedEntries).toBe(2);
    expect(entriesResult.removedInboundEntries).toBe(2); // inbound 20, then inbound 30
    expect(entriesResult.removedOutboundEntries).toBe(0);
    expect(entriesResult.removedOrphanIndices).toBe(1); // 20.json became orphaned
    expect(fs.existsSync(path.join(paths.mediaDir, "20"))).toBe(false);
    expect(fs.existsSync(path.join(paths.mediaDir, "30"))).toBe(false);
    expect(fs.existsSync(path.join(paths.sentMediaDir, "30"))).toBe(true);
    expect(fs.existsSync(path.join(paths.sentMediaDir, "21"))).toBe(true);

    // 3. Combined maxStorageMb byte-budget eviction across both stores
    writeInboundMediaFile(paths.mediaDir, 40, "01-big.bin", new Uint8Array(4096));
    writeSentMediaArchive(paths.sentMediaDir, 41, [
      {
        kind: "document",
        fileName: "big2.bin",
        mimeType: null,
        bytes: new Uint8Array(4096),
      },
    ]);
    setTreeMtime(path.join(paths.sentMediaDir, "30"), nowMs - 6 * hourMs);
    setTreeMtime(path.join(paths.sentMediaDir, "21"), nowMs - 5 * hourMs);
    setTreeMtime(path.join(paths.mediaDir, "40"), nowMs - 2 * hourMs);
    setTreeMtime(path.join(paths.sentMediaDir, "41"), nowMs - 1 * hourMs);

    // Budget = 5 KB (~0.00488 MB) -> keeps only newest 41 (4096 + manifest < 5 KB)
    const storageBudgetMb = 5120 / (1024 * 1024);
    const statsBefore = readMediaStoresStats(
      paths.mediaDir,
      paths.sentMediaDir,
      nowMs,
    );
    const storageResult = pruneMediaStores(
      paths.mediaDir,
      paths.sentMediaDir,
      { retentionHours: 48, maxStorageMb: storageBudgetMb, maxEntries: 100 },
      nowMs,
    );
    const statsAfter = readMediaStoresStats(
      paths.mediaDir,
      paths.sentMediaDir,
      nowMs,
    );

    expect(storageResult.removedEntries).toBe(3); // 30, 21, 40 evicted oldest-first
    expect(statsAfter.entryCount).toBe(1);
    expect(statsAfter.totalBytes).toBeLessThanOrEqual(5120);
    expect(statsBefore.totalBytes - storageResult.freedBytes).toBe(
      statsAfter.totalBytes,
    );
    expect(fs.existsSync(path.join(paths.sentMediaDir, "41"))).toBe(true);

    // Invalid limits throw RangeError
    expect(() =>
      pruneMediaStores(paths.mediaDir, paths.sentMediaDir, {
        retentionHours: -1,
        maxStorageMb: 10,
        maxEntries: 10,
      }),
    ).toThrow(RangeError);
    expect(() =>
      pruneMediaStores(paths.mediaDir, paths.sentMediaDir, {
        retentionHours: 10,
        maxStorageMb: Number.NaN,
        maxEntries: 10,
      }),
    ).toThrow(RangeError);
    expect(() =>
      pruneMediaStores(paths.mediaDir, paths.sentMediaDir, {
        retentionHours: 10,
        maxStorageMb: 10,
        maxEntries: 1.5,
      }),
    ).toThrow(RangeError);
  });

  it("reports accurate stats and clears both stores cleanly on missing, empty, and populated states", () => {
    const nowMs = Date.parse("2026-06-15T00:00:00.000Z");

    // Missing directories
    expect(readMediaStoresStats(paths.mediaDir, paths.sentMediaDir, nowMs)).toEqual({
      inbound: {
        entryCount: 0,
        fileCount: 0,
        totalBytes: 0,
        oldestAgeSeconds: null,
      },
      outbound: {
        entryCount: 0,
        fileCount: 0,
        totalBytes: 0,
        oldestAgeSeconds: null,
      },
      entryCount: 0,
      fileCount: 0,
      totalBytes: 0,
      oldestAgeSeconds: null,
    });
    expect(clearMediaStores(paths.mediaDir, paths.sentMediaDir)).toEqual({
      removedEntries: 0,
      freedBytes: 0,
    });

    // Empty directories
    ensureDirSync(paths.mediaDir);
    ensureDirSync(paths.sentMediaDir);
    expect(
      readMediaStoresStats(paths.mediaDir, paths.sentMediaDir, nowMs).entryCount,
    ).toBe(0);

    // Populated dual stores
    const p1 = writeInboundMediaFile(
      paths.mediaDir,
      101,
      "01-a.jpg",
      new Uint8Array(200),
    );
    writeInboundMediaFile(paths.mediaDir, 101, "02-b.jpg", new Uint8Array(300));
    writeMessageMediaIndex(paths.mediaDir, {
      message_id: 101,
      update_id: 101,
      created_at: 1_750_000_000,
      media: [
        {
          kind: "photo",
          path: p1,
          file_name: "01-a.jpg",
          mime_type: "image/jpeg",
          file_size: 200,
        },
      ],
    });
    const outManifest = writeSentMediaArchive(paths.sentMediaDir, 202, [
      {
        kind: "photo",
        fileName: "out.png",
        mimeType: "image/png",
        bytes: new Uint8Array(400),
      },
    ]);
    const manifestSize = fs.statSync(
      path.join(paths.sentMediaDir, "202", "manifest.json"),
    ).size;

    setTreeMtime(path.join(paths.mediaDir, "101"), nowMs - 120_000);
    setTreeMtime(path.join(paths.sentMediaDir, "202"), nowMs - 300_000);

    const stats = readMediaStoresStats(paths.mediaDir, paths.sentMediaDir, nowMs);
    expect(stats.inbound).toEqual({
      entryCount: 1,
      fileCount: 2,
      totalBytes: 500,
      oldestAgeSeconds: 120,
    });
    expect(stats.outbound).toEqual({
      entryCount: 1,
      fileCount: 1,
      totalBytes: 400 + manifestSize,
      oldestAgeSeconds: 300,
    });
    expect(stats.entryCount).toBe(2);
    expect(stats.fileCount).toBe(3);
    expect(stats.totalBytes).toBe(900 + manifestSize);
    expect(stats.oldestAgeSeconds).toBe(300);
    expect(outManifest.files).toHaveLength(1);

    const cleared = clearMediaStores(paths.mediaDir, paths.sentMediaDir);
    expect(cleared).toEqual({
      removedEntries: 2,
      freedBytes: stats.totalBytes,
    });
    expect(fs.existsSync(path.join(paths.mediaDir, "101"))).toBe(false);
    expect(fs.existsSync(path.join(paths.sentMediaDir, "202"))).toBe(false);
    expect(
      fs.existsSync(path.join(paths.mediaDir, "by-message", "101.json")),
    ).toBe(false);
    expect(
      readMediaStoresStats(paths.mediaDir, paths.sentMediaDir, nowMs).entryCount,
    ).toBe(0);
  });
});
