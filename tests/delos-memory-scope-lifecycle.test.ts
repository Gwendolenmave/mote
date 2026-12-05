import assert from "node:assert/strict";
import test from "node:test";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";
import { foldMoteMemoryEvents } from "../core/domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../core/domain/memory-governance.js";
import { buildMoteMemoryView } from "../core/services/memory-view.js";

const NOW = "2026-12-02T12:00:00.000Z";

function creation(id: string, content: string) {
  return {
    schemaVersion: 1 as const,
    eventId: "create-" + id,
    occurredAt: "2026-12-01T00:00:00.000Z",
    event: {
      type: "memory_created" as const,
      memoryId: id,
      content,
      evidence: {
        kind: "owner_statement" as const,
        source: { kind: "manual_entry" as const, entryId: "manual-" + id },
      },
      scope: { kind: "global" as const },
      visibility: { kind: "shared" as const },
    },
  };
}

function attributes(
  id: string,
  eventId: string,
  scope: { kind: "global" } | { kind: "project"; id?: string } | { kind: "session"; id?: string } | { kind: "domain"; id: string },
) {
  return {
    eventId,
    occurredAt: "2026-12-01T00:01:00.000Z",
    actor: { kind: "owner" as const },
    event: {
      type: "attributes_set" as const,
      memoryId: id,
      title: "Scoped memory",
      tags: [],
      importance: 2 as const,
      contentClass: "standard" as const,
      sourceBasis: "explicit" as const,
      scope,
    },
  };
}

test("governance scope reclassification changes the current view without rewriting content history", () => {
  const memoryEvent = creation("memory-1", "A durable fact.");
  const memory = foldMoteMemoryEvents([memoryEvent]);
  const governance = foldMoteMemoryGovernance([
    attributes("memory-1", "attributes-work", { kind: "domain", id: "work" }),
    {
      eventId: "confirm-memory-1",
      occurredAt: "2026-12-01T00:02:00.000Z",
      actor: { kind: "owner" },
      event: { type: "owner_confirmed", memoryId: "memory-1" },
    },
  ]);

  const withoutScope = buildMoteMemoryView({
    memory,
    governance,
    agentId: "agent-a",
    nowIso: NOW,
  });
  assert.deepEqual(withoutScope.retrievable, []);
  assert.deepEqual(withoutScope.excluded, [{
    memoryId: "memory-1",
    reason: "scope_not_active",
  }]);

  const view = buildMoteMemoryView({
    memory,
    governance,
    activeScopes: [{ kind: "domain", id: "work" }],
    agentId: "agent-a",
    nowIso: NOW,
  });

  assert.deepEqual(view.retrievable[0]?.scope, {
    kind: "domain",
    id: "work",
  });
  assert.equal(memory.records[0]?.scope.kind, "global");
  assert.equal(memory.records[0]?.history.length, 1);
});

test("historical state anchors preserve scope changes at exact event prefixes", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(
      store.appendJoint(
        [creation("memory-2", "Scope changes are governance history.")],
        [
          attributes("memory-2", "attributes-project", {
            kind: "project",
            id: "alpha",
          }),
          {
            eventId: "confirm-memory-2",
            occurredAt: "2026-12-01T00:02:00.000Z",
            actor: { kind: "owner" },
            event: { type: "owner_confirmed", memoryId: "memory-2" },
          },
        ],
      ).status,
      "appended",
    );

    const before = store.latestMemoryStateAnchor("memory-2");
    assert(before);
    const beforeState = store.historicalMemoryState(
      "memory-2",
      before.stateAnchorSeq,
    );
    assert.deepEqual(beforeState?.scope, {
      kind: "project",
      id: "alpha",
    });

    assert.equal(
      store.appendGovernance([
        attributes("memory-2", "attributes-domain", {
          kind: "domain",
          id: "research",
        }),
      ]).status,
      "appended",
    );

    const after = store.latestMemoryStateAnchor("memory-2");
    assert(after);
    assert.notEqual(after.stateSha256, before.stateSha256);
    assert.deepEqual(
      store.historicalMemoryState("memory-2", before.stateAnchorSeq)?.scope,
      { kind: "project", id: "alpha" },
    );
    assert.deepEqual(
      store.historicalMemoryState("memory-2", after.stateAnchorSeq)?.scope,
      { kind: "domain", id: "research" },
    );
  } finally {
    store.close();
  }
});

test("a memory reclassified to session scope cannot remain durable duplicate authority", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(
      store.appendJoint(
        [creation("memory-session", "Temporary exact fact.")],
        [
          attributes("memory-session", "attributes-session", {
            kind: "session",
            id: "session-a",
          }),
          {
            eventId: "confirm-memory-session",
            occurredAt: "2026-12-01T00:02:00.000Z",
            actor: { kind: "owner" },
            event: {
              type: "owner_confirmed",
              memoryId: "memory-session",
            },
          },
        ],
      ).status,
      "appended",
    );

    const fresh = creation("memory-durable", "Temporary exact fact.");
    const outcome = store.appendNewMemoryGuarded(
      fresh,
      [{
        eventId: "confirm-memory-durable",
        occurredAt: NOW,
        actor: { kind: "owner" },
        event: {
          type: "owner_confirmed",
          memoryId: "memory-durable",
        },
      }],
      NOW,
    );

    assert.equal(outcome.status, "appended");
    assert.equal(store.read().memoryEvents.length, 2);
  } finally {
    store.close();
  }
});

test("incoming session scope in governance bypasses durable duplicate classification", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(
      store.appendJoint(
        [creation("memory-existing", "Same temporary sentence.")],
        [{
          eventId: "confirm-existing",
          occurredAt: NOW,
          actor: { kind: "owner" },
          event: {
            type: "owner_confirmed",
            memoryId: "memory-existing",
          },
        }],
      ).status,
      "appended",
    );

    const incoming = creation("memory-session-new", "Same temporary sentence.");
    const outcome = store.appendNewMemoryGuarded(
      incoming,
      [
        attributes("memory-session-new", "attributes-incoming-session", {
          kind: "session",
          id: "session-b",
        }),
        {
          eventId: "confirm-session-new",
          occurredAt: NOW,
          actor: { kind: "owner" },
          event: {
            type: "owner_confirmed",
            memoryId: "memory-session-new",
          },
        },
      ],
      NOW,
    );

    assert.equal(outcome.status, "appended");
  } finally {
    store.close();
  }
});
