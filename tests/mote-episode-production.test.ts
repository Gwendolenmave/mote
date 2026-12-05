import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  buildMoteContextReceipt,
  buildMoteInteractionSnapshot,
  type MoteInteractionRecord,
} from "../core/domain/interaction-evidence.js";
import { SqliteMoteEvidenceStore } from "../adapters/evidence/sqlite/mote-evidence-store.js";
import { SqliteMoteEpisodeProductionStore } from "../adapters/episodes/sqlite/mote-episode-production-store.js";
import { SqliteMoteEpisodeStore } from "../adapters/episodes/sqlite/mote-episode-store.js";
import { deriveMoteEpisodeSegmentationOverrideId, decideMoteEpisodeBoundary, MoteEpisodeProduction } from "../core/services/episode-production.js";
import type { MoteEpisodeEventEnvelope } from "../core/domain/episode.js";
import type { MoteEpisodeProjectionStore } from "../core/services/episode-projection.js";

const NOW = "2026-12-04T02:00:00.000Z";

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function message(role: "user" | "assistant", id: string, content: string, at: string) {
  return {
    messageId: id,
    role,
    kind: "text" as const,
    content,
    occurredAt: at,
    contentSha256: hash(content),
  };
}

function addTurn(evidence: SqliteMoteEvidenceStore, turnId: string, minute: number, user: string, assistant: string): MoteInteractionRecord {
  const at = `2026-12-04T00:${String(minute).padStart(2, "0")}:00.000Z`;
  const receipt = buildMoteContextReceipt({
    source: "trusted-episode-production",
    conversationId: "episode-production-conversation",
    turnId,
    requestedAt: at,
    query: "episode production",
    scope: { kind: "project", id: "finch" },
    references: [],
  });
  const snapshot = buildMoteInteractionSnapshot({
    source: receipt.source,
    conversationId: receipt.conversationId,
    turnId,
    userMessage: message("user", `${turnId}-user`, user, at),
    assistantMessage: message("assistant", `${turnId}-assistant`, assistant, at),
    scope: receipt.scope,
    sourceRevision: "fixture-v1",
    contextReceipt: receipt,
  });
  assert.equal(evidence.appendContextReceipt(receipt).status, "appended");
  assert.equal(evidence.appendInteraction([{
    schemaVersion: 1,
    eventId: "episode-interaction-" + turnId,
    occurredAt: at,
    event: { type: "interaction_created", snapshot },
  }]).status, "appended");
  const record = evidence.readInteraction(snapshot.identity.interactionId);
  assert.ok(record);
  return record;
}

function summary(messageId = "turn-1-user") {
  return {
    decision: "publish",
    title: "Finch color decision",
    summary: "The conversation chose teal for Finch labels.",
    claims: [{ text: "The conversation chose teal for Finch labels.", evidenceRefs: [messageId] }],
  };
}

function makeProduction(root: string, evidence: SqliteMoteEvidenceStore, episodes: SqliteMoteEpisodeStore, provider?: { ask: (instruction: string, data: unknown) => Promise<Record<string, unknown>> }, now = NOW, appendStore: MoteEpisodeProjectionStore = episodes) {
  const store = new SqliteMoteEpisodeProductionStore(join(root, "episode-production.sqlite"));
  const production = new MoteEpisodeProduction({
    evidence,
    qualifier: evidence,
    episodes: appendStore,
    store,
    modelIdentity: "arti",
    ...(provider === undefined ? {} : { provider }),
    now: () => new Date(now),
    hardGapMs: 30 * 60_000,
  });
  return { production, store };
}

test("closed trusted Interaction spans automatically create frontier jobs and publish Episodes", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-production-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const episodes = new SqliteMoteEpisodeStore(join(root, "episodes.sqlite"));
  try {
    addTurn(evidence, "turn-1", 0, "Finch labels should be teal.", "Teal labels are clear.");
    addTurn(evidence, "turn-2", 5, "Keep that choice.", "We will keep teal.");
    const calls: unknown[] = [];
    const current = makeProduction(root, evidence, episodes, {
      ask: async (_instruction, data) => {
        calls.push(data);
        return summary();
      },
    });
    try {
      const reconcile = current.production.reconcile();
      assert.equal(reconcile.closedSegments, 1);
      assert.equal(reconcile.enqueued, 1);
      assert.equal(current.production.status().deferred, 1);
      const result = await current.production.tick();
      assert.equal(result.outcome, "published");
      assert.equal(calls.length, 1);
      assert.equal(episodes.readAll().length, 1);
      const frontierRows = current.store.counters("mote-episode-production-v1");
      assert.equal(frontierRows.published, 1);
    } finally {
      current.production.close();
    }
  } finally {
    episodes.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("an open frontier stays open until the hard gap, then reconciliation closes it", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-frontier-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const episodes = new SqliteMoteEpisodeStore(join(root, "episodes.sqlite"));
  try {
    addTurn(evidence, "turn-open", 0, "We are still discussing Finch.", "Continue.");
    const early = makeProduction(root, evidence, episodes, undefined, "2026-12-04T00:10:00.000Z");
    assert.equal(early.production.reconcile().closedSegments, 0);
    early.production.close();
    const late = makeProduction(root, evidence, episodes, undefined, NOW);
    assert.equal(late.production.reconcile().closedSegments, 1);
    assert.equal(late.store.counters("mote-episode-production-v1").deferred, 1);
    late.production.close();
  } finally {
    episodes.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("generic Episode segmentation preserves continuation, detects topic shifts, and honors owner overrides", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-segmentation-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const episodes = new SqliteMoteEpisodeStore(join(root, "episodes.sqlite"));
  try {
    const first = addTurn(evidence, "turn-seg-1", 0, "Finch labels should be teal.", "Teal labels are clear.");
    const second = addTurn(evidence, "turn-seg-2", 5, "Keep that teal choice.", "We will keep teal.");
    const third = addTurn(evidence, "turn-seg-3", 6, "Taxes are due next month.", "We should review the filing.");
    const continuation = decideMoteEpisodeBoundary({
      previous: first,
      current: second,
      gapMs: 5 * 60_000,
      hardGapMs: 30 * 60_000,
      currentTurnCount: 1,
      maxTurns: 16,
    });
    assert.deepEqual(continuation, { decision: "merge", reason: "continuation" });
    const topicShift = decideMoteEpisodeBoundary({
      previous: second,
      current: third,
      gapMs: 1 * 60_000,
      hardGapMs: 30 * 60_000,
      currentTurnCount: 2,
      maxTurns: 16,
    });
    assert.deepEqual(topicShift, { decision: "split", reason: "topic_shift" });

    const capConflictBase = {
      source: first.snapshot.identity.source,
      conversationId: first.snapshot.identity.conversationId,
      scope: first.snapshot.scope,
      leftTurnId: first.snapshot.identity.turnId,
      rightTurnId: second.snapshot.identity.turnId,
      decision: "merge" as const,
      createdAt: NOW,
    };
    const capConflict = {
      ...capConflictBase,
      overrideId: deriveMoteEpisodeSegmentationOverrideId(capConflictBase),
    };
    assert.throws(
      () => decideMoteEpisodeBoundary({
        previous: first,
        current: second,
        gapMs: 5 * 60_000,
        hardGapMs: 30 * 60_000,
        currentTurnCount: 16,
        maxTurns: 16,
        overrides: [capConflict],
      }),
      /mote_episode_override_conflicts_max_turns/u,
    );

    const overrideBase = {
      source: first.snapshot.identity.source,
      conversationId: first.snapshot.identity.conversationId,
      scope: first.snapshot.scope,
      leftTurnId: second.snapshot.identity.turnId,
      rightTurnId: third.snapshot.identity.turnId,
      decision: "merge" as const,
      createdAt: NOW,
    };
    const overrideId = deriveMoteEpisodeSegmentationOverrideId(overrideBase);
    const store = new SqliteMoteEpisodeProductionStore(join(root, "episode-production.sqlite"));
    assert.equal(store.appendSegmentationOverride({ ...overrideBase, overrideId }).status, "appended");
    const production = new MoteEpisodeProduction({
      evidence,
      qualifier: evidence,
      episodes,
      store,
      modelIdentity: "arti",
      now: () => new Date(NOW),
      hardGapMs: 30 * 60_000,
      maxTurnsPerEpisode: 16,
    });
    try {
      const reconciliation = production.reconcile();
      assert.equal(reconciliation.closedSegments, 1);
      assert.equal(reconciliation.enqueued, 1);
    } finally {
      production.close();
    }
  } finally {
    episodes.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("source withdrawal after summary generation rejects Episode publication", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-stale-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const episodes = new SqliteMoteEpisodeStore(join(root, "episodes.sqlite"));
  const first = addTurn(evidence, "turn-stale", 0, "Finch labels are teal.", "Noted.");
  const current = makeProduction(root, evidence, episodes, {
    ask: async () => {
      assert.equal(evidence.appendInteraction([{
        schemaVersion: 1,
        eventId: "episode-withdraw-before-publish",
        occurredAt: "2026-12-04T02:01:00.000Z",
        event: { type: "interaction_withdrawn", interactionId: first.interactionId, reason: "fixture_withdrawal" },
      }]).status, "appended");
      return { ...summary(), claims: [{ text: "Finch labels are teal.", evidenceRefs: ["turn-stale-user"] }] };
    },
  });
  try {
    current.production.reconcile();
    const result = await current.production.tick();
    assert.equal(result.outcome, "failed_terminal");
    assert.equal(episodes.readAll().length, 0);
  } finally {
    current.production.close();
    episodes.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Episode commit acknowledgement loss resumes from the persisted summary without redialing", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-crash-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const episodes = new SqliteMoteEpisodeStore(join(root, "episodes.sqlite"));
  addTurn(evidence, "turn-crash", 0, "Finch labels are teal.", "Noted.");
  let crash = true;
  let calls = 0;
  const throwingStore = {
    readAll: () => episodes.readAll(),
    append: (events: readonly MoteEpisodeEventEnvelope[]) => {
      const outcome = episodes.append(events);
      if (crash) {
        crash = false;
        throw new Error("crash_after_episode_commit");
      }
      return outcome;
    },
  };
  const current = makeProduction(root, evidence, episodes, {
    ask: async () => {
      calls += 1;
      return summary("turn-crash-user");
    },
  }, NOW, throwingStore);
  let later: ReturnType<typeof makeProduction> | undefined;
  try {
    current.production.reconcile();
    const first = await current.production.tick();
    assert.equal(first.outcome, "failed_retryable");
    later = makeProduction(root, evidence, episodes, {
      ask: async () => { throw new Error("must_not_redial"); },
    }, "2026-12-04T03:00:00.000Z");
    const resumed = await later.production.tick();
    assert.equal(resumed.outcome, "published");
    assert.equal(calls, 1);
    assert.equal(episodes.readAll().length, 1);
  } finally {
    later?.production.close();
    current.production.close();
    episodes.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});
