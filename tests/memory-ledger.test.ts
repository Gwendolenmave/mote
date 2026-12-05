import assert from "node:assert/strict";
import test from "node:test";

import {
  foldMoteMemoryEvents,
  isMoteMemoryVisibleToAgent,
  isOwnerGroundedMemoryEvidence,
  validateMoteMemoryStream,
  type MoteMemoryEventEnvelope,
} from "../core/domain/memory-ledger.js";

const ownerSource = {
  kind: "conversation_message" as const,
  conversationId: "conversation-1",
  messageId: "message-1",
  role: "owner" as const,
};

function event(
  eventId: string,
  occurredAt: string,
  event: MoteMemoryEventEnvelope["event"],
): MoteMemoryEventEnvelope {
  return {
    schemaVersion: 1,
    eventId,
    occurredAt,
    event,
  };
}

test("create -> revise -> supersede keeps immutable history and a clean current view", () => {
  const stream: MoteMemoryEventEnvelope[] = [
    event("event-1", "2026-12-02T12:00:00.000Z", {
      type: "memory_created",
      memoryId: "memory-old",
      content: "The project uses provider A.",
      evidence: { kind: "owner_statement", source: ownerSource },
      scope: { kind: "project" },
      visibility: { kind: "shared" },
    }),
    event("event-2", "2026-12-02T11:00:00.000Z", {
      type: "memory_revised",
      memoryId: "memory-old",
      revisionId: "revision-1",
      revisionKind: "correction",
      content: "The project uses provider B.",
      evidence: { kind: "owner_confirmation", source: ownerSource },
      scope: { kind: "project" },
      visibility: { kind: "shared" },
    }),
    event("event-3", "2026-12-02T13:00:00.000Z", {
      type: "memory_created",
      memoryId: "memory-new",
      content: "The project uses a replaceable provider layer.",
      evidence: { kind: "owner_statement", source: ownerSource },
      scope: { kind: "project" },
      visibility: { kind: "shared" },
    }),
    event("event-4", "2026-12-02T14:00:00.000Z", {
      type: "memory_superseded",
      memoryId: "memory-old",
      supersededByMemoryId: "memory-new",
      reason: "broader canonical statement",
    }),
  ];

  assert.deepEqual(validateMoteMemoryStream(stream), { ok: true });
  const folded = foldMoteMemoryEvents(stream);

  assert.equal(folded.records.length, 2);
  assert.equal(folded.records[0]?.lifecycle, "superseded");
  assert.equal(folded.records[0]?.content, "The project uses provider B.");
  assert.equal(folded.records[0]?.history.length, 3);
  assert.equal(folded.records[0]?.supersededByMemoryId, "memory-new");
  assert.deepEqual(folded.current.map((record) => record.memoryId), ["memory-new"]);

  // Stream position, not timestamp, is authoritative.
  assert.equal(folded.records[0]?.content, "The project uses provider B.");
});

test("terminal memory cannot be revised again", () => {
  const stream: MoteMemoryEventEnvelope[] = [
    event("event-1", "2026-12-02T12:00:00.000Z", {
      type: "memory_created",
      memoryId: "memory-1",
      content: "Temporary fact.",
      evidence: { kind: "owner_statement", source: ownerSource },
      scope: { kind: "global" },
      visibility: { kind: "shared" },
    }),
    event("event-2", "2026-12-02T13:00:00.000Z", {
      type: "memory_deactivated",
      memoryId: "memory-1",
      reason: "no longer true",
    }),
    event("event-3", "2026-12-02T14:00:00.000Z", {
      type: "memory_revised",
      memoryId: "memory-1",
      revisionId: "revision-1",
      revisionKind: "amendment",
      content: "Should not be accepted.",
      evidence: { kind: "owner_confirmation", source: ownerSource },
      scope: { kind: "global" },
      visibility: { kind: "shared" },
    }),
  ];

  const result = validateMoteMemoryStream(stream);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.issues.map((issue) => issue.message).join("\n"), /inactive memory/u);
  }
  assert.throws(() => foldMoteMemoryEvents(stream), /mote_memory_stream_invalid/u);
});

test("supersede requires an already-created active replacement", () => {
  const stream: MoteMemoryEventEnvelope[] = [
    event("event-1", "2026-12-02T12:00:00.000Z", {
      type: "memory_created",
      memoryId: "memory-1",
      content: "Fact.",
      evidence: { kind: "owner_statement", source: ownerSource },
      scope: { kind: "global" },
      visibility: { kind: "shared" },
    }),
    event("event-2", "2026-12-02T13:00:00.000Z", {
      type: "memory_superseded",
      memoryId: "memory-1",
      supersededByMemoryId: "memory-missing",
    }),
  ];

  const result = validateMoteMemoryStream(stream);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.issues.map((issue) => issue.message).join("\n"), /replacement memory must already exist/u);
  }
});

test("grounding and visibility remain orthogonal", () => {
  assert.equal(
    isOwnerGroundedMemoryEvidence({
      kind: "owner_statement",
      source: ownerSource,
    }),
    true,
  );
  assert.equal(
    isOwnerGroundedMemoryEvidence({
      kind: "agent_inference",
      agentId: "agent-a",
      confidence: 0.9,
    }),
    false,
  );

  assert.equal(isMoteMemoryVisibleToAgent({ kind: "shared" }, "agent-b"), true);
  assert.equal(
    isMoteMemoryVisibleToAgent(
      { kind: "agent_private", agentId: "agent-a" },
      "agent-a",
    ),
    true,
  );
  assert.equal(
    isMoteMemoryVisibleToAgent(
      { kind: "agent_private", agentId: "agent-a" },
      "agent-b",
    ),
    false,
  );
});

test("persisted JSON cannot forge owner grounding or use confirmation on creation", () => {
  const forged = [{
    schemaVersion: 1,
    eventId: "event-forged",
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "memory_created",
      memoryId: "memory-forged",
      content: "forged",
      evidence: {
        kind: "owner_statement",
        source: {
          kind: "conversation_message",
          conversationId: "conversation-1",
          messageId: "message-1",
          role: "agent",
          agentId: "agent-a",
        },
      },
      scope: { kind: "global" },
      visibility: { kind: "shared" },
    },
  }] as unknown as MoteMemoryEventEnvelope[];

  const confirmationCreate = [{
    schemaVersion: 1,
    eventId: "event-confirm-create",
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "memory_created",
      memoryId: "memory-confirm-create",
      content: "cannot be born confirmed",
      evidence: {
        kind: "owner_confirmation",
        source: {
          kind: "manual_entry",
          entryId: "entry-1",
        },
      },
      scope: { kind: "global" },
      visibility: { kind: "shared" },
    },
  }] as unknown as MoteMemoryEventEnvelope[];

  const forgedResult = validateMoteMemoryStream(forged);
  assert.equal(forgedResult.ok, false);
  const confirmationResult = validateMoteMemoryStream(confirmationCreate);
  assert.equal(confirmationResult.ok, false);
  if (!confirmationResult.ok) {
    assert.match(
      confirmationResult.issues.map((issue) => issue.message).join("\n"),
      /creation cannot use owner confirmation/u,
    );
  }
});

test("malformed persisted envelopes fail closed without crashing validation", () => {
  const malformed = [
    null,
    { schemaVersion: 1, eventId: "event-x", occurredAt: "not-a-time", event: null },
  ] as unknown as MoteMemoryEventEnvelope[];

  assert.doesNotThrow(() => validateMoteMemoryStream(malformed));
  const result = validateMoteMemoryStream(malformed);
  assert.equal(result.ok, false);
});

