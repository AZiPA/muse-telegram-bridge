**English** | [فارسی](./README.fa.md)

# Muse Telegram Bridge — Self-Hosted Telegram Messaging Channel for Muse

[![Live Docs](https://img.shields.io/badge/Live%20Docs-azipa.github.io-0ea5e9)](https://azipa.github.io/projects/muse-telegram-bridge/)
![Bun 1.4.4](https://img.shields.io/badge/Bun-1.4.4-f472b6)
![TypeScript + grammY](https://img.shields.io/badge/Stack-TypeScript%20%2B%20grammY-3178c6)
![Ubuntu 24.04](https://img.shields.io/badge/Ubuntu-24.04-e95420)
[![License: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-22c55e)](./LICENSE)

Connect Muse to Telegram with a self-hosted Telegram bridge and Muse messaging channel for Telegram built on a **modular TypeScript architecture**, **Bun 1.4.4**, and a **grammY TypeScript bot** runtime (**`220+` automated tests**). Designed as a native WhatsApp messaging channel alternative alongside Muse's built-in WhatsApp Messaging Channel, it pairs a hybrid long-polling daemon (`daemon.ts`), hook-supervised oneshot fallback (`poll.ts` + `telegram-fallback.sh`), and outbound reply CLI (`reply.ts`) over an **atomic file queue** — with zero webhooks and zero database. Includes Telegram Rich Messages, auto RTL rendering, and bidirectional Telegram media out of the box.

## Quick Start (Release Tarball → Live Bridge)

1. **Download & Extract Release (`v0.7.0`):** Download `muse-telegram-bridge-<version>.tar.gz` and `muse-telegram-bridge-<version>.tar.gz.sha256` from [GitHub Releases](https://github.com/AZiPA/muse-telegram-bridge/releases), verify the checksum, and extract into `~/workspace/telegram-bridge/ts/` on Ubuntu 24.04 with **Bun `1.4.4`** (ensure no webhook is active on your `@BotFather` token).
2. **Install & Verify:** Run `bun install --frozen-lockfile`, `chmod +x scripts/*.sh`, `bun run typecheck`, and `bun test`.
3. **Configure Credentials:** Copy [`bridge.env.example`](./bridge.env.example) to `../bridge.env` (`chmod 600`) and set `TELEGRAM_BOT_TOKEN` and `ALLOWED_TELEGRAM_USER_ID` (optional `ALLOWED_CHAT_ID`).
4. **Verify & Enable Hook:** Send `/bridge ping` on Telegram, run `bun run poll` to confirm delivery, then copy `scripts/telegram-fallback.sh` to `~/hooks/scripts/telegram-fallback.sh` (`chmod +x`) to supervise the daemon and wake Muse workers automatically.

```bash
sha256sum -c muse-telegram-bridge-v0.7.0.tar.gz.sha256
mkdir -p ~/workspace/telegram-bridge/ts && tar -xzf muse-telegram-bridge-v0.7.0.tar.gz -C ~/workspace/telegram-bridge/ts
cd ~/workspace/telegram-bridge/ts && bun install --frozen-lockfile && chmod +x scripts/*.sh
bun run typecheck && bun test
cp bridge.env.example ../bridge.env && chmod 600 ../bridge.env
# Edit ../bridge.env with TELEGRAM_BOT_TOKEN & ALLOWED_TELEGRAM_USER_ID, then send /bridge ping
bun run poll && cp scripts/telegram-fallback.sh ~/hooks/scripts/telegram-fallback.sh && chmod +x ~/hooks/scripts/telegram-fallback.sh
```

**Need full setup details?** Read the [Installation & Deployment Guide](https://azipa.github.io/projects/muse-telegram-bridge/setup/) for `rsync` deployment, Acceptance Test #1, and daemon scripts (`start-daemon.sh` / `stop-daemon.sh`).

## Key Features

- **Hybrid Daemon + Hook Supervision:** Long-polling daemon (`Model B`) with `flock` locking, heartbeat monitoring, automatic oneshot fallback (`Model A`), `sequentialWake` gating, and `dead`-letter recovery via `/bridge queue retry`.
- **Telegram Rich Messages & Auto RTL:** 3-bucket delivery ladder (`sendRichMessage` up to `32,768` chars → `.md` fallback → surrogate-safe chunks) with automatic `is_rtl` detection (`>= 30%` strong RTL) and native English/Persian (`/bridge lang en|fa`) UI.
- **Bidirectional Media & Atomic Albums:** 8 inbound media kinds with 3-stage `<= 20 MB` download guard and atomic album coalescing (`<= 10` items), plus outbound `--embed` (up to `50` items), `--file`, and `73` official emoji reactions (`--react`).
- **One-Tap Lossless Exports:** Inline `📄 .md` and `📎 File` buttons (plus `/bridge md` and `/bridge file`) backed by auto-pruned `sent-archive` and `sent-media` stores.
- **Fail-Closed Single-Owner Security & Live Admin:** Strict `user_id` + `chat_id` allowlist, fail-closed `../bridge.env`, automatic secret redaction, `realpathSync` outbound `.env` guard, `12` `/bridge` subcommands, and `26` live runtime config keys.

## Full Documentation Hub

| Guide | What It Covers |
| :--- | :--- |
| [Overview & Architecture — Muse Telegram Bridge](https://azipa.github.io/projects/muse-telegram-bridge/) | Hybrid polling architecture, atomic file queue lifecycle, and WhatsApp channel comparison |
| [Installation & Deployment on Ubuntu 24.04](https://azipa.github.io/projects/muse-telegram-bridge/setup/) | Release tarball verification, `rsync` workflow, Acceptance Test #1, and daemon scripts |
| [Rich Messages, Media & Tools](https://azipa.github.io/projects/muse-telegram-bridge/messaging-media/) | 3-bucket `sendRichMessage` ladder, auto RTL, albums, `--embed`/`--file`, and `TOOLS.md` |
| [Commands & Configuration](https://azipa.github.io/projects/muse-telegram-bridge/commands-config/) | All `12` `/bridge` subcommands, `26` live config keys, lockout guard, and `reply.ts` flags |
| [Security & Operations](https://azipa.github.io/projects/muse-telegram-bridge/security-operations/) | Allowlist rules, secret redaction, anti-exfiltration checks, queue recovery, and logging |

## License

Licensed under the [Mozilla Public License 2.0 (MPL-2.0)](./LICENSE).
