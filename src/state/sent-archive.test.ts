import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureDirSync, resolveStatePaths, writeFileAtomic } from "../core";
import type { StatePaths } from "../core";
import {
  findLatestSentArchiveId,
  parseSentArchiveRecord,
  readSentArchiveText,
  writeSentArchiveBatch,
  writeSentArchiveEntry,
} from "./index";

describe("sent-message archive state module", () => {
  let tempDir: string;
  let paths: StatePaths;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-sent-archive-test-"));
    paths = resolveStatePaths(tempDir);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("writes and reads primary records with and without update_id", () => {
    const markdownA = "# Heading\n\n- item 1\n- `code`";
    const markdownB = "Plain reply without update_id";

    writeSentArchiveEntry(
      paths.sentArchiveDir,
      {
        message_id: 101,
        text: markdownA,
        created_at: 1_760_000_000,
        update_id: 5001,
      },
      50,
    );
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      {
        message_id: 102,
        text: markdownB,
        created_at: 1_760_000_010,
      },
      50,
    );

    expect(readSentArchiveText(paths.sentArchiveDir, 101)).toBe(markdownA);
    expect(readSentArchiveText(paths.sentArchiveDir, 102)).toBe(markdownB);

    const rawWithUpdate: unknown = JSON.parse(
      fs.readFileSync(path.join(paths.sentArchiveDir, "101.json"), "utf8"),
    );
    expect(rawWithUpdate).toEqual({
      message_id: 101,
      text: markdownA,
      created_at: 1_760_000_000,
      update_id: 5001,
    });

    const rawWithoutUpdate: unknown = JSON.parse(
      fs.readFileSync(path.join(paths.sentArchiveDir, "102.json"), "utf8"),
    );
    expect(rawWithoutUpdate).toEqual({
      message_id: 102,
      text: markdownB,
      created_at: 1_760_000_010,
    });
    expect(
      typeof rawWithoutUpdate === "object" &&
        rawWithoutUpdate !== null &&
        "update_id" in rawWithoutUpdate,
    ).toBe(false);
  });

  it("writes multi-chunk batches with primary + alias records and reads via any chunk ID", () => {
    // Empty messageIds is a strict no-op (does not even create directory)
    writeSentArchiveBatch(paths.sentArchiveDir, [], "ignored", 20, 999);
    expect(fs.existsSync(paths.sentArchiveDir)).toBe(false);

    const fullMarkdown = "## Report\n\n```ts\nconsole.log('chunked');\n```\n";
    writeSentArchiveBatch(
      paths.sentArchiveDir,
      [201, 202, 203],
      fullMarkdown,
      20,
      7777,
    );

    expect(readSentArchiveText(paths.sentArchiveDir, 201)).toBe(fullMarkdown);
    expect(readSentArchiveText(paths.sentArchiveDir, 202)).toBe(fullMarkdown);
    expect(readSentArchiveText(paths.sentArchiveDir, 203)).toBe(fullMarkdown);

    const primaryRaw: unknown = JSON.parse(
      fs.readFileSync(path.join(paths.sentArchiveDir, "201.json"), "utf8"),
    );
    const aliasRaw: unknown = JSON.parse(
      fs.readFileSync(path.join(paths.sentArchiveDir, "203.json"), "utf8"),
    );
    expect(primaryRaw).toMatchObject({
      message_id: 201,
      text: fullMarkdown,
      update_id: 7777,
    });
    expect(aliasRaw).toMatchObject({
      message_id: 203,
      alias_of: 201,
    });

    // Single-message batch without updateId (e.g. rich or document send)
    writeSentArchiveBatch(paths.sentArchiveDir, [210], "Single doc markdown", 20);
    expect(readSentArchiveText(paths.sentArchiveDir, 210)).toBe("Single doc markdown");
    const singleRaw: unknown = JSON.parse(
      fs.readFileSync(path.join(paths.sentArchiveDir, "210.json"), "utf8"),
    );
    expect(
      typeof singleRaw === "object" && singleRaw !== null && "update_id" in singleRaw,
    ).toBe(false);

    // Duplicate IDs in batch never overwrite primary with self-alias
    writeSentArchiveBatch(paths.sentArchiveDir, [220, 220, 221, 221], "Deduped", 20);
    expect(readSentArchiveText(paths.sentArchiveDir, 220)).toBe("Deduped");
    expect(readSentArchiveText(paths.sentArchiveDir, 221)).toBe("Deduped");
  });

  it("enforces 1-hop alias limit and rejects missing targets, corrupt JSON, and invalid/traversal IDs", () => {
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      { message_id: 300, text: "Root content", created_at: 1_760_000_000 },
      50,
    );
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      { message_id: 301, alias_of: 300, created_at: 1_760_000_000 },
      50,
    );
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      { message_id: 302, alias_of: 301, created_at: 1_760_000_000 },
      50,
    );
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      { message_id: 303, alias_of: 9999, created_at: 1_760_000_000 },
      50,
    );

    // 0 hops and 1 hop succeed
    expect(readSentArchiveText(paths.sentArchiveDir, 300)).toBe("Root content");
    expect(readSentArchiveText(paths.sentArchiveDir, 301)).toBe("Root content");

    // 2-hop alias chain and missing target return null
    expect(readSentArchiveText(paths.sentArchiveDir, 302)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 303)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 9999)).toBeNull();

    // Corrupt JSON, self-alias, mismatched message_id, and ambiguous record return null
    writeFileAtomic(path.join(paths.sentArchiveDir, "304.json"), "{corrupt json");
    writeFileAtomic(
      path.join(paths.sentArchiveDir, "305.json"),
      JSON.stringify({ message_id: 305, alias_of: 305, created_at: 10 }),
    );
    writeFileAtomic(
      path.join(paths.sentArchiveDir, "306.json"),
      JSON.stringify({ message_id: 999, text: "wrong id", created_at: 10 }),
    );
    writeFileAtomic(
      path.join(paths.sentArchiveDir, "307.json"),
      JSON.stringify({ message_id: 307, text: "both", alias_of: 300, created_at: 10 }),
    );
    writeFileAtomic(
      path.join(paths.sentArchiveDir, "308.json"),
      JSON.stringify({ message_id: 308, text: "bad update", created_at: 10, update_id: -1 }),
    );
    expect(readSentArchiveText(paths.sentArchiveDir, 304)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 305)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 306)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 307)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 308)).toBeNull();

    // Create a file outside sent-archive to verify traversal IDs never read or overwrite it
    const secretFile = path.join(paths.stateDir, "secret.json");
    writeFileAtomic(
      secretFile,
      JSON.stringify({ message_id: 1, text: "DO NOT LEAK", created_at: 1 }),
    );

    // Invalid numeric IDs and runtime traversal strings rejected on read
    expect(readSentArchiveText(paths.sentArchiveDir, 0)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, -5)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 12.5)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, Number.NaN)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, Number.POSITIVE_INFINITY)).toBeNull();
    expect(
      readSentArchiveText(paths.sentArchiveDir, Number.MAX_SAFE_INTEGER + 1),
    ).toBeNull();
    expect(
      Reflect.apply(readSentArchiveText, undefined, [paths.sentArchiveDir, "../secret"]),
    ).toBeNull();

    // Invalid IDs and traversal strings throw RangeError on write
    expect(() =>
      writeSentArchiveEntry(
        paths.sentArchiveDir,
        { message_id: 0, text: "bad", created_at: 1 },
        20,
      ),
    ).toThrow(RangeError);
    expect(() =>
      writeSentArchiveEntry(
        paths.sentArchiveDir,
        { message_id: -1, text: "bad", created_at: 1 },
        20,
      ),
    ).toThrow(RangeError);
    expect(() =>
      writeSentArchiveEntry(
        paths.sentArchiveDir,
        { message_id: 1.5, text: "bad", created_at: 1 },
        20,
      ),
    ).toThrow(RangeError);
    expect(() =>
      Reflect.apply(writeSentArchiveEntry, undefined, [
        paths.sentArchiveDir,
        { message_id: "../secret", text: "pwn", created_at: 1 },
        20,
      ]),
    ).toThrow(RangeError);
    expect(() =>
      writeSentArchiveBatch(paths.sentArchiveDir, [400, -2], "bad batch", 20),
    ).toThrow(RangeError);
    expect(fs.existsSync(path.join(paths.sentArchiveDir, "400.json"))).toBe(false);
    expect(fs.readFileSync(secretFile, "utf8")).toContain("DO NOT LEAK");
  });

  it("finds latest numeric archive ID across missing, empty, and mixed directories", () => {
    // Missing directory
    expect(findLatestSentArchiveId(paths.sentArchiveDir)).toBeNull();

    // Empty directory
    ensureDirSync(paths.sentArchiveDir);
    expect(findLatestSentArchiveId(paths.sentArchiveDir)).toBeNull();

    // Non-numeric files, 0.json, leading zeros, and directories are ignored
    writeFileAtomic(path.join(paths.sentArchiveDir, "notes.json"), "{}\n");
    writeFileAtomic(path.join(paths.sentArchiveDir, ".999.json.tmp"), "{}\n");
    writeFileAtomic(path.join(paths.sentArchiveDir, "0.json"), "{}\n");
    writeFileAtomic(path.join(paths.sentArchiveDir, "007.json"), "{}\n");
    ensureDirSync(path.join(paths.sentArchiveDir, "99999.json"));
    expect(findLatestSentArchiveId(paths.sentArchiveDir)).toBeNull();

    // Numeric ordering (100 > 20 > 9 > 2, NOT lexicographical "9" > "100")
    for (const id of [9, 2, 100, 20]) {
      writeSentArchiveEntry(
        paths.sentArchiveDir,
        { message_id: id, text: `msg ${id}`, created_at: 1_760_000_000 },
        50,
      );
    }
    expect(findLatestSentArchiveId(paths.sentArchiveDir)).toBe(100);
  });

  it("prunes oldest numeric entries by ascending message_id when exceeding maxEntries", () => {
    ensureDirSync(paths.sentArchiveDir);
    const nonNumericPath = path.join(paths.sentArchiveDir, "readme.json");
    writeFileAtomic(nonNumericPath, '{"keep":true}\n');

    // Insert out of order to verify numeric ascending pruning (2, 10, 20, 100)
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      { message_id: 20, text: "twenty", created_at: 1_760_000_000 },
      3,
    );
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      { message_id: 2, text: "two", created_at: 1_760_000_001 },
      3,
    );
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      { message_id: 100, text: "hundred", created_at: 1_760_000_002 },
      3,
    );
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      { message_id: 10, text: "ten", created_at: 1_760_000_003 },
      3,
    );

    // 2.json should be pruned, leaving 10.json, 20.json, 100.json + readme.json
    expect(readSentArchiveText(paths.sentArchiveDir, 2)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 10)).toBe("ten");
    expect(readSentArchiveText(paths.sentArchiveDir, 20)).toBe("twenty");
    expect(readSentArchiveText(paths.sentArchiveDir, 100)).toBe("hundred");
    expect(fs.existsSync(nonNumericPath)).toBe(true);

    // Batch write also prunes oldest numeric entries down to maxEntries
    writeSentArchiveBatch(paths.sentArchiveDir, [105, 106], "batch text", 3);
    expect(readSentArchiveText(paths.sentArchiveDir, 10)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 20)).toBeNull();
    expect(readSentArchiveText(paths.sentArchiveDir, 100)).toBe("hundred");
    expect(readSentArchiveText(paths.sentArchiveDir, 105)).toBe("batch text");
    expect(readSentArchiveText(paths.sentArchiveDir, 106)).toBe("batch text");
    expect(fs.existsSync(nonNumericPath)).toBe(true);
  });

  it("persists and parses optional mode and is_rtl while staying backward-compatible with legacy Phase 6a-6d files", () => {
    // 1. writeSentArchiveBatch metadata object stores mode & is_rtl on primary only
    writeSentArchiveBatch(
      paths.sentArchiveDir,
      [501, 502],
      "# Rich RTL reply",
      50,
      { updateId: 9001, mode: "rich", isRtl: true },
    );
    const richRaw: unknown = JSON.parse(
      fs.readFileSync(path.join(paths.sentArchiveDir, "501.json"), "utf8"),
    );
    expect(richRaw).toMatchObject({
      message_id: 501,
      text: "# Rich RTL reply",
      update_id: 9001,
      mode: "rich",
      is_rtl: true,
    });
    expect(parseSentArchiveRecord(richRaw)).toMatchObject({
      message_id: 501,
      text: "# Rich RTL reply",
      update_id: 9001,
      mode: "rich",
      is_rtl: true,
    });
    const aliasRaw: unknown = JSON.parse(
      fs.readFileSync(path.join(paths.sentArchiveDir, "502.json"), "utf8"),
    );
    expect(aliasRaw).toMatchObject({ message_id: 502, alias_of: 501 });
    expect(typeof aliasRaw === "object" && aliasRaw !== null && "mode" in aliasRaw).toBe(
      false,
    );
    expect(
      typeof aliasRaw === "object" && aliasRaw !== null && "is_rtl" in aliasRaw,
    ).toBe(false);

    // 2. Non-rich batch metadata with mode only omits is_rtl cleanly
    writeSentArchiveBatch(paths.sentArchiveDir, [503], "Plain fallback body", 50, {
      mode: "plain",
    });
    const plainRaw: unknown = JSON.parse(
      fs.readFileSync(path.join(paths.sentArchiveDir, "503.json"), "utf8"),
    );
    expect(parseSentArchiveRecord(plainRaw)).toMatchObject({
      message_id: 503,
      text: "Plain fallback body",
      mode: "plain",
    });
    expect(
      typeof plainRaw === "object" && plainRaw !== null && "is_rtl" in plainRaw,
    ).toBe(false);

    // 3. writeSentArchiveEntry preserves valid mode & is_rtl (including false)
    writeSentArchiveEntry(
      paths.sentArchiveDir,
      {
        message_id: 504,
        text: "LTR rich entry",
        created_at: 1_760_000_500,
        mode: "rich",
        is_rtl: false,
      },
      50,
    );
    const ltrParsed = parseSentArchiveRecord(
      JSON.parse(fs.readFileSync(path.join(paths.sentArchiveDir, "504.json"), "utf8")),
    );
    expect(ltrParsed).toEqual({
      message_id: 504,
      text: "LTR rich entry",
      created_at: 1_760_000_500,
      mode: "rich",
      is_rtl: false,
    });

    // 4. Legacy Phase 6a-6d file omitting mode and is_rtl parses and reads cleanly
    writeFileAtomic(
      path.join(paths.sentArchiveDir, "505.json"),
      JSON.stringify({
        message_id: 505,
        text: "Legacy Phase 6a archive",
        created_at: 1_760_000_100,
        update_id: 42,
      }),
    );
    expect(readSentArchiveText(paths.sentArchiveDir, 505)).toBe(
      "Legacy Phase 6a archive",
    );
    expect(
      parseSentArchiveRecord(
        JSON.parse(fs.readFileSync(path.join(paths.sentArchiveDir, "505.json"), "utf8")),
      ),
    ).toEqual({
      message_id: 505,
      text: "Legacy Phase 6a archive",
      created_at: 1_760_000_100,
      update_id: 42,
    });

    // 5. Unknown/invalid optional mode or is_rtl on disk are ignored safely without losing text
    expect(
      parseSentArchiveRecord({
        message_id: 506,
        text: "Forward-compat text",
        created_at: 1_760_000_200,
        mode: "future_mode",
        is_rtl: "yes",
      }),
    ).toEqual({
      message_id: 506,
      text: "Forward-compat text",
      created_at: 1_760_000_200,
    });

    // 6. Invalid mode / isRtl throw RangeError on write
    expect(() =>
      Reflect.apply(writeSentArchiveBatch, undefined, [
        paths.sentArchiveDir,
        [507],
        "bad mode",
        50,
        { mode: "invalid" },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      Reflect.apply(writeSentArchiveBatch, undefined, [
        paths.sentArchiveDir,
        [508],
        "bad isRtl",
        50,
        { isRtl: "true" },
      ]),
    ).toThrow(RangeError);
  });
});
