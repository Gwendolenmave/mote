import assert from "node:assert/strict";
import test from "node:test";

import {
  buildAgentActivityIdentity,
  deriveAgentActivityId,
  normalizeAgentActivityRecord,
} from "../core/domain/agent-activity.js";

test("Mote activity identity is agent/source/turn scoped and deterministic", () => {
  const a = deriveAgentActivityId({
    agentId: "agent-a",
    source: "mcp",
    externalTurnKey: "wake:42",
  });
  const b = deriveAgentActivityId({
    agentId: "agent-a",
    source: "mcp",
    externalTurnKey: "wake:42",
  });
  const otherAgent = deriveAgentActivityId({
    agentId: "agent-b",
    source: "mcp",
    externalTurnKey: "wake:42",
  });
  const otherSource = deriveAgentActivityId({
    agentId: "agent-a",
    source: "local-ui",
    externalTurnKey: "wake:42",
  });

  assert.equal(a, b);
  assert.notEqual(a, otherAgent);
  assert.notEqual(a, otherSource);
  assert.match(a, /^act-[0-9a-f]{64}$/u);
});

test("activity records preserve imported source ids without adopting their hash domain", () => {
  const identity = buildAgentActivityIdentity({
    agentId: "agent-a",
    source: "local-ui",
    conversationId: "conversation-1",
    externalTurnKey: "wake:1",
    jobId: "job-1",
  });
  const record = normalizeAgentActivityRecord({
    schemaVersion: 1,
    sourceRecordId: "foreign-activity-123",
    identity,
    occurredAt: "2026-12-02T00:00:00Z",
    kind: "read",
    note: "read a source",
    continuation: { state: "continue", text: "follow this topic", from: "interest-1" },
    delivery: { kind: "no_send", reason: "not_useful_yet", text: null },
    contextRefs: [{ kind: "memory", id: "memory-1", versionHash: "a".repeat(64) }],
    operationRefs: ["operation-1"],
  });

  assert.equal(record.sourceRecordId, "foreign-activity-123");
  assert.equal(record.identity.activityId, identity.activityId);
  assert.equal(record.occurredAt, "2026-12-02T00:00:00.000Z");
});

test("activity normalization rejects a mismatched derived identity", () => {
  const identity = buildAgentActivityIdentity({
    agentId: "agent-a",
    source: "local-ui",
    conversationId: "conversation-1",
    externalTurnKey: "wake:1",
    jobId: "job-1",
  });
  assert.throws(
    () => normalizeAgentActivityRecord({
      schemaVersion: 1,
      identity: { ...identity, activityId: `act-${"0".repeat(64)}` },
      occurredAt: "2026-12-02T00:00:00.000Z",
      kind: "no_change",
      note: null,
      continuation: null,
      delivery: { kind: "no_send", reason: "no_change", text: null },
      contextRefs: [],
      operationRefs: [],
    }),
    /mote_activity_identity_mismatch/u,
  );
});
