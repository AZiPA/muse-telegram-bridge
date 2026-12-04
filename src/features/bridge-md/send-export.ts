import { InputFile } from "grammy";
import type { Api } from "grammy";
import { translateMessage } from "../../i18n/translate";
import type { LocaleCode } from "../../i18n/types";

export interface SendMarkdownExportParams {
  readonly api: Api;
  readonly chatId: number;
  readonly locale: LocaleCode;
  readonly filename: string;
  readonly markdown: string;
}

export async function sendMarkdownExport(
  params: SendMarkdownExportParams,
): Promise<void> {
  const file = new InputFile(Buffer.from(params.markdown, "utf8"), params.filename);
  const caption = translateMessage(params.locale, "cmd.md.caption", {
    filename: params.filename,
  });
  await params.api.sendDocument(params.chatId, file, { caption });
}
