import { EN_MESSAGES } from "../locales/en";
import { FA_MESSAGES } from "../locales/fa";
import type { LocaleCode, LocaleMessages } from "./types";

export const LOCALE_REGISTRY: Readonly<Record<LocaleCode, LocaleMessages>> =
  Object.freeze({
    en: EN_MESSAGES,
    fa: FA_MESSAGES,
  });
