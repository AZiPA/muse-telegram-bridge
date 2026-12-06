<div dir="rtl">

[English](./README.md) | **فارسی**

# پل تلگرام Muse — کانال پیام‌رسان تلگرام خودمیزبان برای Muse

[![مستندات آنلاین](https://img.shields.io/badge/Docs-azipa.github.io%2Ffa-0ea5e9)](https://azipa.github.io/fa/projects/muse-telegram-bridge/)
![Bun 1.4.4](https://img.shields.io/badge/Bun-1.4.4-f472b6)
![TypeScript + grammY](https://img.shields.io/badge/Stack-TypeScript%20%2B%20grammY-3178c6)
![Ubuntu 24.04](https://img.shields.io/badge/Ubuntu-24.04-e95420)
[![مجوز: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-22c55e)](./LICENSE)

برای اتصال Muse به تلگرام، این پل تلگرام Muse یک کانال پیام‌رسان تلگرام برای Muse به‌صورت خودمیزبان است که با **معماری ماژولار TypeScript**، **Bun 1.4.4** و هسته **ربات تلگرام grammY و TypeScript** (**`220+` تست خودکار**) پیاده‌سازی شده است. این پروژه به‌عنوان جایگزین تلگرامی کانال واتساپ Muse در کنار کانال پیام‌رسان داخلی واتساپ آن عمل می‌کند و با ترکیب دیمون ترکیبی long-polling (`daemon.ts`)، حالت جایگزین تک‌اجرایی تحت نظارت هوک (`poll.ts` + `telegram-fallback.sh`) و ابزار خط‌فرمان ارسال پاسخ (`reply.ts`) روی یک **صف فایلی اتمیک** — بدون وب‌هوک و بدون پایگاه داده — اجرا می‌شود. پیام‌های غنی تلگرام، پشتیبانی خودکار RTL فارسی و تبادل دوطرفه رسانه به‌طور پیش‌فرض فراهم هستند.

## شروع سریع (بسته انتشار ← پل فعال)

1. **دانلود و استخراج نسخه (`v0.7.0`):** فایل‌های `muse-telegram-bridge-<version>.tar.gz` و `muse-telegram-bridge-<version>.tar.gz.sha256` را از [GitHub Releases](https://github.com/AZiPA/muse-telegram-bridge/releases) دریافت کنید، چک‌سام را بررسی کرده و در مسیر `~/workspace/telegram-bridge/ts/` روی Ubuntu 24.04 با **Bun `1.4.4`** استخراج نمایید (اطمینان حاصل کنید هیچ وب‌هوکی روی توکن `@BotFather` فعال نباشد).
2. **نصب و راستی‌آزمایی:** دستورهای `bun install --frozen-lockfile`، `chmod +x scripts/*.sh`، `bun run typecheck` و `bun test` را اجرا کنید.
3. **پیکربندی کلیدهای دسترسی:** فایل [`bridge.env.example`](./bridge.env.example) را در `../bridge.env` کپی کرده (`chmod 600`) و مقدارهای `TELEGRAM_BOT_TOKEN` و `ALLOWED_TELEGRAM_USER_ID` (و در صورت نیاز `ALLOWED_CHAT_ID`) را تنظیم کنید.
4. **آزمایش و فعال‌سازی هوک:** در تلگرام `/bridge ping` را بفرستید و `bun run poll` را اجرا کنید؛ سپس `scripts/telegram-fallback.sh` را به `~/hooks/scripts/telegram-fallback.sh` کپی کنید (`chmod +x`) تا نظارت بر دیمون و بیدار کردن workerهای Muse به‌صورت خودکار انجام شود.

</div>

```bash
sha256sum -c muse-telegram-bridge-v0.7.0.tar.gz.sha256
mkdir -p ~/workspace/telegram-bridge/ts && tar -xzf muse-telegram-bridge-v0.7.0.tar.gz -C ~/workspace/telegram-bridge/ts
cd ~/workspace/telegram-bridge/ts && bun install --frozen-lockfile && chmod +x scripts/*.sh
bun run typecheck && bun test
cp bridge.env.example ../bridge.env && chmod 600 ../bridge.env
# Edit ../bridge.env with TELEGRAM_BOT_TOKEN & ALLOWED_TELEGRAM_USER_ID, then send /bridge ping
bun run poll && cp scripts/telegram-fallback.sh ~/hooks/scripts/telegram-fallback.sh && chmod +x ~/hooks/scripts/telegram-fallback.sh
```

<div dir="rtl">

**نیاز به جزئیات کامل نصب دارید؟** برای استقرار با `rsync`، آزمون Acceptance Test #1 و اسکریپت‌های مدیریت دیمون (`start-daemon.sh` / `stop-daemon.sh`) به [راهنمای نصب و راه‌اندازی](https://azipa.github.io/fa/projects/muse-telegram-bridge/setup/) مراجعه کنید.

## ویژگی‌های کلیدی

- **دیمون ترکیبی + نظارت هوک:** دیمون long-polling (`Model B`) با قفل `flock`، پایش ضربان قلب (heartbeat)، بازگشت خودکار به حالت تک‌اجرایی (`Model A`)، دروازه `sequentialWake` و بازیابی پیام‌های صف خطا (`dead`) با `/bridge queue retry`.
- **پیام‌های غنی تلگرام و پشتیبانی خودکار RTL فارسی:** نردبان تحویل سه‌مرحله‌ای (`sendRichMessage` تا `32,768` نویسه ← فایل `.md` جایگزین ← تکه‌های ایمن برای جفت‌های surrogate) با تشخیص خودکار `is_rtl` (`>= 30%` حروف قوی راست‌به‌چپ) و رابط کاربری بومی انگلیسی/فارسی (`/bridge lang en|fa`).
- **رسانه دوطرفه و آلبوم‌های اتمیک:** پشتیبانی از `8` نوع رسانه ورودی با محافظ سه‌مرحله‌ای دانلود تا `<= 20 MB` و ادغام اتمیک آلبوم‌ها (`<= 10` مورد)، همراه با `--embed` خروجی (تا `50` مورد)، `--file` و `73` ایموجی رسمی واکنش (`--react`).
- **خروجی بدون افت کیفیت با یک لمس:** دکمه‌های درون‌خطی `📄 .md` و `📎 File` (و دستورهای `/bridge md` و `/bridge file`) با پشتوانه مخازن `sent-archive` و `sent-media` و هرس خودکار.
- **امنیت تک‌مالکی fail-closed و مدیریت زنده:** فهرست مجاز سخت‌گیرانه `user_id` + `chat_id`، خواندن fail-closed از `../bridge.env`، پاک‌سازی خودکار اسرار در لاگ‌ها، محافظ `realpathSync` برای فایل‌های `.env` خروجی، `12` زیردستور `/bridge` و `26` کلید تنظیمات اجرایی زنده.

## مرکز مستندات کامل

| راهنما | پوشش محتوا |
| --- | --- |
| [معرفی و معماری — پل تلگرام Muse](https://azipa.github.io/fa/projects/muse-telegram-bridge/) | معماری polling ترکیبی، چرخه عمر صف فایلی اتمیک و مقایسه با کانال واتساپ |
| [نصب و راه‌اندازی روی Ubuntu 24.04](https://azipa.github.io/fa/projects/muse-telegram-bridge/setup/) | بررسی بسته انتشار، استقرار با `rsync`، آزمون Acceptance Test #1 و اسکریپت‌های دیمون |
| [پیام‌های غنی، رسانه و ابزارها](https://azipa.github.io/fa/projects/muse-telegram-bridge/messaging-media/) | نردبان سه‌مرحله‌ای `sendRichMessage`، پشتیبانی خودکار RTL، آلبوم‌ها، `--embed`/`--file` و `TOOLS.md` |
| [دستورها و تنظیمات اجرایی](https://azipa.github.io/fa/projects/muse-telegram-bridge/commands-config/) | هر `12` زیردستور `/bridge`، تمام `26` کلید پیکربندی زنده، محافظ قفل‌شدگی و فلگ‌های `reply.ts` |
| [امنیت، نگهداری و عیب‌یابی](https://azipa.github.io/fa/projects/muse-telegram-bridge/security-operations/) | قوانین فهرست مجاز، حذف اسرار از لاگ‌ها، محافظت ضدنشت فایل، بازیابی صف و ثبت وقایع |

## مجوز

منتشرشده تحت مجوز [Mozilla Public License 2.0 (MPL-2.0)](./LICENSE).

</div>
