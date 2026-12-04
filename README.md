# Muse Telegram Bridge (`ts/`)

TypeScript + grammY + Bun Telegram bridge for Muse, deployed to `~/workspace/telegram-bridge/ts/` on Ubuntu 24.04.

## Architecture Overview

- **Hybrid Polling Coordinated via `state/poller.lock`:**
  - **Model B (Daemon — `src/cli/daemon.ts`):** Resilient long-poller (`timeout=25s` by default) launched detached by `scripts/start-daemon.sh` under `flock -n state/poller.lock`. Refreshes `state/daemon_heartbeat.txt` before and after every `getUpdates`, reloads runtime overrides on every iteration, handles Telegram `409` / `429` / network backoffs cleanly, and releases `state/daemon.pid` safely on shutdown.
  - **Model A (Fallback Oneshot — `src/cli/poll.ts`):** Short-polling (`timeout=0`) safety net invoked by `scripts/telegram-fallback.sh` under the same `state/poller.lock` when `daemonDesired=false` or when the daemon fails repeatedly (`fail_count >= 2`). Always exits `0` quietly on errors after logging redacted diagnostics to `stderr`.
  - **Zero Drift:** Both runners share `createBridgeBot` (with `state/bot_info.json` caching and zero `deleteWebhook` calls), `createTelegramFetcher` (`allowed_updates: ["message", "callback_query"]`, guarded by a defensive `(timeout + 15)s` hard `AbortSignal` ceiling), and `processUpdateBatch` (ascending `update_id` order, per-update atomic `offset.txt` advancement, and immediate stop without advancing offset on error).
- **Feature-Based Vertical Slices (`src/features/`):** Registered deterministically via `src/features/registry.ts` in pipeline order: `allowlist` -> `bridge-router` -> `/bridge` subcommands (`help`, `ping`, `status`, `fallback`, `lang`, `daemon`, `config`, `logs`, `queue`, `md`, `file`, `media` — plus inline callback handlers `bridge-md` for `bridge:md` and `bridge-file` for `bridge:file`) -> `media-inbox` -> `text-inbox`.
- **Reply Context & Typing Indicators:** Both `media-inbox` and `text-inbox` persist Telegram `message_id` and optional `reply_to` context (reply text/caption, quote, bot/username metadata, surrogate-safe truncation at `replyToMaxChars`, plus `reply_to.media` resolved from `state/media/by-message/<message_id>.json`) and emit a best-effort `typing` action immediately upon enqueue. Both `runDaemon` (periodic 4s timer) and `runOneshot` (end-of-poll refresh) keep `typing` active while fresh pending inbox files exist (bounded by `typingEnabled` and `typingMaxSeconds`).
- **Secret Hygiene:** Only Bun reads `../bridge.env` (read-only, never `process.env`). `.gitignore` excludes `bridge.env`, `.env`, `.env.*`, and `*.env` while keeping the synthetic [`bridge.env.example`](bridge.env.example) template tracked so local credentials cannot be committed accidentally. Bash scripts under `scripts/` never access `bridge.env` or bot tokens, all runtime diagnostics (including `/file/bot<token>/...` download URLs) are redacted before writing to `stderr`, and outbound `--embed`/`--file` paths pass a `realpathSync` anti-exfiltration guard before any network call. All state lives under `../state/` (never `/tmp`).

## Rich Messages & 3-Bucket Fallback Ladder

Both `src/cli/reply.ts` and `/bridge` command replies share `deliverOutboundMessage` (`src/features/reply-sender/deliver-message.ts`). When `richMessagesEnabled=true` (default), outbound replies are routed into three buckets:

1. **Short (`text.length <= maxChunkLength`, default `<= 4096` UTF-16 code units):**
   `sendRichMessage` (Markdown, automatic `is_rtl`) -> plain `sendMessage` -> `.md` `sendDocument`.
2. **Medium (`text.length > maxChunkLength` and `unicodeChars <= richMessageMaxChars`, default `<= 32768` Unicode scalar values):**
   `sendRichMessage` -> `.md` `sendDocument` -> chunked plain `sendMessage`.
3. **Oversize (`unicodeChars > richMessageMaxChars`):**
   `.md` `sendDocument` -> chunked plain `sendMessage`.

- **Auto `is_rtl` Detection:** Strips fenced code blocks, inline code, raw URLs, Markdown link targets, and HTML tags, then sets `is_rtl: true` when at least 30% of remaining strong directional letters are RTL. `/bridge` command replies pass explicit `isRtl: locale === "fa"`.
- **Rich `/bridge` Reply Formatting:** When `richMessagesEnabled=true`, multi-line plain `/bridge` command replies (such as `/bridge config list`, `/bridge status`, `/bridge help`, and `/bridge queue`) are formatted via `formatBridgeRichReply` into bold section headers and Markdown bullet items so Telegram Rich Markdown never collapses single newlines into one paragraph. Single-line replies, `<pre>`-wrapped replies (`/bridge logs`), and plain mode (`richMessagesEnabled=false`) remain completely untouched.
- **Plain-Only Mode (`richMessagesEnabled=false`):** Bypasses `sendRichMessage` and `.md` document fallback and sends directly via surrogate-safe chunked `sendMessage` split at `maxChunkLength`.
- **Error Classification & Shared Wall-Clock Deadline:**
  - Format or limit `400` errors (`fallback_400`, e.g., entity/Markdown parse errors or message-too-long) immediately step down to the next rung of the bucket ladder without retrying the failed rung.
  - Fatal non-format `400` errors (`chat not found`, `PEER_ID_INVALID`, `bot was blocked`, `user is deactivated`, `CHAT_WRITE_FORBIDDEN`, insufficient send rights, deactivated group), `401`, and `403` abort immediately with zero retries and no ladder downgrade.
  - `429` (`retry_after` clamped to `1..60s`), `5xx`, and `HttpError` (backoff `500ms`, `1500ms`, `3000ms`) retry the **same** method up to 3 retries within one shared, un-reset **`180s`** wall-clock deadline (`DEFAULT_DELIVERY_DEADLINE_MS = 180_000`, safely below the default `300s` `claimTtlSeconds`) and never downgrade to a lower rung on transient or rate-limit exhaustion.

> **Honest Tradeoff & Duplicate Risk Disclosure:** Direct Telegram Bot API requests are non-idempotent.
> - If an `HttpError` (network timeout or connection reset) happens **after** Telegram has already accepted and delivered the request, retrying the same method can deliver a duplicate message.
> - If a multi-chunk plain fallback fails partway through (chunks `1..k` sent, chunk `k+1` fails after retries or hits a fatal error), `deliverOutboundMessage` / `runReply` returns `ok: false` along with `sent_message_ids` of the already-sent chunks, and `reply.ts` leaves `state/inbox/<id>.json` and `state/claims/<id>.json` untouched so no content is silently dropped. When that message is retried (after claim expiry or manual re-run), already-delivered earlier chunks may be duplicated in Telegram.

## Smart `.md` Export & Universal Sent Archive

- **`/bridge md [filename]`:** Exports raw Markdown as a `.md` document via `sendDocument`.
  - When used as a **reply** to a message, looks up `state/sent-archive/<message_id>.json` first and falls back to `reply_to_message.text` or `reply_to_message.caption` for pre-Phase-6 or unarchived messages.
  - When used **without** a reply, exports the latest archived message in `state/sent-archive/`.
  - Optional `[filename]` is sanitized to safe ASCII characters (`[A-Za-z0-9._-]`), capped at 64 chars, stripped of path traversal / leading dots, and normalized to `.md` (defaulting to `muse-<message_id>.md`).
- **One-Tap `📄 .md` Inline Button:** Controlled by `mdButtonEnabled` (default `true`) and `mdButtonMinChars` (default `300` Unicode scalar values) with `callback_data: "bridge:md"`.
  - Attached to `rich` replies, single `plain` replies, and only the **last** chunk of `chunked` plain replies. Never attached to `.md` `sendDocument` deliveries or `/bridge md` error/usage notices.
  - Tapping the button answers the callback query on a best-effort basis and sends the archived raw Markdown (or accessible message `text`/`caption` fallback) as a `.md` document, or shows an alert if the source is missing or inaccessible.
- **Universal Best-Effort Archiving (`state/sent-archive/`):** Every successful `deliverOutboundMessage` send — including `rich`, `plain`, `chunked` (writing one primary record plus alias records for remaining chunk IDs so replying to or tapping any chunk exports the full raw Markdown), and auto-fallback `document` sends — persists raw Markdown in `state/sent-archive/` on a best-effort basis. Newly archived primary records also include observability fields `mode` (`"rich" | "plain" | "chunked" | "document"`) and, for `"rich"` deliveries, resolved `is_rtl` (`true | false`), while remaining 100% backward-compatible with earlier archive files that omit them. Archive I/O errors log redacted warnings to `stderr` without failing reply delivery. Oldest archive files are automatically pruned to `sentArchiveMaxEntries` (default `200`). Explicit `/bridge md` exports and `/bridge md` error replies are excluded from archiving so they never replace the latest exportable reply.

## Bidirectional Media Pipeline (Phase 7)

### Inbound Media Pipeline (`media-inbox`)

- **8 Supported `MediaKind` Types & Deterministic Precedence:** `media-inbox` extracts attachments in strict precedence order: `photo` -> `animation` -> `video` -> `video_note` -> `voice` -> `audio` -> `sticker` -> `document`. Because Telegram GIFs populate both `animation` and `document`, placing `animation` before `document` guarantees GIFs are always classified as `animation`. For `photo` arrays, the highest-resolution HD variant is selected by maximum pixel area (`width * height`).
- **3-Stage Download Size Guard & Redaction:** Enforces `mediaMaxDownloadMb` (default `20` MB, Telegram Bot API hard download limit) across three stages:
  1. Pre-`getFile` check against Telegram's declared `file_size`.
  2. Post-`getFile` check against server-reported `file_size` and `"file is too big"` `400` responses.
  3. Streaming download byte cap (`Content-Length` pre-check + `ReadableStream` chunk counter + `60s` per-download timeout).
  All download errors and `https://api.telegram.org/file/bot<token>/...` URLs pass through `redactSecrets` before logging. Oversize and permanent `400`/`404` failures notify the user without stalling `offset.txt`; transient `429`/`5xx`/network errors rethrow so `processUpdateBatch` halts without advancing `offset.txt` and retries safely.
- **Crash-Safe Atomic `media_group_id` Album Coalescing:**
  - In Model B (`runDaemonLoop`), when the latest update in a polled batch has a `media_group_id` from the allowed user/chat (and `mediaEnabled=true`), `collectTrailingAlbumUpdates` waits `mediaGroupWindowMs` (default `1200ms`) and performs a `timeout=0` re-poll while keeping `offset` unchanged (`initialOffset`), so Telegram leaves the first album item unconfirmed until disk persistence finishes. If the first re-poll brings new items without reaching Telegram's 10-item album cap or a non-album tail, bounded `400ms` quiet-confirmation follow-ups run (with unchanged `initialOffset` and `timeout=0`, capped at `maxTotalWaitMs`) until quiet, 10 items, or a non-album tail arrives.
  - Within `processUpdateBatch`, multi-item albums (`count >= 2`) are staged atomically in memory via `AlbumBatchStager`: `typing` fires once on Photo #1, each downloaded file is written under `state/media/<target_update_id>/`, and `offset.txt` is held while the album is in progress. Only after the final item of the group in the batch finishes does `media-inbox` atomically write ONE `state/inbox/<id>.json` record (with `message_id` set to Photo #1's `message_id` so Telegram reactions always land visibly on the grouped album bubble) and synchronize every album item's `state/media/by-message/<message_id>.json` index — preventing mid-download 5-second hook claim races from splitting albums. Transient download errors abort without writing any partial inbox file or advancing `offset.txt`.
- **`reply_to.media` Follow-Up Resolution & Media-Aware Queue Previews:** Both `text-inbox` and `media-inbox` resolve `reply_to.media` from `state/media/by-message/<message_id>.json` (filtering to surviving files on disk) whenever a user replies to an earlier media message or any item of an album. `/bridge queue` renders media-aware previews such as `[photo]`, `[doc: report.pdf]`, and `[3 media]` alongside optional captions.

### Outbound Media Pipeline (`reply-sender` & `bridge-file`)

- **Rich Message Embedded Media (`--embed <id>=<path>`):** Supports up to **50** embedded local files per Rich Message (unique IDs matching `[A-Za-z0-9_-]{1,64}`) referenced via `tg://photo?id=...`, `tg://video?id=...`, `tg://audio?id=...`, `tg://document?id=...` (plus `tg://animation?id=...`, `tg://voice?id=...`, `tg://voice_note?id=...`), `<tg-collage>`, `<tg-slideshow>`, and `<tg-map lat="..." long="..." zoom="..."/>`. Voice notes (`.ogg`/`.oga`/`.opus`) are typed as Telegram's `InputMediaVoiceNote` (`type: "voice_note"`), `.gif` videos as `animation`, and photos `> 10 MB` as `document`. Eligible Rich Messages attach a combined single-row `[📄 .md, 📎 File]` inline keyboard. On a format/limit `400` error (or when `richMessagesEnabled=false` / text exceeds `richMessageMaxChars`), delivery automatically falls back to standard text delivery + Document album(s).
- **Standalone Files (`--file <path>`):** Supports repeatable `--file <path>`, `--media-type auto|photo|document|video|audio|voice`, and `--caption "..."` (max `1024` chars, applied to the first file when `stdin` is empty). When `stdin` is non-empty, Rich Markdown text is delivered **first** before the files. `sendPhoto` enforces the `10 MB` limit (`> 10 MB` or `400` auto-falls back to `sendDocument`), and `sendVideo`/`sendAudio`/`sendVoice` fall back to `sendDocument` on `400`.
- **Anti-Exfiltration Guard (`realpathSync`):** Before any Telegram API call, `validateAndReadOutboundFile` resolves every `--embed` and `--file` path via `fs.realpathSync` and rejects `bridge.env`, `.env`, `.env.*`, `*.env`, and any symlink pointing to them, as well as non-regular files, empty (`0`-byte) files, and files exceeding Telegram's `50 MB` upload limit.
- **One-Tap `📎 File` Button & `/bridge file` Export:** Controlled by `fileButtonEnabled` (default `true`, `callback_data: "bridge:file"`). Both tapping `📎 File` and running `/bridge file` (replied to a message, or standalone for the latest archived outbound media) resend the original un-recompressed files as Document albums of at most **10** items (`sendMediaGroup` for `2..10` items and `sendDocument` for `1`-item chunks — for example, `11` files export as `10 + 1`).

### Dual Media Stores & Unified Triple-Limit Pruning

- **`state/media/` (Inbound Store):** Stores downloaded user files under `state/media/<update_id>/` and message-to-media lookup indices under `state/media/by-message/<message_id>.json`.
- **`state/sent-media/` (Outbound Archive):** Archives original un-recompressed bytes and `manifest.json` under `state/sent-media/<message_id>/` on a best-effort basis for every non-document outbound media delivery (Rich Message embeds and standalone photo/video/audio/voice sends) to power lossless `📎 File` / `/bridge file` exports.
- **Unified Triple-Limit Pruning:** Runs automatically across both `state/media/` and `state/sent-media/` whenever either store writes (evicting oldest entries first by mtime) to enforce all three limits together:
  1. `mediaRetentionHours` (default `48` hours, bounds `1..720`)
  2. `mediaMaxStorageMb` (default `500` MB, bounds `50..10240`)
  3. `mediaMaxEntries` (default `200`, bounds `10..2000`)
  Pruning also removes orphan or corrupt `state/media/by-message/*.json` files whose target `<update_id>` directory no longer exists. Inspect or purge both stores anytime via `/bridge media [status|clean]`.

### On-Demand VM Tooling (`TOOLS.md`)

- `TOOLS.md` at the project root (`ts/TOOLS.md`) documents VM-local media commands (`ffprobe` / `ffmpeg 8.1.2`, `pdftoppm`, scratch directory hygiene under `state/scratch/<update_id>/`, `reply.ts` media recipes, and an extensible registry for future tools such as local Whisper or custom CLI/Rust binaries).
- Decoupling VM utilities into `TOOLS.md` keeps the TypeScript bridge runtime lean and lets woken Muse workers read `TOOLS.md` **only on demand** (zero extra prompt/token overhead for ordinary text or image turns).

## Sequential Wake, Configurable Claim TTL & Orphan-Claim Guard

To prevent concurrent overlapping worker wakes during message bursts, `scripts/telegram-fallback.sh` reads `sequentialWake` (default `true`) and `claimTtlSeconds` (default `300`, bounds `120..900`) from `state/bridge-config.json` before scanning `state/inbox/*.json`:

1. **Orphan-Claim Guard:** Scans numeric `state/claims/*.json` files safely. If `state/inbox/<id>.json` no longer exists (for example, a worker finished sending and removed the inbox file, then crashed before deleting its claim), the script deletes the stale orphan claim immediately instead of stalling the queue for `claimTtlSeconds`.
2. **Active-Claim Gate:** If any non-orphan claim still has `expires_at > now`, the script skips claiming new inbox messages and exits cleanly with `silent "another worker claim is in flight" '{}'`. If `daemon_alert` was triggered in the same cycle (daemon repeatedly down past cooldown), the daemon-down `wake` alert still fires immediately.
3. **Configurable Lease TTL:** New claims expire at `now + claimTtlSeconds` (default `300s`), tunable via `/bridge config set claimTtlSeconds <120..900>`. Setting `/bridge config set sequentialWake false` disables the active-claim gate and restores concurrent claiming.

> **Phase 6 Upgrade Note:** Upgrading an existing deployment to Phase 6 requires copying the updated `scripts/telegram-fallback.sh` to `~/hooks/scripts/telegram-fallback.sh` (and running `chmod +x ~/hooks/scripts/telegram-fallback.sh`) in addition to syncing `ts/` and running `bun install` (for grammY `^1.48.0` native `sendRichMessage` support).
>
> **Phase 7 Upgrade Note:** Upgrading from Phase 6e to Phase 7 requires **no changes** to `~/hooks/scripts/telegram-fallback.sh` — only sync `ts/` (including `TOOLS.md`), run `bun run typecheck` and `bun test`, and update the Muse worker prompt to handle `media` / `reply_to.media`, `TOOLS.md`, and `reply.ts --embed`/`--file`.

## Deployment Checklist (Muse VM)

Target path on Muse VM: `~/workspace/telegram-bridge/ts/` (alongside existing `~/workspace/telegram-bridge/bridge.env` and `~/workspace/telegram-bridge/state/`).

1. **Deploy `ts/` to the Muse VM** — either by extracting a verified GitHub Release tarball (see [Releases](#releases)) or by syncing directly while excluding local-only directories and secrets:
   ```bash
   rsync -av --delete \
     --exclude 'docs/' \
     --exclude 'node_modules/' \
     --exclude '.git/' \
     --exclude '.github/' \
     --exclude 'bridge.env' \
     --exclude '*.env' \
     ./ts/ <muse-vm>:~/workspace/telegram-bridge/ts/
   ```
2. **Install dependencies and run checks with Bun on the Muse VM:**
   ```bash
   cd ~/workspace/telegram-bridge/ts
   bun install
   bun run typecheck
   bun test
   ```
3. **Make helper scripts executable (and verify `LF` endings and Bash syntax):**
   ```bash
   chmod +x ~/workspace/telegram-bridge/ts/scripts/*.sh
   bash -n ~/workspace/telegram-bridge/ts/scripts/start-daemon.sh
   bash -n ~/workspace/telegram-bridge/ts/scripts/stop-daemon.sh
   bash -n ~/workspace/telegram-bridge/ts/scripts/telegram-fallback.sh
   ```
4. **Configure `bridge.env` from [`bridge.env.example`](bridge.env.example) (fresh install) and verify permissions:**
   Copy [`bridge.env.example`](bridge.env.example) to `~/workspace/telegram-bridge/bridge.env`, populate `TELEGRAM_BOT_TOKEN`, `ALLOWED_TELEGRAM_USER_ID`, and optional `ALLOWED_CHAT_ID`, then restrict permissions:
   ```bash
   cp ~/workspace/telegram-bridge/ts/bridge.env.example ~/workspace/telegram-bridge/bridge.env
   chmod 600 ~/workspace/telegram-bridge/bridge.env
   ```
5. **Run Acceptance Test #1 BEFORE replacing the live hook script (fresh install only; see below).**
6. **Install (or upgrade for Phase 6) the fallback hook script (not needed when upgrading from Phase 6e to Phase 7):**
   ```bash
   cp ~/workspace/telegram-bridge/ts/scripts/telegram-fallback.sh ~/hooks/scripts/telegram-fallback.sh
   chmod +x ~/hooks/scripts/telegram-fallback.sh
   ```

## Reply CLI Usage (Muse Woken Workers)

Send replies back to Telegram for a claimed inbox `update_id`:

```bash
printf '%s' "$reply" | bun run ~/workspace/telegram-bridge/ts/src/cli/reply.ts --update-id <id>
printf '%s' "$reply" | bun run ~/workspace/telegram-bridge/ts/src/cli/reply.ts --update-id <id> --react 👍
printf '%s' "$rich_md" | bun run ~/workspace/telegram-bridge/ts/src/cli/reply.ts --update-id <id> --embed chart1=/path/to/chart.png
bun run ~/workspace/telegram-bridge/ts/src/cli/reply.ts --update-id <id> --file /path/to/report.pdf --media-type auto --caption "Summary report"
printf '%s' "$rich_md" | bun run ~/workspace/telegram-bridge/ts/src/cli/reply.ts --update-id <id> --file /path/to/photo.png
bun run ~/workspace/telegram-bridge/ts/src/cli/reply.ts --update-id <id> --react-only 👀
```

- **Normal mode (`--update-id <id>`):** Reads UTF-8 Markdown/text from `stdin`, validates `state/inbox/<id>.json` against `ALLOWED_CHAT_ID`, delivers via the 3-bucket ladder, archives raw Markdown best-effort to `state/sent-archive/`, deletes `state/inbox/<id>.json` and `state/claims/<id>.json`, prints:
  ```json
  {"ok":true,"mode":"rich|plain|chunked|document|media","message_ids":[...]}
  ```
  to `stdout`, and exits `0`.
- **Embedded Rich Media mode (`--embed <id>=<path>`):** Repeatable up to `50` unique IDs (`[A-Za-z0-9_-]{1,64}`); requires non-empty Rich Markdown on `stdin` referencing `tg://photo|video|audio|document?id=...`, `<tg-collage>`, `<tg-slideshow>`, or `<tg-map .../>`. Archives raw Markdown in `state/sent-archive/` and original files in `state/sent-media/`, attaches `[📄 .md, 📎 File]`, and auto-falls back to text + Document album(s) on `400`.
- **Standalone File mode (`--file <path>`):** Repeatable with optional `--media-type auto|photo|document|video|audio|voice` and `--caption "..."` (max `1024` chars, used on the first file when `stdin` is empty). When `stdin` is non-empty, Rich Markdown text is sent first before the files; when `stdin` is empty, `mode` is `"media"`. All `--embed` and `--file` paths are validated via `realpathSync` (blocking `.env`/`bridge.env`, empty files, and files `> 50 MB`) before any network call.
- **Reply + reaction mode (`--update-id <id> --react <emoji>`):** Completes text/media delivery, archiving, and `inbox` + `claims` cleanup first, then sends a best-effort official Telegram emoji reaction (logging redacted warnings without failing the reply if the emoji or reaction call fails), printing:
  ```json
  {"ok":true,"mode":"rich|plain|chunked|document|media","message_ids":[...],"reacted":true|false}
  ```
- **Reaction-only mode (`--update-id <id> --react-only <emoji>`):** Sets an official Telegram emoji reaction on the user's message without reading `stdin` (cannot be combined with `--embed`, `--file`, `--media-type`, or `--caption`) and leaves `state/inbox/<id>.json` and `state/claims/<id>.json` completely untouched; prints:
  ```json
  {"ok":true,"reacted":true,"emoji":"..."}
  ```
- **Failure behavior:** On failure in any mode (including partial chunked or multi-file failure), leaves `inbox` and `claims` untouched, logs redacted errors to `stderr`, prints nothing to `stdout`, and exits `1`.

## Telegram `/bridge` Command Reference

All commands are restricted by `allowlist` to `ALLOWED_TELEGRAM_USER_ID` + `ALLOWED_CHAT_ID` and accept `/bridge` or `/bridge@<bot_username>`:

| Command | Description |
| :--- | :--- |
| `/bridge` or `/bridge help` | List all registered bridge commands |
| `/bridge ping` | Check bridge responsiveness, active mode (`daemon`/`fallback`), and uptime |
| `/bridge status` | Show mode, locale, daemon/fallback flags, PID, heartbeat age, and queue counts |
| `/bridge lang <en\|fa>` | Switch response language immediately (`en` English, `fa` Persian) |
| `/bridge fallback <on\|off> [--force]` | Enable or disable Model A fallback polling |
| `/bridge daemon <start\|stop> [--force]` | Enable (`start`, clears wake cooldown) or disable + stop (`stop`) Model B daemon |
| `/bridge config list` | List all 26 runtime config keys with current values and modified tags |
| `/bridge config get <key>` | Show a key's current value, default, and allowed type/bounds |
| `/bridge config set <key> <value> [--force]` | Update any of the 26 runtime config keys listed below |
| `/bridge config reset <key\|all> [--force]` | Reset one key or all keys back to defaults |
| `/bridge logs [count]` | Show the last `count` (default `15`, bounds `1..50`) redacted lines from `state/daemon.log` |
| `/bridge queue` | Inspect pending `inbox` (with media-aware previews), active/expired `claims`, and `dead` messages |
| `/bridge queue retry <update_id>` | Atomically move `state/dead/<id>.json` back into `state/inbox/` and clear any stale claim |
| `/bridge md [filename]` | Export replied-to message (or latest archived reply) as a `.md` file |
| `/bridge file` | Resend original un-recompressed media files for replied-to message (or latest sent media) as Document album(s) |
| `/bridge media [status\|clean]` | Show inbound/outbound media cache stats and limits (`status`, default) or purge both media stores (`clean`) |

> **Lockout Guard:** Disabling both `daemonDesired` and `fallbackEnabled` is blocked unless `--force` is explicitly provided, preventing accidental loss of remote Telegram control.

## Runtime Configuration Keys (26 Keys)

Overrides are stored atomically in `state/config-overrides.json` and materialized into `state/bridge-config.json` for Bash hooks:

| Key | Type / Bounds | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `locale` | enum (`en` \| `fa`) | `en` | Bridge response language |
| `fallbackEnabled` | boolean | `true` | Enable Model A fallback polling in `telegram-fallback.sh` |
| `daemonDesired` | boolean | `true` | Keep Model B background daemon running |
| `pollTimeoutSeconds` | integer (`5..50`) | `25` | Long-poll timeout for daemon `getUpdates` |
| `oneShotTimeoutSeconds` | integer (`3..11`) | `10` | Per-call timeout budget for fallback oneshot poller |
| `daemonWakeCooldownSeconds` | integer (`60..3600`) | `600` | Minimum interval between repeated daemon-down wake alerts |
| `daemonStaleHeartbeatSeconds` | integer (`30..600`) | `90` | Heartbeat age before the hook stops a stalled daemon |
| `idleResetDays` | integer (`1..14`) | `6` | Idle days before clearing stale `offset.txt` |
| `maxChunkLength` | integer (`256..4096`) | `4096` | Max UTF-16 code units per plain `sendMessage` chunk and Short/Medium boundary |
| `typingEnabled` | boolean | `true` | Emit Telegram `typing` actions while inbox items are pending |
| `typingMaxSeconds` | integer (`10..900`) | `300` | Max inbox age for periodic `typing` refreshes |
| `replyToMaxChars` | integer (`100..4096`) | `1500` | Max UTF-16 code units captured for `reply_to` context |
| `richMessagesEnabled` | boolean | `true` | Enable `sendRichMessage` Markdown delivery and 3-bucket fallback ladder |
| `richMessageMaxChars` | integer (`4096..32768`) | `32768` | Max Unicode scalar values before routing directly to `.md` document |
| `mdButtonEnabled` | boolean | `true` | Attach one-tap `📄 .md` inline export button to eligible messages |
| `mdButtonMinChars` | integer (`0..32768`) | `300` | Minimum Unicode scalar values required before attaching `📄 .md` button |
| `sentArchiveMaxEntries` | integer (`20..2000`) | `200` | Max JSON files retained in `state/sent-archive/` |
| `sequentialWake` | boolean | `true` | Prevent overlapping worker wakes while a non-orphan claim is active |
| `claimTtlSeconds` | integer (`120..900`) | `300` | Worker claim lease TTL in seconds used by `telegram-fallback.sh` |
| `mediaEnabled` | boolean | `true` | Enable inbound Telegram media downloads and album coalescing |
| `mediaMaxDownloadMb` | integer (`1..20`) | `20` | Max inbound file download size in MB (Telegram Bot API hard limit) |
| `mediaRetentionHours` | integer (`1..720`) | `48` | Max retention age in hours across inbound and outbound media stores |
| `mediaMaxStorageMb` | integer (`50..10240`) | `500` | Combined storage cap in MB for `state/media/` and `state/sent-media/` |
| `mediaMaxEntries` | integer (`10..2000`) | `200` | Combined max entry directories retained across both media stores |
| `mediaGroupWindowMs` | integer (`200..5000`) | `1200` | Re-poll wait window in ms for coalescing trailing album items in daemon mode |
| `fileButtonEnabled` | boolean | `true` | Attach one-tap `📎 File` inline export button to eligible media replies |

## Acceptance Test #1 Reminder (Run First and Alone)

Before enabling the live hook (`~/hooks/scripts/telegram-fallback.sh`) or background daemon (`start-daemon.sh`), run **Acceptance Test #1 first and alone** while no other poller holds `poller.lock`:

1. Confirm no existing daemon or cron poller is running (`~/workspace/telegram-bridge/ts/scripts/stop-daemon.sh`).
2. Send a single `/bridge ping` message from the allowed Telegram account, then run one manual oneshot poll:
   ```bash
   bun run ~/workspace/telegram-bridge/ts/src/cli/poll.ts
   ```
3. Verify:
   - You receive the `Pong (fallback mode, ...)` reply in Telegram.
   - `state/bot_info.json`, `state/expected_chat_id.txt`, `state/bridge-config.json`, `state/offset.txt`, and `state/last_update_at.txt` are created cleanly.
   - Zero output was written to `stdout` and no token/URL leaked to `stderr`.
4. Send one plain text message, run `poll.ts` again, confirm `state/inbox/<update_id>.json` is created, and reply via `reply.ts --update-id <update_id>`.
5. Only after Acceptance Test #1 succeeds cleanly, install `~/hooks/scripts/telegram-fallback.sh` to enable full hybrid Daemon B + Fallback A operation.

## Releases

Release tarballs are built and published manually via the **Release Bridge Tarball** GitHub Actions workflow (`.github/workflows/release.yml`) using `workflow_dispatch`:

- **Inputs:**
  - `version` (required): SemVer tag with a leading `v` prefix (for example, `v0.7.0`, `v0.7.1`, `v1.0.0-rc.1`, or `v1.0.0`).
  - `prerelease` (optional boolean, default `false`): Marks the GitHub Release as a pre-release; automatically enabled for hyphenated SemVer tags such as `-rc.1`.
  - `release_notes` (optional string): Custom release notes; leave blank to auto-generate notes from commits.
- **Verification Gate (`ubuntu-24.04` + Bun `1.4.4`):** Rejects duplicate tags, enforces hygiene/CRLF/secret checks, installs dependencies with `bun install --frozen-lockfile`, validates Bash scripts via `bash -n scripts/*.sh`, and passes both `bun run typecheck` and `bun test`.
- **Published Artifacts:** Attaches an allowlisted tarball (`muse-ts-bridge-<version>.tar.gz`, excluding `.github/`, `node_modules/`, `docs/`, `state/`, and local secrets while keeping tests and executable `scripts/*.sh` intact for VM verification) together with its SHA-256 checksum (`muse-ts-bridge-<version>.tar.gz.sha256`).

## License

This project is licensed under the **Mozilla Public License Version 2.0 (`MPL-2.0`)**. See [`LICENSE`](LICENSE) for the full license text.
