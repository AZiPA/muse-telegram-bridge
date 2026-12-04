import { Api } from "grammy";
import { translateMessage } from "../../i18n";
import { deleteInboxAndClaim } from "../../state";
import type { SentMediaArchiveConfig } from "./archive-sent-media";
import { deliverEmbeddedRichMessage } from "./deliver-embedded";
import type { EmbeddedRichFile } from "./deliver-embedded";
import { deliverOutboundFiles } from "./deliver-files";
import { deliverOutboundMessage } from "./deliver-message";
import {
  EMBED_ID_PATTERN,
  isOutboundMediaTypeArg,
  MAX_RICH_MEDIA_EMBEDS,
  MAX_TELEGRAM_CAPTION_CHARS,
} from "./parse-args";
import { failReply, resolveReplyTarget } from "./resolve-target";
import {
  createDeliveryDeadline,
  DEFAULT_DELIVERY_DEADLINE_MS,
} from "./retry-call";
import { runBestEffortReaction } from "./run-best-effort-reaction";
import { runReactOnly } from "./run-react-only";
import { createTelegramTransport } from "./transport";
import type { DeliveryTransport } from "./transport";
import type {
  ReplyFailureResult,
  ReplyResult,
  ReplySuccessMode,
  RunReplyDeps,
  SendMessageFn,
  SetMessageReactionFn,
} from "./types";
import { validateAndReadOutboundFile } from "./validate-outbound-file";
import type { ValidatedOutboundFile } from "./validate-outbound-file";

function createLegacyPlainTransport(sendMessage: SendMessageFn): DeliveryTransport {
  return {
    sendRichMessage() {
      return Promise.reject(
        new Error("Legacy sendMessage adapter does not support sendRichMessage"),
      );
    },
    sendMessage(chatId, text) {
      return sendMessage(chatId, text);
    },
    sendDocument() {
      return Promise.reject(
        new Error("Legacy sendMessage adapter does not support sendDocument"),
      );
    },
  };
}

function validateReplyDepsOptions(deps: RunReplyDeps): string | null {
  if (deps.react !== undefined && deps.reactOnly !== undefined) {
    return "Cannot specify both --react and --react-only";
  }

  const embeds = deps.embeds ?? [];
  const files = deps.files ?? [];
  const hasMediaFlags =
    embeds.length > 0 ||
    files.length > 0 ||
    deps.mediaType !== undefined ||
    deps.caption !== undefined;

  if (deps.reactOnly !== undefined) {
    if (hasMediaFlags) {
      return "Cannot combine --react-only with --embed, --file, --media-type, or --caption";
    }
    return null;
  }

  if (deps.mediaType !== undefined && !isOutboundMediaTypeArg(deps.mediaType)) {
    return `Invalid --media-type value: ${String(deps.mediaType)}`;
  }
  if (
    deps.caption !== undefined &&
    deps.caption.length > MAX_TELEGRAM_CAPTION_CHARS
  ) {
    return `Caption exceeds Telegram ${MAX_TELEGRAM_CAPTION_CHARS}-character limit`;
  }
  if ((deps.mediaType !== undefined || deps.caption !== undefined) && files.length === 0) {
    return "--media-type and --caption require at least one --file";
  }
  if (embeds.length > MAX_RICH_MEDIA_EMBEDS) {
    return `Too many --embed items (max ${MAX_RICH_MEDIA_EMBEDS})`;
  }

  const seenEmbedIds = new Set<string>();
  for (const embed of embeds) {
    if (!EMBED_ID_PATTERN.test(embed.id)) {
      return `Invalid --embed id: ${embed.id}`;
    }
    if (seenEmbedIds.has(embed.id)) {
      return `Duplicate --embed id: ${embed.id}`;
    }
    if (embed.path.trim().length === 0) {
      return `Empty file path for --embed id: ${embed.id}`;
    }
    seenEmbedIds.add(embed.id);
  }

  for (const filePath of files) {
    if (filePath.trim().length === 0) {
      return "Empty file path provided to --file";
    }
  }

  const hasText = (deps.text ?? "").trim().length > 0;
  if (embeds.length > 0 && !hasText) {
    return "Non-empty reply text is required when using --embed";
  }
  if (!hasText && files.length === 0) {
    return "Reply text is empty";
  }
  return null;
}

function preloadOutboundMedia(
  deps: RunReplyDeps,
  blockedEnvPath: string,
  botToken: string,
):
  | {
      readonly ok: true;
      readonly embeds: readonly EmbeddedRichFile[];
      readonly files: readonly ValidatedOutboundFile[];
    }
  | ReplyFailureResult {
  const validatedEmbeds: EmbeddedRichFile[] = [];
  const validatedFiles: ValidatedOutboundFile[] = [];

  try {
    for (const embed of deps.embeds ?? []) {
      const file = validateAndReadOutboundFile(embed.path, blockedEnvPath);
      validatedEmbeds.push({ id: embed.id, file });
    }
    for (const filePath of deps.files ?? []) {
      validatedFiles.push(validateAndReadOutboundFile(filePath, blockedEnvPath));
    }
  } catch (error) {
    return failReply(
      "Outbound file validation failed",
      error,
      botToken,
    );
  }

  return { ok: true, embeds: validatedEmbeds, files: validatedFiles };
}

export async function runReply(deps: RunReplyDeps): Promise<ReplyResult> {
  const precheckError = validateReplyDepsOptions(deps);
  if (precheckError !== null && precheckError !== "Reply text is empty") {
    return failReply(precheckError);
  }

  const target = resolveReplyTarget(deps.bridgeRoot, deps.updateId);
  if (!target.ok) return target;

  if (precheckError !== null) {
    return failReply(precheckError, undefined, target.env.botToken);
  }

  let cachedApi: Api | undefined;
  const resolveApi = (): Api => {
    cachedApi ??= new Api(target.env.botToken);
    return cachedApi;
  };
  const resolveReactionSender = (): SetMessageReactionFn =>
    deps.setMessageReaction ??
    ((chatId, messageId, reaction) =>
      resolveApi().setMessageReaction(chatId, messageId, reaction));

  if (deps.reactOnly !== undefined) {
    return runReactOnly({
      record: target.record,
      rawEmoji: deps.reactOnly,
      botToken: target.env.botToken,
      setMessageReaction: resolveReactionSender(),
      ...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}),
    });
  }

  const preloaded = preloadOutboundMedia(
    deps,
    target.paths.bridgeEnv,
    target.env.botToken,
  );
  if (!preloaded.ok) {
    return preloaded;
  }

  const useLegacySendMessage =
    deps.transport === undefined && deps.sendMessage !== undefined;
  const transport = useLegacySendMessage
    ? createLegacyPlainTransport(deps.sendMessage!)
    : (deps.transport ?? createTelegramTransport(resolveApi()));
  const deliveryConfig = useLegacySendMessage
    ? { ...target.config, richMessagesEnabled: false }
    : target.config;

  const now = deps.now ?? Date.now;
  const deadline = createDeliveryDeadline(
    deps.deliveryDeadlineMs ?? DEFAULT_DELIVERY_DEADLINE_MS,
    now,
  );
  const text = deps.text ?? "";
  const hasText = text.trim().length > 0;
  const sentMediaArchive: SentMediaArchiveConfig = {
    mediaDir: target.paths.mediaDir,
    sentMediaDir: target.paths.sentMediaDir,
    retentionHours: target.config.mediaRetentionHours,
    maxStorageMb: target.config.mediaMaxStorageMb,
    maxEntries: target.config.mediaMaxEntries,
    updateId: deps.updateId,
  };
  const mdButtonLabel = translateMessage(target.config.locale, "mdButtonLabel");
  const fileButtonLabel = translateMessage(target.config.locale, "fileButtonLabel");

  const sentMessageIds: number[] = [];
  let resolvedMode: ReplySuccessMode = "media";

  if (preloaded.embeds.length > 0) {
    const embedDelivery = await deliverEmbeddedRichMessage({
      chatId: target.record.chat_id,
      text,
      embeds: preloaded.embeds,
      config: deliveryConfig,
      transport,
      deadline,
      filename: `muse-${deps.updateId}.md`,
      caption: translateMessage(target.config.locale, "mdAutoCaption"),
      mdButtonLabel,
      fileButtonLabel,
      archive: {
        archiveDir: target.paths.sentArchiveDir,
        maxEntries: target.config.sentArchiveMaxEntries,
        updateId: deps.updateId,
      },
      sentMediaArchive,
      botToken: target.env.botToken,
      ...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}),
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    });

    if (!embedDelivery.ok) {
      return failReply(
        `Failed sending reply for update ${deps.updateId}: ${embedDelivery.error}`,
        undefined,
        target.env.botToken,
        embedDelivery.sent_message_ids,
      );
    }
    resolvedMode = embedDelivery.mode;
    sentMessageIds.push(...embedDelivery.message_ids);
  } else if (hasText) {
    const delivery = await deliverOutboundMessage({
      chatId: target.record.chat_id,
      text,
      config: deliveryConfig,
      transport,
      deadline,
      filename: `muse-${deps.updateId}.md`,
      caption: translateMessage(target.config.locale, "mdAutoCaption"),
      mdButtonLabel,
      archive: {
        archiveDir: target.paths.sentArchiveDir,
        maxEntries: target.config.sentArchiveMaxEntries,
        updateId: deps.updateId,
      },
      botToken: target.env.botToken,
      ...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}),
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    });

    if (!delivery.ok) {
      if (delivery.error === "empty_text") {
        return failReply("Reply text is empty", undefined, target.env.botToken);
      }
      return failReply(
        `Failed sending reply for update ${deps.updateId}: ${delivery.error}`,
        undefined,
        target.env.botToken,
        delivery.sent_message_ids,
      );
    }
    resolvedMode = delivery.mode;
    sentMessageIds.push(...delivery.message_ids);
  }

  if (preloaded.files.length > 0) {
    const fileDelivery = await deliverOutboundFiles({
      chatId: target.record.chat_id,
      files: preloaded.files,
      mediaType: deps.mediaType ?? "auto",
      ...(!hasText && deps.caption !== undefined ? { caption: deps.caption } : {}),
      config: deliveryConfig,
      fileButtonLabel,
      transport,
      deadline,
      sentMediaArchive,
      botToken: target.env.botToken,
      ...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}),
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    });

    if (!fileDelivery.ok) {
      const partialIds = [
        ...sentMessageIds,
        ...(fileDelivery.sent_message_ids ?? []),
      ];
      return failReply(
        `Failed sending media for update ${deps.updateId}: ${fileDelivery.error}`,
        undefined,
        target.env.botToken,
        partialIds,
      );
    }
    sentMessageIds.push(...fileDelivery.message_ids);
  }

  deleteInboxAndClaim(target.paths, deps.updateId);
  if (deps.react === undefined) {
    return { ok: true, mode: resolvedMode, message_ids: sentMessageIds };
  }
  const reacted = await runBestEffortReaction(
    target.record,
    deps.react,
    target.env.botToken,
    resolveReactionSender(),
    deps.sleep,
  );
  return {
    ok: true,
    mode: resolvedMode,
    message_ids: sentMessageIds,
    reacted,
  };
}
