import type { ConfigKeyMeta } from "../../config/schema";
import { translateMessage } from "../../i18n/translate";
import type { LocaleCode } from "../../i18n/types";

export function formatSchemaConstraint(
  locale: LocaleCode,
  meta: ConfigKeyMeta,
): string {
  if (meta.kind === "enum") {
    return meta.allowed.join(" | ");
  }
  if (meta.kind === "boolean") {
    return translateMessage(locale, "cmd.config.typeBoolean");
  }
  return translateMessage(locale, "cmd.config.typeInteger", {
    min: meta.min,
    max: meta.max,
  });
}
