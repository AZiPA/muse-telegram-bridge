**English** | [فارسی](./README.fa.md)

# Muse Telegram Bridge — Self-Hosted Telegram Messaging Channel for Muse

[![Live Docs](https://img.shields.io/badge/Live%20Docs-azipa.github.io-0ea5e9)](https://azipa.github.io/projects/muse-telegram-bridge/)
![Bun 1.4.4](https://img.shields.io/badge/Bun-1.4.4-f472b6)
![TypeScript + grammY](https://img.shields.io/badge/Stack-TypeScript%20%2B%20grammY-3178c6)
![Ubuntu 24.04](https://img.shields.io/badge/Ubuntu-24.04-e95420)
[![License: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-22c55e)](./LICENSE)

A self-hosted Telegram Messaging Channel bridge for **Muse**, built with **TypeScript, Bun `1.4.4`, and grammY** (`220+` automated tests). It adds Telegram alongside Muse's built-in WhatsApp Messaging Channel by pairing a hybrid long-polling daemon (`daemon.ts`), hook-supervised oneshot fallback (`poll.ts` + `telegram-fallback.sh`), and outbound reply CLI (`reply.ts`) over an atomic file queue — with zero webhooks and zero database. Native Telegram Rich Messages, automatic RTL detection, and bidirectional media work out of the box.

## Quick Start (Muse Installs It for You)

Muse installs and upgrades the bridge directly inside its Ubuntu 24.04 VM via the idempotent [`scripts/setup.sh`](./scripts/setup.sh) installer — no local terminal required and no `curl | bash` (every method verifies a pinned release before execution).

1. **Prepare `bridge.env` locally:** Copy [`bridge.env.example`](./bridge.env.example) to `bridge.env`, fill in `TELEGRAM_BOT_TOKEN` (ensure no active webhook on `@BotFather`) and `ALLOWED_TELEGRAM_USER_ID` (optional `ALLOWED_CHAT_ID`). **Never paste your token in chat text** — upload `bridge.env` only as a file attachment.
2. **Send the install prompt to Muse:** Expand the **Fresh Install Prompt** below, pick your delivery method (**Method A**: verified GitHub Release tarball — recommended; **Method C**: attach `.tar.gz` offline with its `.sha256` file or pasted hash for zero GitHub egress; **Method B**: shallow tag `git clone`), replace `<VERSION>` (e.g., `v0.7.2`), attach `bridge.env`, and send it to Muse.
3. **Approve & verify:** Approve the one-time host network cards (`github.com`, `release-assets.githubusercontent.com`, `api.telegram.org` — or only `api.telegram.org` with Method C), wait for Muse to register the 5-second `telegram-fallback` hook with [`prompts/worker-prompt.md`](./prompts/worker-prompt.md), and send `/bridge ping` on Telegram.

<details>
<summary><strong>Fresh Install Prompt for Muse (click to expand & copy)</strong></summary>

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

</details>

<details>
<summary><strong>Upgrade Prompt for Muse (click to expand & copy)</strong></summary>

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

</details>

**Need manual Bash commands or custom VM tools?** Read the [Installation & Deployment Guide](https://azipa.github.io/projects/muse-telegram-bridge/setup/) for Methods A/C/B shell commands, `scripts/setup.sh` CLI flags, `TOOLS.local.md` local overrides, and daemon management scripts (`start-daemon.sh` / `stop-daemon.sh`).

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
| [Installation & Deployment on Ubuntu 24.04](https://azipa.github.io/projects/muse-telegram-bridge/setup/) | `scripts/setup.sh`, Methods A/C/B, Muse prompts, `worker-prompt.md`, and daemon scripts |
| [Rich Messages, Media & Tools](https://azipa.github.io/projects/muse-telegram-bridge/messaging-media/) | 3-bucket `sendRichMessage` ladder, auto RTL, albums, `--embed`/`--file`, `TOOLS.md` & `TOOLS.local.md` |
| [Commands & Configuration](https://azipa.github.io/projects/muse-telegram-bridge/commands-config/) | All `12` `/bridge` subcommands, `26` live config keys, lockout guard, and `reply.ts` flags |
| [Security & Operations](https://azipa.github.io/projects/muse-telegram-bridge/security-operations/) | Allowlist rules, secret redaction, anti-exfiltration checks, queue recovery, and logging |

## License

Licensed under the [Mozilla Public License 2.0 (MPL-2.0)](./LICENSE).
