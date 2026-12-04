import fs from "node:fs";

function isEnoentError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

export function readTailLogLines(
  logFilePath: string,
  count: number,
): string[] | null {
  let raw: string;
  try {
    raw = fs.readFileSync(logFilePath, "utf8");
  } catch (error) {
    if (isEnoentError(error)) {
      return null;
    }
    throw error;
  }
  const nonEmpty = raw
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  return nonEmpty.slice(-count);
}
