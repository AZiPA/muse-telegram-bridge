# Muse VM Media & Tool Runbook (`TOOLS.md`)

On-demand operational recipes for woken Muse workers running on the Ubuntu 24.04 VM (`~/workspace/telegram-bridge/ts/`).

## 1. Reading Policy & Scratch Hygiene

- **Release-managed file — do not edit locally:** `ts/TOOLS.md` is managed by releases and overwritten during upgrades. Never edit `ts/TOOLS.md` directly for personal VM recipes.
- **Local override (`TOOLS.local.md`):** Place machine-specific or custom CLI tool recipes in `~/workspace/telegram-bridge/TOOLS.local.md` (`../TOOLS.local.md` relative to `ts/`), which survives all upgrades untouched. Whenever `~/workspace/telegram-bridge/TOOLS.local.md` exists, read it as well; on any conflict between `TOOLS.md` and `TOOLS.local.md`, **`TOOLS.local.md` wins**.
- **Read on demand only:** Do **not** open `TOOLS.md` for plain text messages, standard images (`.jpg`, `.png`, `.webp`), or text/code/normal office documents — inspect those natively.
- **Open `TOOLS.md` only when needed:** video or GIF frame extraction, scanned/image-only PDFs, voice/audio metadata inspection, large image downscaling, outbound media delivery (`reply.ts --embed` / `--file`), or custom CLI tools listed below.
- **Scratch hygiene (strict):** Put all temporary extracted frames, rendered PDF pages, or resized images inside a per-task directory under `~/workspace/telegram-bridge/state/scratch/<update_id>/` (never system temp directories):
  ```bash
  SCRATCH=~/workspace/telegram-bridge/state/scratch/<update_id>
  mkdir -p "$SCRATCH"
  # ... inspect extracted files ...
  rm -rf "$SCRATCH"
  ```
  Always delete `"$SCRATCH"` once the task finishes (even on partial failure).

## 2. Installed & Verified VM Media Tools

### Video & GIF Inspection (`ffprobe` + `ffmpeg 8.1.2`)

1. **Probe metadata** (duration, resolution, codec, audio tracks):
   ```bash
   ffprobe -v error -show_format -show_streams -of json <input_file>
   ```
2. **Extract 1–3 representative JPEG frames** (capped at `<= 1280px` on the long edge, never upscaled, fast-path safe):
   - Short clip / GIF (up to 3 frames, 1 every 5s):
     ```bash
     ffmpeg -v error -i <input_file> \
       -vf "fps=1/5,scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease" \
       -frames:v 3 -q:v 3 "$SCRATCH/frame_%02d.jpg"
     ```
   - Single fast-seek frame at a specific timestamp (preferred for longer videos — compute `<sec>` from `ffprobe` duration, e.g. 10%, 50%, 90%):
     ```bash
     ffmpeg -v error -ss <sec> -i <input_file> -frames:v 1 \
       -vf "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease" \
       -q:v 3 "$SCRATCH/frame_1.jpg"
     ```
   Inspect the saved JPEGs visually, then remove `"$SCRATCH"`.

### Scanned / Image-Heavy PDFs (`pdftoppm`)

- Read text-based PDFs natively first. Only use `pdftoppm` when pages are scanned images or diagrams fail native extraction.
- **Selective rendering only** (render 1–3 pages at a time; never render large PDFs cover-to-cover on the fast path):
  ```bash
  pdftoppm -png -r 150 -f 1 -l 3 <input.pdf> "$SCRATCH/page"
  ```
  Adjust `-f <first>` and `-l <last>` to the exact page range requested, inspect the rendered PNGs, then remove `"$SCRATCH"`.

### Large Image Normalization (`ffmpeg`)

- Optional downscale (`<= 2048px` on the long edge) if an inbound document-image is unusually large and slows vision inspection:
  ```bash
  ffmpeg -v error -i <input_image> -frames:v 1 \
    -vf "scale='min(2048,iw)':'min(2048,ih)':force_original_aspect_ratio=decrease" \
    -q:v 2 "$SCRATCH/resized.jpg"
  ```

### Voice & Audio (`.ogg` Opus, `.mp3`, `.m4a`)

- **Current capability:** No native audio listening and no local speech-to-text binary (`whisper`, `faster-whisper`, or `whisper.cpp`) is installed yet.
- Run `ffprobe -v error -show_format -show_streams -of json <input_file>` only if duration or codec metadata is missing from the inbox JSON.
- Reply honestly that voice/audio transcription is not installed on the VM yet, and reassure the user that their audio file is safely saved under `state/media/`.

## 3. Outbound Media Sending Recipes (`reply.ts`)

Run from `~/workspace/telegram-bridge/ts` (or pass the full path `~/workspace/telegram-bridge/ts/src/cli/reply.ts`). Never pass `.env`, `.env.*`, `*.env`, `bridge.env`, or symlinks to them — `reply.ts` enforces a `realpathSync` anti-exfiltration guard and aborts before any network call.

### Rich Message with Embedded Media (`--embed`)

Embed local files inline inside Telegram Rich Markdown read from `stdin`:

```bash
bun run ~/workspace/telegram-bridge/ts/src/cli/reply.ts --update-id <id> \
  --embed chart1=<path_to_png> \
  --embed clip1=<path_to_mp4> <<'EOF'
## Results Summary

![](tg://photo?id=chart1 "Latency comparison")
![](tg://video?id=clip1 "Demo clip")
EOF
```

Supported inline references and rich blocks in `stdin` Markdown:
- Media links: `![](tg://photo?id=<id> "Caption")`, `![](tg://video?id=<id> "Caption")`, `![](tg://audio?id=<id> "Caption")`, `![](tg://document?id=<id> "Caption")` (also `tg://animation?id=<id>` and `tg://voice?id=<id>` / `tg://voice_note?id=<id>`).
- Layouts & maps: `<tg-collage> ... </tg-collage>`, `<tg-slideshow> ... </tg-slideshow>`, `<tg-map lat="51.4769" long="0.0005" zoom="12"/>`.

Limits & automatic behavior:
- Up to **50** `--embed` attachments per reply; each ID must be unique and match `[A-Za-z0-9_-]{1,64}`; non-empty Markdown on `stdin` is required.
- Automatically attaches the single-row `[📄 .md, 📎 File]` button bar (when enabled by runtime config) and archives originals for lossless `📎 File` / `/bridge file` export.
- Photos `> 10 MB` (up to `50 MB`) auto-promote to `document`. If Telegram returns a `400` error, `reply.ts` automatically falls back to standard text delivery + Document album(s).

### Standalone Files (`--file`)

Send one or more files directly (with optional Rich Markdown text on `stdin`):

```bash
bun run ~/workspace/telegram-bridge/ts/src/cli/reply.ts --update-id <id> \
  --file <path1> [--file <path2>] \
  [--media-type auto|photo|document|video|audio|voice] \
  [--caption "Optional caption"]
```

To send Rich Markdown text **first** followed by standalone files, pipe Markdown on `stdin`:

```bash
printf '%s' "$markdown_reply" | bun run ~/workspace/telegram-bridge/ts/src/cli/reply.ts \
  --update-id <id> --file <path1> --file <path2>
```

Limits & automatic behavior:
- **50 MB** max per regular non-empty file; **10 MB** max for `sendPhoto` (larger photos or `400` dimension/media errors auto-fallback to `sendDocument`; `sendVideo`, `sendAudio`, and `sendVoice` also fall back to `sendDocument` on `400`).
- `--caption` max **1024** chars (applied to the first file when `stdin` is empty; when `stdin` is non-empty, Rich Markdown text is delivered first instead).
- Non-document deliveries receive the `📎 File` button (when enabled) and archive the original bytes for lossless export. You can also append `--react <emoji>`.

## 4. Extensible Future Tools Registry

Templates for future VM utilities — zero TypeScript bridge changes required. Put your personal installed tool recipes in `~/workspace/telegram-bridge/TOOLS.local.md` (`../TOOLS.local.md`) rather than editing release-managed `ts/TOOLS.md`.

| Tool | Binary / Path | When to Use | Command Template | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Local Speech-to-Text | *(planned: `whisper-cli` / `faster-whisper`)* | Inbound Telegram `voice` (`.ogg`) and `audio` transcription | `whisper-cli -m <model.bin> -f "$SCRATCH/audio.wav" --output-txt` | Convert `.ogg` to 16 kHz mono WAV via `ffmpeg` inside `"$SCRATCH"` first; delete `"$SCRATCH"` after |
| Custom CLI / Rust Binaries | *(planned: `~/bin/<tool>`)* | Specialized domain parsing, OCR, or data generation | `~/bin/<tool> <args> -o "$SCRATCH/out.<ext>"` | Write outputs into `"$SCRATCH"`, verify non-empty and `<= 50 MB`, then send via `reply.ts` |
