import { afterEach, describe, expect, it } from "bun:test";
import path from "node:path";
import { saveConfigOverride } from "../../config/save-runtime";
import { writeFileAtomic } from "../../core/fs-atomic";
import { nowIsoUtc, nowUnixSeconds } from "../../core/time";
import { translateMessage } from "../../i18n/translate";
import { writeDaemonHeartbeat, writeDaemonPid } from "../../state/heartbeat";
import { writeInboxRecord } from "../../state/inbox";
import { bridgeRouterFeature, formatBridgeRichReply } from "../bridge-router";
import { installFeatures } from "../install-features";
import { createFeatureTestHarness, createTextUpdate } from "../test-harness";
import { bridgeStatusFeature } from "./index";

describe("bridgeStatusFeature", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("reports stopped daemon, default config flags, and zero queues", async () => {
    const harness = createFeatureTestHarness({ mode: "fallback" });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeStatusFeature]);

    await harness.bot.handleUpdate(createTextUpdate("/bridge status"));

    expect(harness.sent[0]?.text).toBe(
      formatBridgeRichReply(
        translateMessage("en", "cmd.status.reply", {
          mode: "fallback",
          locale: "en",
          daemonDesired: translateMessage("en", "state.enabled"),
          fallbackEnabled: translateMessage("en", "state.enabled"),
          daemonPid: translateMessage("en", "state.none"),
          daemonHeartbeat: translateMessage("en", "state.stopped"),
          inboxCount: 0,
          claimsCount: 0,
          deadCount: 0,
        }),
      ),
    );
  });

  it("reports fresh daemon heartbeat with PID and queue counts, and flags stale heartbeats", async () => {
    const harness = createFeatureTestHarness({ mode: "daemon" });
    cleanup = harness.cleanup;
    installFeatures(harness.bot, harness.deps, [bridgeRouterFeature, bridgeStatusFeature]);

    const now = nowUnixSeconds();
    writeDaemonPid(harness.paths.daemonPidFile, 43210);
    writeDaemonHeartbeat(harness.paths.daemonHeartbeatFile, now - 10);
    writeInboxRecord(harness.paths.inboxDir, {
      id: 1,
      telegram_update_id: 1,
      chat_id: 7001,
      user_id: 7001,
      username: "owner",
      text: "pending",
      ts: nowIsoUtc(),
    });
    writeFileAtomic(path.join(harness.paths.claimsDir, "1.json"), "{}\n");
    writeFileAtomic(path.join(harness.paths.deadDir, "bad.json"), "{}\n");
    writeFileAtomic(path.join(harness.paths.deadDir, "bad2.json"), "{}\n");

    await harness.bot.handleUpdate(createTextUpdate("/bridge status"));
    const freshText = harness.sent[0]?.text ?? "";
    expect(freshText).toContain("Mode: daemon");
    expect(freshText).toContain("Daemon PID: 43210");
    expect(freshText).toContain(`(${translateMessage("en", "state.running")})`);
    expect(freshText).toContain("Queue: inbox=1, claims=1, dead=2");

    // Stale heartbeat beyond daemonStaleHeartbeatSeconds (default 90)
    writeDaemonHeartbeat(harness.paths.daemonHeartbeatFile, now - 200);
    saveConfigOverride(harness.paths, "locale", "fa");
    await harness.bot.handleUpdate(createTextUpdate("/bridge status"));
    const staleFaText = harness.sent[1]?.text ?? "";
    expect(staleFaText).toContain("43210");
    expect(staleFaText).toContain(`(${translateMessage("fa", "state.stale")})`);
    expect(staleFaText).toContain("inbox=1");
    expect(staleFaText).toContain("claims=1");
    expect(staleFaText).toContain("dead=2");
  });
});
