export const EN_MESSAGES = {
  "cmd.help.header": "Muse Telegram Bridge commands:",
  "cmd.help.line": "{usage} — {description}",
  "cmd.help.usage": "/bridge help",
  "cmd.help.desc": "Show available bridge commands",
  "cmd.unknown": "Unknown subcommand: {subcommand}. Run /bridge help for usage.",

  "cmd.ping.usage": "/bridge ping",
  "cmd.ping.desc": "Check bridge responsiveness",
  "cmd.ping.reply": "Pong ({mode} mode, uptime {uptimeSeconds}s).",

  "cmd.status.usage": "/bridge status",
  "cmd.status.desc": "Show bridge mode, daemon health, and runtime settings",
  "cmd.status.reply":
    "Mode: {mode}\nLocale: {locale}\nDaemon desired: {daemonDesired}\nFallback enabled: {fallbackEnabled}\nDaemon PID: {daemonPid}\nDaemon heartbeat: {daemonHeartbeat}\nQueue: inbox={inboxCount}, claims={claimsCount}, dead={deadCount}",
  "cmd.status.heartbeatAge": "{ageSeconds}s ago ({state})",

  "cmd.fallback.usage": "/bridge fallback <on|off> [--force]",
  "cmd.fallback.desc": "Toggle fallback polling",
  "cmd.fallback.updated": "Fallback polling set to {state}.",

  "cmd.lang.usage": "/bridge lang <en|fa>",
  "cmd.lang.desc": "Switch bridge response language",
  "cmd.lang.updated": "Language updated to {locale}.",

  "cmd.daemon.usage": "/bridge daemon <stop|start> [--force]",
  "cmd.daemon.desc": "Start or stop the background daemon",
  "cmd.daemon.started":
    "Daemon enabled. Wake cooldown cleared; it will start on the next hook cycle.",
  "cmd.daemon.alreadyRunning":
    "Daemon enabled. The background daemon is already running.",
  "cmd.daemon.stopped": "Daemon disabled. Stop requested if running.",

  "cmd.config.usage": "/bridge config <list|get|set|reset> ...",
  "cmd.config.desc": "Inspect or update runtime configuration",
  "cmd.config.listHeader": "Runtime configuration:",
  "cmd.config.listItem": "{key} = {value}",
  "cmd.config.listItemModified": "{key} = {value} ({modified})",
  "cmd.config.modifiedTag": "modified",
  "cmd.config.getReply":
    "{key} = {value} (default: {defaultValue}; allowed: {allowed})",
  "cmd.config.typeBoolean": "boolean (true/false/on/off)",
  "cmd.config.typeInteger": "integer ({min}..{max})",
  "cmd.config.setSuccess": "Updated {key} = {value}.",
  "cmd.config.resetKeySuccess": "Reset {key} to default ({value}).",
  "cmd.config.resetAllSuccess":
    "Reset all runtime configuration keys to defaults.",

  "cmd.logs.usage": "/bridge logs [count]",
  "cmd.logs.desc": "Show recent daemon log lines",
  "cmd.logs.header": "Recent daemon logs ({count} lines):",
  "cmd.logs.empty": "Daemon log file is empty or not found.",

  "cmd.queue.usage": "/bridge queue [retry <update_id>]",
  "cmd.queue.desc": "Inspect bridge queues or retry a dead-letter message",
  "cmd.queue.empty": "All queues are empty (inbox=0, claims=0, dead=0).",
  "cmd.queue.header":
    "Queue summary (inbox={inboxCount}, claims={claimsCount}, dead={deadCount}):",
  "cmd.queue.inboxSection": "Inbox:",
  "cmd.queue.claimsSection": "Claims:",
  "cmd.queue.deadSection": "Dead:",
  "cmd.queue.inboxItem": "- #{updateId} ({ageSeconds}s): {preview}",
  "cmd.queue.inboxItemClaimed": "- #{updateId} ({ageSeconds}s, claimed): {preview}",
  "cmd.queue.claimItem":
    "- #{updateId} (attempts={attempts}, {remainingSeconds}s left)",
  "cmd.queue.claimItemExpired": "- #{updateId} (attempts={attempts}, expired)",
  "cmd.queue.deadItem": "- #{updateId} ({ageSeconds}s): {preview}",
  "cmd.queue.truncated": "... (truncated)",
  "cmd.queue.retrySuccess": "Moved dead-letter message #{updateId} back to inbox.",
  "cmd.queue.retryNotFound": "Dead-letter message #{updateId} was not found.",
  "cmd.queue.retryAlreadyInInbox":
    "Message #{updateId} is already in inbox; dead copy left untouched.",

  "cmd.md.usage": "/bridge md [filename]",
  "cmd.md.desc": "Export a reply as a Markdown (.md) file",
  "cmd.md.caption": "Markdown export ({filename})",
  "cmd.md.notFound": "No archived reply was found to export as Markdown.",
  "cmd.md.invalidUsage": "Invalid usage. Usage: {usage}",

  "cmd.file.usage": "/bridge file",
  "cmd.file.description":
    "Resend original un-recompressed media files as documents",
  "cmd.file.invalidUsage": "Invalid usage. Usage: {usage}",
  "cmd.file.notFound":
    "No archived original media files were found for that message.",
  "cmd.file.exportCaptionSingle": "Original file ({filename})",
  "cmd.file.exportCaptionAlbum": "Original files ({count}, part {part}/{total})",

  "cmd.media.usage": "/bridge media [status|clean]",
  "cmd.media.description": "Show media cache status or clean cached media",
  "cmd.media.invalidUsage": "Invalid usage. Usage: {usage}",
  "cmd.media.status":
    "Media storage status:\nMedia downloads: {mediaEnabled}\nFile button: {fileButtonEnabled}\nInbound: {inboundEntries} entries, {inboundFiles} files ({inboundSize})\nOutbound: {outboundEntries} entries, {outboundFiles} files ({outboundSize})\nTotal usage: {totalSize} / {maxMb} MB ({totalEntries}/{maxEntries} entries)\nRetention: {hours}h | Oldest: {oldestAge}",
  "cmd.media.cleaned":
    "Cleaned media stores: removed {removedEntries} entries ({freedSize} freed).",

  "media.disabled":
    "Media downloads are currently disabled. Enable with /bridge config set mediaEnabled true.",
  "media.tooLarge": "File is too large to download (limit: {maxMb} MB).",
  "media.downloadFailed":
    "Could not download this media file from Telegram. Please try sending it again.",

  "state.enabled": "enabled",
  "state.disabled": "disabled",
  "state.running": "running",
  "state.stopped": "stopped",
  "state.stale": "stale",
  "state.none": "none",

  "error.lockout":
    "Action blocked: disabling both daemon and fallback would lock out remote control. Pass --force to override.",
  "error.lockoutForced":
    "Warning: both daemon and fallback are now disabled (--force applied). Local SSH access will be required to re-enable.",
  "error.invalidArgs": "Invalid arguments. Usage: {usage}",
  "error.unknownConfigKey":
    "Unknown config key: {key}. Run /bridge config list to see valid keys.",
  "error.invalidConfigValue": "Invalid value for {key}: {reason}",
  "error.internal": "An internal error occurred while handling your command.",

  "mdButtonLabel": "📄 .md",
  "mdAutoCaption": "Full response attached as Markdown.",
  "fileButtonLabel": "📎 File",
} as const;
