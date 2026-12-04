import type { MessageKey } from "../i18n/types";

export const FA_MESSAGES: Record<MessageKey, string> = {
  "cmd.help.header": "دستورهای پل تلگرام Muse:",
  "cmd.help.line": "{usage} — {description}",
  "cmd.help.usage": "/bridge help",
  "cmd.help.desc": "نمایش فهرست دستورهای پل",
  "cmd.unknown":
    "زیردستور ناشناخته: {subcommand}. برای راهنما دستور /bridge help را اجرا کنید.",

  "cmd.ping.usage": "/bridge ping",
  "cmd.ping.desc": "بررسی پاسخ‌گویی پل",
  "cmd.ping.reply": "پونگ (حالت {mode}، زمان کارکرد {uptimeSeconds} ثانیه).",

  "cmd.status.usage": "/bridge status",
  "cmd.status.desc": "نمایش حالت پل، وضعیت دیمون و تنظیمات اجرایی",
  "cmd.status.reply":
    "حالت: {mode}\nزبان: {locale}\nوضعیت مطلوب دیمون: {daemonDesired}\nحالت جایگزین (Fallback): {fallbackEnabled}\nشناسه فرآیند دیمون (PID): {daemonPid}\nضربان دیمون: {daemonHeartbeat}\nصف: inbox={inboxCount}، claims={claimsCount}، dead={deadCount}",
  "cmd.status.heartbeatAge": "{ageSeconds} ثانیه پیش ({state})",

  "cmd.fallback.usage": "/bridge fallback <on|off> [--force]",
  "cmd.fallback.desc": "تغییر وضعیت دریافت جایگزین (fallback)",
  "cmd.fallback.updated": "دریافت جایگزین روی {state} تنظیم شد.",

  "cmd.lang.usage": "/bridge lang <en|fa>",
  "cmd.lang.desc": "تغییر زبان پاسخ‌های پل",
  "cmd.lang.updated": "زبان به {locale} تغییر یافت.",

  "cmd.daemon.usage": "/bridge daemon <stop|start> [--force]",
  "cmd.daemon.desc": "شروع یا توقف دیمون پس‌زمینه",
  "cmd.daemon.started":
    "دیمون فعال شد. زمان انتظار پاک شد و در چرخه بعدی هوک اجرا خواهد شد.",
  "cmd.daemon.alreadyRunning":
    "دیمون فعال است و در حال حاضر در پس‌زمینه اجرا می‌شود.",
  "cmd.daemon.stopped": "دیمون غیرفعال شد. در صورت اجرا، درخواست توقف ثبت گردید.",

  "cmd.config.usage": "/bridge config <list|get|set|reset> ...",
  "cmd.config.desc": "مشاهده یا تغییر تنظیمات اجرایی",
  "cmd.config.listHeader": "تنظیمات اجرایی:",
  "cmd.config.listItem": "{key} = {value}",
  "cmd.config.listItemModified": "{key} = {value} ({modified})",
  "cmd.config.modifiedTag": "تغییریافته",
  "cmd.config.getReply":
    "{key} = {value} (پیش‌فرض: {defaultValue}؛ مجاز: {allowed})",
  "cmd.config.typeBoolean": "بولی (true/false/on/off)",
  "cmd.config.typeInteger": "عدد صحیح ({min}..{max})",
  "cmd.config.setSuccess": "تنظیم {key} به مقدار {value} به‌روزرسانی شد.",
  "cmd.config.resetKeySuccess": "تنظیم {key} به مقدار پیش‌فرض ({value}) بازنشانی شد.",
  "cmd.config.resetAllSuccess": "همه تنظیمات اجرایی به مقادیر پیش‌فرض بازنشانی شدند.",

  "cmd.logs.usage": "/bridge logs [count]",
  "cmd.logs.desc": "نمایش آخرین خط‌های گزارش دیمون",
  "cmd.logs.header": "آخرین گزارش‌های دیمون ({count} خط):",
  "cmd.logs.empty": "فایل گزارش دیمون خالی است یا وجود ندارد.",

  "cmd.queue.usage": "/bridge queue [retry <update_id>]",
  "cmd.queue.desc": "بررسی صف‌های پل یا تلاش مجدد برای پیام صف خطا",
  "cmd.queue.empty": "همه صف‌ها خالی هستند (inbox=0، claims=0، dead=0).",
  "cmd.queue.header":
    "خلاصه صف‌ها (inbox={inboxCount}، claims={claimsCount}، dead={deadCount}):",
  "cmd.queue.inboxSection": "صندوق ورودی (Inbox):",
  "cmd.queue.claimsSection": "در حال پردازش (Claims):",
  "cmd.queue.deadSection": "صف خطا (Dead):",
  "cmd.queue.inboxItem": "- #{updateId} ({ageSeconds} ثانیه): {preview}",
  "cmd.queue.inboxItemClaimed":
    "- #{updateId} ({ageSeconds} ثانیه، در حال پردازش): {preview}",
  "cmd.queue.claimItem":
    "- #{updateId} (تلاش‌ها={attempts}، {remainingSeconds} ثانیه مانده)",
  "cmd.queue.claimItemExpired": "- #{updateId} (تلاش‌ها={attempts}، منقضی)",
  "cmd.queue.deadItem": "- #{updateId} ({ageSeconds} ثانیه): {preview}",
  "cmd.queue.truncated": "... (کوتاه شده)",
  "cmd.queue.retrySuccess": "پیام #{updateId} از صف خطا به صندوق ورودی بازگردانده شد.",
  "cmd.queue.retryNotFound": "پیام #{updateId} در صف خطا یافت نشد.",
  "cmd.queue.retryAlreadyInInbox":
    "پیام #{updateId} هم‌اکنون در صندوق ورودی وجود دارد؛ نسخه صف خطا دست‌نخورده باقی ماند.",

  "cmd.md.usage": "/bridge md [filename]",
  "cmd.md.desc": "دریافت پاسخ به‌صورت فایل Markdown (.md)",
  "cmd.md.caption": "خروجی Markdown ({filename})",
  "cmd.md.notFound": "پاسخ آرشیوشده‌ای برای خروجی Markdown یافت نشد.",
  "cmd.md.invalidUsage": "ورودی نامعتبر است. نحوه استفاده: {usage}",

  "cmd.file.usage": "/bridge file",
  "cmd.file.description":
    "ارسال مجدد فایل‌های رسانه‌ای اصلی بدون فشرده‌سازی به‌صورت سند",
  "cmd.file.invalidUsage": "ورودی نامعتبر است. نحوه استفاده: {usage}",
  "cmd.file.notFound":
    "فایل رسانه‌ای اصلی آرشیوشده‌ای برای این پیام یافت نشد.",
  "cmd.file.exportCaptionSingle": "فایل اصلی ({filename})",
  "cmd.file.exportCaptionAlbum": "فایل‌های اصلی ({count} مورد، بخش {part}/{total})",

  "cmd.media.usage": "/bridge media [status|clean]",
  "cmd.media.description": "نمایش وضعیت حافظه رسانه یا پاک‌سازی رسانه‌های ذخیره‌شده",
  "cmd.media.invalidUsage": "ورودی نامعتبر است. نحوه استفاده: {usage}",
  "cmd.media.status":
    "وضعیت حافظه رسانه:\nدانلود رسانه: {mediaEnabled}\nدکمه فایل: {fileButtonEnabled}\nورودی: {inboundEntries} مورد، {inboundFiles} فایل ({inboundSize})\nخروجی: {outboundEntries} مورد، {outboundFiles} فایل ({outboundSize})\nمصرف کل: {totalSize} از {maxMb} مگابایت ({totalEntries}/{maxEntries} مورد)\nنگهداری: {hours} ساعت | قدیمی‌ترین: {oldestAge}",
  "cmd.media.cleaned":
    "حافظه رسانه پاک‌سازی شد: {removedEntries} مورد حذف و {freedSize} آزاد شد.",

  "media.disabled":
    "دانلود رسانه در حال حاضر غیرفعال است. برای فعال‌سازی دستور /bridge config set mediaEnabled true را اجرا کنید.",
  "media.tooLarge": "حجم فایل برای دانلود بیش از حد مجاز است (حداکثر: {maxMb} مگابایت).",
  "media.downloadFailed":
    "دانلود این فایل رسانه‌ای از تلگرام ممکن نشد. لطفاً دوباره ارسال کنید.",

  "state.enabled": "فعال",
  "state.disabled": "غیرفعال",
  "state.running": "در حال اجرا",
  "state.stopped": "متوقف",
  "state.stale": "منقضی",
  "state.none": "ندارد",

  "error.lockout":
    "عملیات مسدود شد: غیرفعال کردن هم‌زمان دیمون و حالت جایگزین دسترسی از راه دور را قطع می‌کند. برای اعمال اجباری از --force استفاده کنید.",
  "error.lockoutForced":
    "هشدار: هر دو حالت دیمون و جایگزین غیرفعال شدند (--force اعمال شد). برای فعال‌سازی مجدد دسترسی محلی SSH لازم است.",
  "error.invalidArgs": "ورودی نامعتبر است. نحوه استفاده: {usage}",
  "error.unknownConfigKey":
    "کلید تنظیم ناشناخته: {key}. برای مشاهده کلیدهای معتبر دستور /bridge config list را اجرا کنید.",
  "error.invalidConfigValue": "مقدار نامعتبر برای {key}: {reason}",
  "error.internal": "هنگام پردازش دستور شما خطای داخلی رخ داد.",

  "mdButtonLabel": "📄 .md",
  "mdAutoCaption": "پاسخ کامل به‌صورت فایل Markdown پیوست شده است.",
  "fileButtonLabel": "📎 File",
};
