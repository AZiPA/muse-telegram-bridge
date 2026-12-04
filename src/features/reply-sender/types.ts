import type { ReactionType, ReactionTypeEmoji } from "grammy/types";
import type { DeliveryMode } from "./deliver-message";
import type { DeliveryTransport } from "./transport";
import type { OutboundMediaKind } from "./validate-outbound-file";

export type ReactionEmoji = ReactionTypeEmoji["emoji"];

export type OutboundMediaTypeArg = "auto" | OutboundMediaKind;

export interface EmbedFileArg {
  readonly id: string;
  readonly path: string;
}

export interface ReplyArgs {
  readonly updateId: number;
  readonly react?: string;
  readonly reactOnly?: string;
  readonly embeds?: readonly EmbedFileArg[];
  readonly files?: readonly string[];
  readonly mediaType?: OutboundMediaTypeArg;
  readonly caption?: string;
}

export type SendMessageFn = (
  chatId: number,
  text: string,
) => Promise<{ readonly message_id: number }>;

export type SetMessageReactionFn = (
  chatId: number,
  messageId: number,
  reaction: ReactionType[],
) => Promise<true>;

export type SleepFn = (ms: number) => Promise<void>;

export type ReplySuccessMode = DeliveryMode | "media";

export interface ReplyTextSuccessResult {
  readonly ok: true;
  readonly mode: ReplySuccessMode;
  readonly message_ids: number[];
  readonly reacted?: boolean;
}

export interface ReactOnlySuccessResult {
  readonly ok: true;
  readonly reacted: true;
  readonly emoji: ReactionEmoji;
}

export type ReplySuccessResult = ReplyTextSuccessResult | ReactOnlySuccessResult;

export interface ReplyFailureResult {
  readonly ok: false;
  readonly error: string;
  readonly sent_message_ids?: readonly number[];
}

export type ReplyResult = ReplySuccessResult | ReplyFailureResult;

export interface RunReplyDeps {
  readonly bridgeRoot: string;
  readonly updateId: number;
  readonly text?: string;
  readonly react?: string;
  readonly reactOnly?: string;
  readonly embeds?: readonly EmbedFileArg[];
  readonly files?: readonly string[];
  readonly mediaType?: OutboundMediaTypeArg;
  readonly caption?: string;
  readonly sendMessage?: SendMessageFn;
  readonly transport?: DeliveryTransport;
  readonly setMessageReaction?: SetMessageReactionFn;
  readonly sleep?: SleepFn;
  readonly now?: () => number;
  readonly deliveryDeadlineMs?: number;
}
