import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DIR_FSYNC_IGNORED_CODES = new Set([
  "EPERM",
  "EBADF",
  "EISDIR",
  "EINVAL",
  "EACCES",
]);

function writeAllBytes(fd: number, data: Uint8Array): void {
  let offset = 0;
  while (offset < data.byteLength) {
    offset += fs.writeSync(fd, data, offset, data.byteLength - offset);
  }
}

function syncParentDirectory(dirPath: string): void {
  let dirFd: number | undefined;
  try {
    dirFd = fs.openSync(dirPath, "r");
    fs.fsyncSync(dirFd);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === undefined || !DIR_FSYNC_IGNORED_CODES.has(code)) {
      throw error;
    }
  } finally {
    if (dirFd !== undefined) {
      fs.closeSync(dirFd);
    }
  }
}

export function ensureDirSync(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function writeFileAtomic(
  filePath: string,
  content: string | Uint8Array,
): void {
  const dirPath = path.dirname(filePath);
  ensureDirSync(dirPath);
  const tempPath = path.join(
    dirPath,
    `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`,
  );
  const bytes =
    typeof content === "string" ? Buffer.from(content, "utf8") : content;
  let fd: number | undefined;
  try {
    fd = fs.openSync(tempPath, "wx");
    writeAllBytes(fd, bytes);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // Ignore cleanup failure for missing temp files.
    }
    throw error;
  }
  syncParentDirectory(dirPath);
}
