import type { Api } from "grammy";
import { resolveRuntimeConfig } from "../../config/load-runtime";
import type { BridgeReplyOptions, FeatureDeps } from "../../core/feature-contract";
import { translateMessage } from "../../i18n/translate";
import { deliverOutboundMessage } from "../reply-sender/deliver-message";
import { createTelegramTransport } from "../reply-sender/transport";
import { formatBridgeRichReply } from "./format-rich-reply";

const BRIDGE_OUTPUT_FILENAME = "bridge-output.md";

export function createBridgeReply(
  chatId: number,
  api: Api,
  deps: FeatureDeps,
): (text: string, options?: BridgeReplyOptions) => Promise<void> {
  const transport = createTelegramTransport(api);
  return async (text: string, options?: BridgeReplyOptions): Promise<void> => {
    const config = resolveRuntimeConfig(deps.paths.configOverridesFile);
    const locale = options?.locale ?? config.locale;
    const deliveryConfig =
      locale === config.locale ? config : { ...config, locale };
    const outboundText = config.richMessagesEnabled
      ? formatBridgeRichReply(text)
      : text;
    const result = await deliverOutboundMessage({
      chatId,
      text: outboundText,
      config: deliveryConfig,
      transport,
      isRtl: locale === "fa",
      ...(options?.allowMdButton !== undefined
        ? { allowMdButton: options.allowMdButton }
        : {}),
      filename: BRIDGE_OUTPUT_FILENAME,
      caption: translateMessage(locale, "mdAutoCaption"),
      mdButtonLabel: translateMessage(locale, "mdButtonLabel"),
      ...(options?.archive !== false
        ? {
            archive: {
              archiveDir: deps.paths.sentArchiveDir,
              maxEntries: config.sentArchiveMaxEntries,
            },
          }
        : {}),
      botToken: deps.env.botToken,
    });
    if (!result.ok) {
      throw new Error(`Failed to deliver bridge command reply: ${result.error}`);
    }
  };
}
