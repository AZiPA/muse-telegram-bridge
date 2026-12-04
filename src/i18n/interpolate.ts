import type { MessageParams } from "./types";

const PLACEHOLDER_PATTERN = /\{([a-zA-Z0-9_]+)\}/g;

export function interpolateTemplate(
  template: string,
  params?: MessageParams,
): string {
  if (!params) {
    return template;
  }
  return template.replace(PLACEHOLDER_PATTERN, (match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, key)) {
      return match;
    }
    const value = params[key];
    return value === undefined ? match : String(value);
  });
}
