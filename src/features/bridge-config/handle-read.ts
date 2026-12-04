import { DEFAULT_RUNTIME_CONFIG } from "../../config/defaults";
import { loadConfigOverrides, resolveRuntimeConfig } from "../../config/load-runtime";
import { CONFIG_KEYS, CONFIG_SCHEMA, isConfigKey } from "../../config/schema";
import type { BridgeCommandContext } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import { formatSchemaConstraint } from "./format-schema";

export async function handleConfigList(
  commandCtx: BridgeCommandContext,
): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  const overrides = loadConfigOverrides(deps.paths.configOverridesFile);
  const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
  const modifiedTag = translateMessage(locale, "cmd.config.modifiedTag");
  const lines = [translateMessage(locale, "cmd.config.listHeader")];
  for (const key of CONFIG_KEYS) {
    const isModified = Object.prototype.hasOwnProperty.call(overrides, key);
    lines.push(
      isModified
        ? translateMessage(locale, "cmd.config.listItemModified", {
            key,
            value: String(config[key]),
            modified: modifiedTag,
          })
        : translateMessage(locale, "cmd.config.listItem", {
            key,
            value: String(config[key]),
          }),
    );
  }
  await reply(lines.join("\n"));
}

export async function handleConfigGet(
  commandCtx: BridgeCommandContext,
  rawKey: string,
): Promise<void> {
  const { locale, deps, reply } = commandCtx;
  if (!isConfigKey(rawKey)) {
    await reply(translateMessage(locale, "error.unknownConfigKey", { key: rawKey }));
    return;
  }
  const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
  const allowed = formatSchemaConstraint(locale, CONFIG_SCHEMA[rawKey]);
  await reply(
    translateMessage(locale, "cmd.config.getReply", {
      key: rawKey,
      value: String(config[rawKey]),
      defaultValue: String(DEFAULT_RUNTIME_CONFIG[rawKey]),
      allowed,
    }),
  );
}
