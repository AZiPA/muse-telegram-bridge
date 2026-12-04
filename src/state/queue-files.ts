import fs from "node:fs";
import path from "node:path";

const NUMERIC_JSON_PATTERN = /^\d+\.json$/;

export interface NumericJsonFile {
  readonly updateId: number;
  readonly filePath: string;
}

export function readJsonObject(filePath: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function listNumericJsonFiles(dirPath: string): NumericJsonFile[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const files: NumericJsonFile[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !NUMERIC_JSON_PATTERN.test(entry.name)) continue;
    const updateId = Number(entry.name.slice(0, -5));
    if (Number.isSafeInteger(updateId)) {
      files.push({ updateId, filePath: path.join(dirPath, entry.name) });
    }
  }
  return files.sort((a, b) => a.updateId - b.updateId);
}
