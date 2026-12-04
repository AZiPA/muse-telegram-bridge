import { interpolateTemplate } from "./interpolate";
import { LOCALE_REGISTRY } from "./registry";
import type {
  LocaleCode,
  LocaleMessages,
  MessageKey,
  MessageParams,
} from "./types";

export function translateMessage(
  locale: LocaleCode,
  key: MessageKey,
  params?: MessageParams,
  registry: Readonly<Record<LocaleCode, Partial<LocaleMessages>>> = LOCALE_REGISTRY,
): string {
  const dictionary = registry[locale];
  const localized = dictionary ? dictionary[key] : undefined;
  const template =
    typeof localized === "string" && localized.length > 0
      ? localized
      : LOCALE_REGISTRY.en[key];
  return interpolateTemplate(template, params);
}
