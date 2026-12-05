import assert from "node:assert/strict";
import test from "node:test";

import {
  importDelosMemoryMigration,
  projectDelosMemoryMigration,
  type DelosMemoryMigrationOptions,
} from "../adapters/migration/delos-memory.js";
import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";
import { foldMoteMemoryEvents } from "../core/domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../core/domain/memory-governance.js";

const options: DelosMemoryMigrationOptions = {
  legacyOwnerActor: "owner-v1",
  legacyAgentActor: "agent-v1",
  legacyAgentId: "legacy-agent",
  legacySignalActor: "signal-v1",
  legacyOwnerProposalOrigin: "owner-origin-v1",
  legacyAgentProposalOrigin: "agent-origin-v1",
  legacySignalProposalOrigin: "signal-origin-v1",
};

const audit = {
  sourceRepository: "example/delos",
  sourceVersion: "frozen-memory-fixture",
  importedAt: "2026-12-02T12:00:00.000Z",
} as const;

const memoryEvents = [
  {
    schemaVersion: 1,
    eventId: "memory-create-1",
    occurredAt: "2026-12-01T00:00:00.000Z",
    event: {
      type: "memory_created",
      memoryId: "memory-1",
      content: "The owner prefers portable context.",
      evidence: {
        kind: "user_statement",
        source: {
          kind: "conversation_message",
          conversationId: "conversation-1",
          turnId: "turn-1",
          messageId: "message-1",
          role: "user",
        },
      },
      scope: { kind: "shared" },
    },
  },
  {
    schemaVersion: 1,
    eventId: "memory-revise-1",
    occurredAt: "2026-12-01T01:00:00.000Z",
    event: {
      type: "memory_revised",
      memoryId: "memory-1",
      revisionId: "revision-1",
      revisionKind: "correction",
      content: "The owner prefers user-owned portable context.",
      evidence: {
        kind: "user_confirmation",
        source: {
          kind: "manual_entry",
          manualEntryId: "manual-1",
        },
      },
      scope: { kind: "shared" },
    },
  },
] as const;

const governanceEvents = [
  {
    eventId: "attributes-1",
    occurredAt: "2026-12-01T00:00:01.000Z",
    actor: "owner-v1",
    event: {
      type: "attributes_set",
      memoryId: "memory-1",
      title: "Context preference",
      tags: ["context"],
      scope: "global",
      sensitivity: "normal",
      importance: 3,
      sourceBasis: "explicit",
    },
  },
  {
    eventId: "provenance-1",
    occurredAt: "2026-12-01T00:00:02.000Z",
    actor: "agent-v1",
    event: {
      type: "provenance_set",
      memoryId: "memory-1",
      roles: {
        source_basis: "explicit",
        requested_by: "owner-v1",
        proposed_by: "agent-v1",
        proposal_origin: "agent-origin-v1",
      },
    },
  },
  {
    eventId: "confirmed-1",
    occurredAt: "2026-12-01T00:00:03.000Z",
    actor: "owner-v1",
    event: {
      type: "confirmed",
      memoryId: "memory-1",
      by: "owner-v1",
    },
  },
  {
    eventId: "unsafe-seal",
    occurredAt: "2026-12-01T00:00:04.000Z",
    actor: "agent-v1",
    event: {
      type: "sealed",
      memoryId: "memory-1",
    },
  },
] as const;

test("projection preserves event identity and owner authority while quarantining unsafe legacy governance", () => {
  const projected = projectDelosMemoryMigration({
    memoryEvents,
    governanceEvents,
    options,
    audit,
  });

  assert.deepEqual(
    projected.memoryEvents.map((event) => event.eventId),
    ["memory-create-1", "memory-revise-1"],
  );
  assert.deepEqual(
    projected.governanceEvents.map((event) => event.eventId),
    ["attributes-1", "provenance-1", "confirmed-1"],
  );
  assert.deepEqual(projected.receipt.skipped, [{
    stream: "governance",
    eventId: "unsafe-seal",
    type: "sealed",
    reason: "legacy sealed lacks owner authority",
  }]);

  const created = projected.memoryEvents[0];
  assert.equal(created?.occurredAt, "2026-12-01T00:00:00.000Z");
  assert.equal(created?.event.type, "memory_created");
  if (created?.event.type === "memory_created") {
    assert.deepEqual(created.event.scope, { kind: "global" });
    assert.deepEqual(created.event.visibility, { kind: "shared" });
    assert.deepEqual(created.event.evidence, {
      kind: "owner_statement",
      source: {
        kind: "conversation_message",
        conversationId: "conversation-1",
        messageId: "message-1",
        role: "owner",
      },
    });
  }

  const provenance = projected.governanceEvents.find(
    (event) => event.event.type === "provenance_set",
  );
  assert(provenance);
  if (provenance.event.type === "provenance_set") {
    assert.equal(provenance.event.roles.sourceBasis, "explicit");
    assert.equal(provenance.event.roles.requestedBy, "owner");
    assert.equal(provenance.event.roles.proposedBy, "legacy-agent");
    assert.equal(provenance.event.roles.proposalOrigin, "agent_proposal");
  }
});

test("import is idempotent across close/reopen because original event identities are retained", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    const first = importDelosMemoryMigration({
      store,
      memoryEvents,
      governanceEvents,
      options,
      audit,
    });
    assert.equal(first.outcome.status, "appended");
    assert.equal(first.receipt.projectedMemoryEvents, 2);
    assert.equal(first.receipt.projectedGovernanceEvents, 3);

    const second = importDelosMemoryMigration({
      store,
      memoryEvents,
      governanceEvents,
      options,
      audit,
    });
    assert.equal(second.outcome.status, "already_appended");
    assert.equal(second.receipt.sourceSha256, first.receipt.sourceSha256);

    const snapshot = store.read();
    assert.equal(snapshot.memoryEvents.length, 2);
    assert.equal(snapshot.governanceEvents.length, 3);

    const memory = foldMoteMemoryEvents(snapshot.memoryEvents);
    const governance = foldMoteMemoryGovernance(snapshot.governanceEvents);
    assert.equal(
      memory.records.find((record) => record.memoryId === "memory-1")?.content,
      "The owner prefers user-owned portable context.",
    );
    assert.equal(
      governance.overlays.get("memory-1")?.approvalState,
      "owner_confirmed",
    );
    assert.equal(
      governance.overlays.get("memory-1")?.sealState,
      "unsealed",
      "quarantined agent-only seal must never acquire owner authority",
    );
  } finally {
    store.close();
  }
});

test("same legacy event identity with changed payload fails closed on re-import", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(
      importDelosMemoryMigration({
        store,
        memoryEvents,
        governanceEvents,
        options,
        audit,
      }).outcome.status,
      "appended",
    );

    const changed = memoryEvents.map((event, index) =>
      index === 0
        ? {
            ...event,
            event: {
              ...event.event,
              content: "A conflicting payload under the same legacy event id.",
            },
          }
        : event,
    );

    const replay = importDelosMemoryMigration({
      store,
      memoryEvents: changed,
      governanceEvents,
      options,
      audit,
    });
    assert.equal(replay.outcome.status, "rejected");
    if (replay.outcome.status === "rejected") {
      assert.match(
        replay.outcome.issues.map((issue) => issue.message).join("\n"),
        /memory_event_id_payload_conflict/u,
      );
    }

    assert.equal(
      foldMoteMemoryEvents(store.read().memoryEvents).records[0]?.content,
      "The owner prefers user-owned portable context.",
    );
  } finally {
    store.close();
  }
});

test("agent-only confirmation never becomes owner-confirmed authority", () => {
  const projected = projectDelosMemoryMigration({
    memoryEvents: [memoryEvents[0]],
    governanceEvents: [
      governanceEvents[0],
      {
        eventId: "agent-confirm",
        occurredAt: "2026-12-01T00:00:03.000Z",
        actor: "agent-v1",
        event: {
          type: "confirmed",
          memoryId: "memory-1",
          by: "agent-v1",
        },
      },
    ],
    options,
    audit,
  });

  assert.equal(
    projected.governanceEvents.some(
      (event) => event.event.type === "owner_confirmed",
    ),
    false,
  );
  assert.deepEqual(projected.receipt.skipped, [{
    stream: "governance",
    eventId: "agent-confirm",
    type: "confirmed",
    reason: "legacy confirmation lacks owner authority",
  }]);
});
