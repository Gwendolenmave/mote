import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { MoteRuntimeHost } from "../adapters/runtime/mote/runtime-host.js";
import { MoteLocalRuntime } from "../adapters/runtime/mote/local-runtime.js";
import { MoteTrustedEvidenceAdapter } from "../adapters/evidence/trusted-evidence.js";
import { SqliteMoteContinuityStore } from "../adapters/continuity/sqlite/mote-continuity-store.js";

const JOURNAL_NOW = "2026-12-05T12:00:00.000Z";
const TURN_TIME = "2026-12-04T10:00:00.000Z";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

test("runtime host opens the shared vault, reports independent lanes, and shuts down boundedly", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-runtime-host-"));
  const host = new MoteRuntimeHost({
    vaultPath: join(root, "vault"),
    personaRoot: resolve(import.meta.dirname, "..", "..", "personas", "arti"),
    agentId: "arti",
    lanePollMs: 250,
  });
  try {
    await host.start({ workers: true });
    const running = host.status();
    assert.equal(running.state, "running");
    assert.equal(running.agentId, "arti");
    assert.equal(running.memory.providerReady, false);
    assert.equal(running.episode.providerReady, false);
    const once = await host.runOnce();
    assert.equal(once.state, "running");
    await host.stop();
    assert.equal(host.status().state, "closed");
  } finally {
    await host.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("runtime host status can open authorities without starting workers", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-runtime-status-"));
  const host = new MoteRuntimeHost({
    vaultPath: join(root, "vault"),
    personaRoot: resolve(import.meta.dirname, "..", "..", "personas", "arti"),
    agentId: "status-agent",
  });
  try {
    await host.start();
    assert.equal(host.status().state, "open");
    await host.stop();
    assert.equal(host.status().state, "closed");
  } finally {
    await host.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("runtime host owns Journal and long Continuity targets with restart no-op", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-runtime-journal-continuity-"));
  const vault = join(root, "vault");
  const runtimeOptions = {
    memoryDbPath: join(vault, "memory.sqlite"),
    currentDbPath: join(vault, "current.sqlite"),
    interestDbPath: join(vault, "interests.sqlite"),
    episodeDbPath: join(vault, "episodes.sqlite"),
    episodeProductionDbPath: join(vault, "episode-production.sqlite"),
    continuityDbPath: join(vault, "continuity.sqlite"),
    evidenceDbPath: join(vault, "evidence.sqlite"),
    memoryMaintenanceDbPath: join(vault, "memory-maintenance.sqlite"),
    personaRoot: resolve(import.meta.dirname, "..", "..", "personas", "arti"),
    agentId: "arti",
  } as const;
  let providerCalls = 0;
  let learningCalls = 0;
  const provider = { ask: async () => { providerCalls += 1; return { body: "Bounded scheduled projection." }; } };
  const learningProvider = {
    ask: async () => {
      learningCalls += 1;
      return {
        corrections: [],
        repeatedRequests: [],
        repeatedJobs: [],
        skillProposals: [],
        tasteProposals: [],
        memorySuggestions: [],
      };
    },
  };
  const autonomy = { memory: false, episode: false, agora: false, generalWake: false, delivery: false, journal: true, continuity: true, learning: true } as const;
  try {
    const sourceRuntime = new MoteLocalRuntime(runtimeOptions);
    const evidence = sourceRuntime.evidenceStore;
    assert.ok(evidence);
    const trusted = new MoteTrustedEvidenceAdapter(sourceRuntime, evidence);
    const turn = await trusted.beginTurn({
      source: "client-a",
      conversationId: "continuity-conversation",
      turnId: "turn-1",
      query: "What happened yesterday?",
      requestedAt: TURN_TIME,
      scope: { kind: "global" },
    });
    trusted.completeTurn({
      receipt: turn.receipt,
      userMessage: { messageId: "journal-user", role: "user", kind: "text", content: "We shipped the bridge.", occurredAt: TURN_TIME, contentSha256: sha256("We shipped the bridge.") },
      assistantMessage: { messageId: "journal-assistant", role: "assistant", kind: "text", content: "The bridge is recorded.", occurredAt: TURN_TIME, contentSha256: sha256("The bridge is recorded.") },
      sourceRevision: "journal-fixture-v1",
      occurredAt: TURN_TIME,
    });
    sourceRuntime.close();

    const host = new MoteRuntimeHost({
      vaultPath: vault,
      personaRoot: runtimeOptions.personaRoot,
      agentId: "arti",
      autonomy,
      journalDecision: provider,
      continuityDecision: provider,
      learningDecision: learningProvider,
      journalTimezone: "UTC",
      clock: () => new Date(JOURNAL_NOW),
    });
    await host.start();
    assert.equal(host.status().journal.available, true);
    assert.equal(host.status().continuity.available, true);
    assert.equal(host.status().learning.configured, true);
    await host.runOnce();
    await host.stop();

    const continuity = new SqliteMoteContinuityStore(join(vault, "continuity.sqlite"));
    try {
      assert.equal(continuity.readLatestJournals(10).some((entry) => entry.target.date === "2026-12-04"), true);
      assert.equal(continuity.readContinuityProjections(10).length, 3);
    } finally {
      continuity.close();
    }
    const firstCallCount = providerCalls;
    assert.equal(firstCallCount, 4);
    assert.equal(learningCalls, 1);
    assert.equal(existsSync(join(vault, "learning.sqlite")), true);
    const learningDb = new DatabaseSync(join(vault, "learning.sqlite"), { readOnly: true });
    try {
      const row = learningDb.prepare(
        "SELECT COUNT(*) AS count FROM mote_nightly_reports WHERE completed_at IS NOT NULL",
      ).get() as { count: number };
      assert.equal(row.count, 1);
    } finally {
      learningDb.close();
    }

    const restarted = new MoteRuntimeHost({
      vaultPath: vault,
      personaRoot: runtimeOptions.personaRoot,
      agentId: "arti",
      autonomy,
      journalDecision: provider,
      continuityDecision: provider,
      learningDecision: learningProvider,
      journalTimezone: "UTC",
      clock: () => new Date(JOURNAL_NOW),
    });
    await restarted.runOnce();
    await restarted.stop();
    assert.equal(providerCalls, firstCallCount);
    assert.equal(learningCalls, 1);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 250));
    rmSync(root, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
