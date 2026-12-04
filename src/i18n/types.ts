import type { EN_MESSAGES } from "../locales/en";

export type LocaleCode = "en" | "fa";

export type MessageKey = keyof typeof EN_MESSAGES;

export type MessageParams = Readonly<Record<string, string | number | boolean>>;

export type LocaleMessages = Readonly<Record<MessageKey, string>>;
