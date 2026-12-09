<div dir="rtl">

[English](./README.md) | **فارسی**

# پل تلگرام Muse — کانال پیام‌رسان تلگرام خودمیزبان برای Muse

[![مستندات آنلاین](https://img.shields.io/badge/Docs-azipa.github.io%2Ffa-0ea5e9)](https://azipa.github.io/fa/projects/muse-telegram-bridge/)
![Bun 1.4.4](https://img.shields.io/badge/Bun-1.4.4-f472b6)
![TypeScript + grammY](https://img.shields.io/badge/Stack-TypeScript%20%2B%20grammY-3178c6)
![Ubuntu 24.04](https://img.shields.io/badge/Ubuntu-24.04-e95420)
[![مجوز: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-22c55e)](./LICENSE)

پل خودمیزبان تلگرام برای **Muse** که با **TypeScript، Bun `1.4.4` و grammY** (`220+` تست خودکار) ساخته شده است و پشتیبانی از تلگرام را در کنار کانال پیام‌رسان داخلی واتساپ در اختیار شما می‌گذارد. این پروژه با ترکیب دیمون long-polling (`daemon.ts`)، حالت جایگزین تک‌اجرایی تحت نظارت هوک (`poll.ts` + `telegram-fallback.sh`) و ابزار خط‌فرمان ارسال پاسخ (`reply.ts`) روی یک صف فایلی اتمیک کار می‌کند — بدون وب‌هوک و بدون پایگاه داده. پیام‌های غنی تلگرام، تشخیص خودکار RTL و تبادل دوطرفه رسانه به‌طور پیش‌فرض در آن فراهم هستند.

## شروع سریع (Muse خودش آن را نصب می‌کند)

دستیار Muse پل را مستقیماً داخل ماشین مجازی Ubuntu 24.04 خود با نصب‌کننده تکرارپذیر [`scripts/setup.sh`](./scripts/setup.sh) نصب و ارتقا می‌دهد — بدون نیاز به ترمینال محلی و بدون `curl | bash` (هر روش پیش از اجرا یک نسخه قفل‌شده را راستی‌آزمایی می‌کند).

1. **آماده‌سازی محلی `bridge.env`:** فایل [`bridge.env.example`](./bridge.env.example) را در `bridge.env` کپی کنید و مقادیر `TELEGRAM_BOT_TOKEN` (بدون وب‌هوک فعال روی `@BotFather`) و `ALLOWED_TELEGRAM_USER_ID` (و در صورت نیاز `ALLOWED_CHAT_ID`) را وارد نمایید. **هرگز توکن خود را به‌صورت متن در چت وارد نکنید** — فایل `bridge.env` را فقط به‌عنوان فایل پیوست ارسال کنید.
2. **ارسال پرامپت نصب به Muse:** بخش **پرامپت نصب تازه** در زیر را باز کنید، روش دریافت را انتخاب کنید (**روش A**: تاربال تاییدشده GitHub Release — پیشنهادی؛ **روش C**: پیوست آفلاین `.tar.gz` همراه با فایل `.sha256` یا هش آن برای صفر دسترسی خروجی به گیت‌هاب؛ **روش B**: کلون کم‌عمق تگ با `git clone`)، مقدار `<VERSION>` (برای نمونه `v0.7.2`) را جایگزین کنید، فایل `bridge.env` را پیوست کرده و برای Muse بفرستید.
3. **تایید و آزمایش:** کارت‌های یک‌باره دسترسی شبکه (`github.com`، `release-assets.githubusercontent.com` و `api.telegram.org` — یا تنها `api.telegram.org` در روش C) را تایید کنید، منتظر بمانید تا Muse هوک `5` ثانیه‌ای `telegram-fallback` را با [`prompts/worker-prompt.md`](./prompts/worker-prompt.md) ثبت کند و در تلگرام دستور `/bridge ping` را بفرستید (برای فارسی‌سازی پیام‌های ربات از `/bridge lang fa` استفاده کنید).

<details>
<summary><strong>پرامپت نصب تازه برای Muse (برای باز کردن و کپی کلیک کنید)</strong></summary>

<div dir="ltr">

```text
Install Muse Telegram Bridge version <VERSION> (e.g. v0.7.2) from AZiPA/muse-telegram-bridge using Method [A | C | B].

Rules:
- Never use system temp directories; stage exclusively under ~/workspace/telegram-bridge/.staging/ and delete it when finished.
- Never print, log, or read secret values inside bridge.env.

Steps:
1. Credentials (if I attached bridge.env in this message): install it unread BEFORE running setup.sh so setup.sh validates it in one pass:
   mkdir -p ~/workspace/telegram-bridge
   install -m 600 <attached_bridge_env_path> ~/workspace/telegram-bridge/bridge.env
   (Do NOT open, cat, or print its contents — only key names will be checked.)
2. Obtain and stage <VERSION> into ~/workspace/telegram-bridge/.staging/:
   - Method A: download muse-telegram-bridge-<VERSION>.tar.gz and .sha256 from https://github.com/AZiPA/muse-telegram-bridge/releases/download/<VERSION>/, verify with `sha256sum -c`, and extract via `mkdir -p .staging/extract && tar --no-same-owner -xzf muse-telegram-bridge-<VERSION>.tar.gz -C .staging/extract` (`--no-same-owner` prevents ownership warnings on Muse's shared setgid workspace mount).
   - Method C: copy my attached muse-telegram-bridge-<VERSION>.tar.gz into .staging/ and verify completely offline using either my attached .sha256 file (`sha256sum -c`) or the expected SHA-256 hash I pasted below, then extract via `mkdir -p .staging/extract && tar --no-same-owner -xzf muse-telegram-bridge-<VERSION>.tar.gz -C .staging/extract` (`--no-same-owner` prevents ownership warnings on Muse's shared setgid workspace mount).
   - Method B: run `git clone --depth 1 --branch <VERSION> https://github.com/AZiPA/muse-telegram-bridge.git ~/workspace/telegram-bridge/.staging/repo`.
3. Run the installer and stop immediately if verification fails:
   bash <staged_dir>/scripts/setup.sh --install-to ~/workspace/telegram-bridge/ts
   Remove ~/workspace/telegram-bridge/.staging/ once setup succeeds.
4. Check the setup.sh KEY=value summary:
   - If BRIDGE_ENV_PRESENT=false or BRIDGE_ENV_VALID=false (for example, if I have not attached bridge.env yet), pause before enabling the hook and ask me to attach bridge.env as a file (never pasted in chat), then install it unread with `install -m 600` and re-run `cd ~/workspace/telegram-bridge/ts && ./scripts/setup.sh`.
5. Once BRIDGE_ENV_PRESENT=true and BRIDGE_ENV_VALID=true:
   - Read ~/workspace/telegram-bridge/ts/prompts/worker-prompt.md verbatim, and substitute `<telegram_side_chat_id>` (the dedicated Telegram side chat ID) and `<main_chat_id>` (the main Muse chat ID) with this workspace's real IDs when calling hooks.add.
   - Register a 5-second hook via hooks.add named `telegram-fallback` pointing to ~/hooks/scripts/telegram-fallback.sh in that dedicated side chat, using the substituted contents of prompts/worker-prompt.md as the worker prompt.
   - Run hooks dry_run, verify clean output, then enable the hook.
   - Only after hooks.add succeeds, record the synced prompt hash:
     cd ~/workspace/telegram-bridge/ts && ./scripts/setup.sh --mark-prompt-synced
6. Report SETUP_STATUS, HOOK_SCRIPT_UPDATED, BRIDGE_ENV_PRESENT, BRIDGE_ENV_VALID, WORKER_PROMPT_SHA256, and confirm readiness for a `/bridge ping` smoke test on Telegram.
```

</div>

</details>

<details>
<summary><strong>پرامپت ارتقا برای Muse (برای باز کردن و کپی کلیک کنید)</strong></summary>

<div dir="ltr">

```text
Upgrade my existing Muse Telegram Bridge installation to version <VERSION> (e.g. v0.7.2) from AZiPA/muse-telegram-bridge using Method [A | C | B].

Rules:
- Strictly preserve ~/workspace/telegram-bridge/bridge.env, ~/workspace/telegram-bridge/state/, and ~/workspace/telegram-bridge/TOOLS.local.md.
- Never use system temp directories; stage exclusively under ~/workspace/telegram-bridge/.staging/ and delete it when finished.
- Never print, log, or read secret values inside bridge.env.

Steps:
1. Temporarily disable the 5-second `telegram-fallback` hook so it does not restart the old daemon mid-upgrade.
2. Stage <VERSION> into ~/workspace/telegram-bridge/.staging/:
   - Method A: download muse-telegram-bridge-<VERSION>.tar.gz and .sha256 from https://github.com/AZiPA/muse-telegram-bridge/releases/download/<VERSION>/, verify with `sha256sum -c`, and extract via `mkdir -p .staging/extract && tar --no-same-owner -xzf muse-telegram-bridge-<VERSION>.tar.gz -C .staging/extract` (`--no-same-owner` prevents ownership warnings on Muse's shared setgid workspace mount).
   - Method C: copy my attached muse-telegram-bridge-<VERSION>.tar.gz into .staging/ and verify completely offline using either my attached .sha256 file (`sha256sum -c`) or the expected SHA-256 hash I pasted below, then extract via `mkdir -p .staging/extract && tar --no-same-owner -xzf muse-telegram-bridge-<VERSION>.tar.gz -C .staging/extract` (`--no-same-owner` prevents ownership warnings on Muse's shared setgid workspace mount).
   - Method B: shallow clone `git clone --depth 1 --branch <VERSION> https://github.com/AZiPA/muse-telegram-bridge.git ~/workspace/telegram-bridge/.staging/repo`.
3. Run the upgrader (stops the old daemon best-effort, syncs allowlisted files with automatic rollback on failure, runs typecheck + tests, and backs up the hook script before replacing if changed):
   bash <staged_dir>/scripts/setup.sh --install-to ~/workspace/telegram-bridge/ts
   If it fails, report the error without re-enabling broken changes. If it succeeds, remove ~/workspace/telegram-bridge/.staging/.
4. Inspect WORKER_PROMPT_CHANGED in the setup.sh output:
   - If WORKER_PROMPT_CHANGED=true: read ~/workspace/telegram-bridge/ts/prompts/worker-prompt.md, substitute `<telegram_side_chat_id>` and `<main_chat_id>` using the existing installation's chat IDs (preserving them from the currently registered `telegram-fallback` hook), call hooks.update to update the `telegram-fallback` worker prompt, and ONLY after hooks.update succeeds run:
     cd ~/workspace/telegram-bridge/ts && ./scripts/setup.sh --mark-prompt-synced
   - If WORKER_PROMPT_CHANGED=false: skip hooks.update and --mark-prompt-synced.
5. Re-enable the 5-second `telegram-fallback` hook, wait a few seconds, and verify health:
   - Confirm the daemon process is running (`ps` showing src/cli/daemon.ts).
   - Check the tail of ~/workspace/telegram-bridge/state/daemon.log for clean startup (no secrets).
   - Confirm state/inbox/, state/claims/, and state/dead/ queues are empty (or report any pending items).
6. Summarize the upgrade version, HOOK_SCRIPT_UPDATED, WORKER_PROMPT_CHANGED, TOOLS_LOCAL_PRESENT, and health check result.
```

</div>

</details>

**به دستورهای دستی Bash یا ابزارهای سفارشی VM نیاز دارید؟** برای دستورهای روش‌های A/C/B، فلگ‌های `scripts/setup.sh`، سفارشی‌سازی محلی `TOOLS.local.md` و اسکریپت‌های مدیریت دیمون (`start-daemon.sh` / `stop-daemon.sh`) به [راهنمای نصب و راه‌اندازی](https://azipa.github.io/fa/projects/muse-telegram-bridge/setup/) مراجعه کنید (پرامپت‌های بالا برای دقت ابزارها به انگلیسی نگه داشته شده‌اند و فایل‌های `bridge.env`، `state/` و `TOOLS.local.md` در ارتقا حفظ می‌شوند).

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
| [نصب و راه‌اندازی روی Ubuntu 24.04](https://azipa.github.io/fa/projects/muse-telegram-bridge/setup/) | `scripts/setup.sh`، روش‌های A/C/B، پرامپت‌های Muse، `worker-prompt.md` و اسکریپت‌های دیمون |
| [پیام‌های غنی، رسانه و ابزارها](https://azipa.github.io/fa/projects/muse-telegram-bridge/messaging-media/) | نردبان سه‌مرحله‌ای `sendRichMessage`، پشتیبانی خودکار RTL، آلبوم‌ها، `--embed`/`--file`، `TOOLS.md` و `TOOLS.local.md` |
| [دستورها و تنظیمات اجرایی](https://azipa.github.io/fa/projects/muse-telegram-bridge/commands-config/) | هر `12` زیردستور `/bridge`، تمام `26` کلید پیکربندی زنده، محافظ قفل‌شدگی و فلگ‌های `reply.ts` |
| [امنیت، نگهداری و عیب‌یابی](https://azipa.github.io/fa/projects/muse-telegram-bridge/security-operations/) | قوانین فهرست مجاز، حذف اسرار از لاگ‌ها، محافظت ضدنشت فایل، بازیابی صف و ثبت وقایع |

## مجوز

منتشرشده تحت مجوز [Mozilla Public License 2.0 (MPL-2.0)](./LICENSE).

</div>
