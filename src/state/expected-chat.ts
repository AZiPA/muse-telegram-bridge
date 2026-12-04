import { writeFileAtomic } from "../core/fs-atomic";

export function writeExpectedChatId(filePath: string, chatId: number): void {
  if (!Number.isSafeInteger(chatId)) {
    throw new RangeError(`Invalid chat ID: ${String(chatId)}`);
  }
  writeFileAtomic(filePath, `${chatId}\n`);
}
