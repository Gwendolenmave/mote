import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";
import {
  applyMoteCurationSet,
  moteCurationDecisionSetDigest,
  moteCurationTargetDigest,
  planMoteCurationSet,
  type MoteCurationDecision,
  type MoteCurationDecisionSet,
} from "../core/services/memory-curation.js";
import { foldMoteMemoryEvents } from "../core/domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../core/domain/memory-governance.js";
import { buildMoteFrozenMemoryState, canonicalMoteMemoryStateDigest } from "../core/services/memory-state-digest.js";

const NOW = "2026-12-05T00:00:00.000Z";

function seed(path: string, options: { owner?: boolean } = {}): SqliteMoteMemoryStore {
  const store = new SqliteMoteMemoryStore(path);
  const memoryId = options.owner ? "memory-owner" : "memory-teal";
  assert.equal(store.appendJoint([
    {
      schemaVersion: 1,
      eventId: "created-" + memoryId,
      occurredAt: NOW,
      event: {
        type: "memory_created",
        memoryId,
        content: options.owner ? "Owner protected fact." : "Finch labels use teal.",
        evidence: { kind: "owner_statement", source: { kind: "manual_entry", entryId: "entry-" + memoryId } },
        scope: { kind: "global" },
        visibility: { kind: "shared" },
      },
    },
  ], [
    {
      eventId: "attributes-" + memoryId,
      occurredAt: NOW,
      actor: { kind: "owner" },
      event: {
        type: "attributes_set",
        memoryId,
        title: "Teal fact",
        tags: ["finch"],
        importance: 2,
        contentClass: "standard",
        sourceBasis: "explicit",
      },
    },
    ...(options.owner ? [{
      eventId: "confirmed-" + memoryId,
      occurredAt: NOW,
      actor: { kind: "owner" as const },
      event: { type: "owner_confirmed" as const, memoryId },
    }] : []),
  ]).status, "appended");
  return store;
}

function digest(store: SqliteMoteMemoryStore, memoryId: string): string {
  const snapshot = store.read();
  const record = foldMoteMemoryEvents(snapshot.memoryEvents).records.find((entry) => entry.memoryId === memoryId);
  assert.ok(record);
  return canonicalMoteMemoryStateDigest(buildMoteFrozenMemoryState(record, foldMoteMemoryGovernance(snapshot.governanceEvents).overlays.get(memoryId)));
}

function bundle(decision: MoteCurationDecision, decisionSetId = "set-1"): MoteCurationDecisionSet {
  const withTarget = { ...decision, targetDigest: moteCurationTargetDigest(decision, decisionSetId) };
  return {
    decisionSetId,
    decisionSetSha256: moteCurationDecisionSetDigest({ decisionSetId, decisions: [withTarget] }),
    decisions: [withTarget],
  };
}

test("KEEP curation writes one governance receipt and exact replay is already", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-curation-keep-"));
  const store = seed(join(root, "memory.sqlite"));
  try {
    const preconditionDigest = digest(store, "memory-teal");
    const decision: MoteCurationDecision = {
      decisionId: "decision-keep-1",
      memoryId: "memory-teal",
      action: "KEEP",
      actor: { kind: "agent", id: "curator" },
      sourceSha256: "a".repeat(64),
      targetDigest: "0".repeat(64),
      preconditionDigest,
    };
    const set = bundle(decision);
    assert.equal(planMoteCurationSet(store.read(), set).ok, true);
    const first = applyMoteCurationSet(store, set);
    assert.deepEqual(first, { status: "ok", decisionSetId: "set-1", applied: 1, already: 0 });
    const after = store.read();
    assert.equal(after.memoryEvents.length, 1);
    assert.equal(after.governanceEvents.filter((event) => event.event.type === "curation_decision_recorded").length, 1);
    const replay = applyMoteCurationSet(store, set);
    assert.deepEqual(replay, { status: "already", decisionSetId: "set-1", applied: 0, already: 1 });
    assert.deepEqual(store.read(), after);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("same decision id with changed payload conflicts, and changed target state refuses stale precondition", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-curation-conflict-"));
  const store = seed(join(root, "memory.sqlite"));
  try {
    const preconditionDigest = digest(store, "memory-teal");
    const original: MoteCurationDecision = {
      decisionId: "decision-conflict-1",
      memoryId: "memory-teal",
      action: "KEEP",
      actor: { kind: "agent", id: "curator" },
      sourceSha256: "a".repeat(64),
      targetDigest: "0".repeat(64),
      preconditionDigest,
    };
    const set = bundle(original);
    assert.equal(applyMoteCurationSet(store, set).status, "ok");
    const changed = bundle({ ...original, reason: "changed payload" });
    assert.equal(applyMoteCurationSet(store, changed).status, "refused");

    const stale = bundle({
      ...original,
      decisionId: "decision-stale-1",
      preconditionDigest,
      targetDigest: "0".repeat(64),
    }, "set-stale");
    assert.equal(store.appendMemory([{
      schemaVersion: 1,
      eventId: "revision-for-stale",
      occurredAt: NOW,
      event: {
        type: "memory_revised",
        memoryId: "memory-teal",
        revisionId: "revision-stale",
        revisionKind: "correction",
        content: "Finch labels use deep teal.",
        evidence: { kind: "owner_statement", source: { kind: "manual_entry", entryId: "revision-entry" } },
        scope: { kind: "global" },
        visibility: { kind: "shared" },
      },
    }]).status, "appended");
    const refused = planMoteCurationSet(store.read(), stale);
    assert.equal(refused.ok, false);
    if (!refused.ok) assert.ok(refused.issues.some((issue) => issue.message.includes("changed since")));
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("owner-protected state refuses agent curation, while explicit survivor direction supersedes policy state", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-curation-authority-"));
  const owner = seed(join(root, "owner.sqlite"), { owner: true });
  try {
    const ownerDecision: MoteCurationDecision = {
      decisionId: "decision-owner-refused",
      memoryId: "memory-owner",
      action: "REVOKE",
      actor: { kind: "agent", id: "curator" },
      sourceSha256: "b".repeat(64),
      targetDigest: "0".repeat(64),
      preconditionDigest: digest(owner, "memory-owner"),
    };
    const refused = planMoteCurationSet(owner.read(), bundle(ownerDecision, "owner-set"));
    assert.equal(refused.ok, false);
    owner.close();

    const store = seed(join(root, "policy.sqlite"));
    try {
      const second = store.appendJoint([{
        schemaVersion: 1,
        eventId: "created-survivor",
        occurredAt: NOW,
        event: {
          type: "memory_created",
          memoryId: "memory-survivor",
          content: "Finch labels use teal in print.",
          evidence: { kind: "owner_statement", source: { kind: "manual_entry", entryId: "survivor-entry" } },
          scope: { kind: "global" },
          visibility: { kind: "shared" },
        },
      }], [{
        eventId: "attributes-survivor",
        occurredAt: NOW,
        actor: { kind: "owner" },
        event: { type: "attributes_set", memoryId: "memory-survivor", title: "Survivor", tags: [], importance: 2, contentClass: "standard", sourceBasis: "explicit" },
      }]);
      assert.equal(second.status, "appended");
      const decision: MoteCurationDecision = {
        decisionId: "decision-supersede-1",
        memoryId: "memory-teal",
        action: "SUPERSEDE",
        actor: { kind: "agent", id: "curator" },
        sourceSha256: "c".repeat(64),
        targetDigest: "0".repeat(64),
        preconditionDigest: digest(store, "memory-teal"),
        preconditionDigests: {
          "memory-teal": digest(store, "memory-teal"),
          "memory-survivor": digest(store, "memory-survivor"),
        },
        survivorMemoryId: "memory-survivor",
        targetMemoryIds: ["memory-teal"],
        reason: "same_factual_memory",
      };
      const set = bundle(decision, "supersede-set");
      assert.equal(applyMoteCurationSet(store, set).status, "ok");
      const record = foldMoteMemoryEvents(store.read().memoryEvents).records.find((entry) => entry.memoryId === "memory-teal");
      assert.equal(record?.lifecycle, "superseded");
      assert.equal(record?.supersededByMemoryId, "memory-survivor");
    } finally {
      store.close();
    }
  } finally {
    try { owner.close(); } catch {}
    rmSync(root, { recursive: true, force: true });
  }
});

