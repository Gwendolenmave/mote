import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";

const ownerSource = {
  kind: "manual_entry" as const,
  entryId: "entry-1",
};

function memoryEvent(id = "memory-1", eventId = "event-memory-1") {
  return {
    schemaVersion: 1 as const,
    eventId,
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "memory_created" as const,
      memoryId: id,
      content: "The user owns portable context.",
      evidence: {
        kind: "owner_statement" as const,
        source: ownerSource,
      },
      scope: { kind: "project" as const, id: "mote" },
      visibility: { kind: "shared" as const },
    },
  };
}

function governanceEvents(id = "memory-1") {
  return [
    {
      eventId: "event-attributes-1",
      occurredAt: "2026-12-02T00:00:01.000Z",
      actor: { kind: "owner" as const },
      event: {
        type: "attributes_set" as const,
        memoryId: id,
        title: "Context ownership",
        tags: ["mote"],
        importance: 3 as const,
        contentClass: "standard" as const,
        sourceBasis: "explicit" as const,
      },
    },
    {
      eventId: "event-confirm-1",
      occurredAt: "2026-12-02T00:00:02.000Z",
      actor: { kind: "owner" as const },
      event: {
        type: "owner_confirmed" as const,
        memoryId: id,
      },
    },
  ];
}

test("SQLite store atomically appends and snapshots content plus governance", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(store.schemaVersion, 1);
    const outcome = store.appendJoint(
      [memoryEvent()],
      governanceEvents(),
    );
    assert.deepEqual(outcome, {
      status: "appended",
      memoryEvents: 1,
      governanceEvents: 2,
    });

    const snapshot = store.read();
    assert.equal(snapshot.memoryEvents.length, 1);
    assert.equal(snapshot.governanceEvents.length, 2);
    assert.equal(snapshot.memoryEvents[0]?.event.type, "memory_created");
    assert.equal(snapshot.governanceEvents[1]?.event.type, "owner_confirmed");
  } finally {
    store.close();
  }
});

test("invalid governance rolls back an otherwise valid joint content append", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    const outcome = store.appendJoint(
      [memoryEvent()],
      [{
        eventId: "bad-confirm",
        occurredAt: "2026-12-02T00:00:01.000Z",
        actor: { kind: "agent" as const, id: "agent-a" },
        event: {
          type: "owner_confirmed" as const,
          memoryId: "memory-1",
        },
      }],
    );

    assert.equal(outcome.status, "rejected");
    assert.deepEqual(store.read(), {
      memoryEvents: [],
      governanceEvents: [],
    });
  } finally {
    store.close();
  }
});

test("invalid content append cannot mutate a previously committed stream", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(store.appendMemory([memoryEvent()]).status, "appended");

    const outcome = store.appendMemory([{
      schemaVersion: 1,
      eventId: "event-revision-invalid",
      occurredAt: "2026-12-02T00:00:03.000Z",
      event: {
        type: "memory_revised",
        memoryId: "missing-memory",
        revisionId: "revision-1",
        revisionKind: "correction",
        content: "invalid",
        evidence: {
          kind: "owner_confirmation",
          source: ownerSource,
        },
        scope: { kind: "global" },
        visibility: { kind: "shared" },
      },
    }]);

    assert.equal(outcome.status, "rejected");
    assert.equal(store.read().memoryEvents.length, 1);
  } finally {
    store.close();
  }
});

test("event ids are unique across content and governance streams", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    const duplicateId = "same-event-id";
    const outcome = store.appendJoint(
      [memoryEvent("memory-1", duplicateId)],
      [{
        eventId: duplicateId,
        occurredAt: "2026-12-02T00:00:01.000Z",
        actor: { kind: "owner" as const },
        event: {
          type: "attributes_set" as const,
          memoryId: "memory-1",
          title: "Title",
          tags: [],
          importance: 1 as const,
          contentClass: "standard" as const,
        },
      }],
    );
    assert.equal(outcome.status, "rejected");
    assert.deepEqual(store.read(), {
      memoryEvents: [],
      governanceEvents: [],
    });
  } finally {
    store.close();
  }
});

test("validated backup can be reopened read-only with the same event truth", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-memory-store-"));
  const dbPath = join(root, "mote.db");
  const backupPath = join(root, "mote.backup.db");
  const store = new SqliteMoteMemoryStore(dbPath);
  try {
    assert.equal(
      store.appendJoint([memoryEvent()], governanceEvents()).status,
      "appended",
    );
    const report = store.backupTo(backupPath);
    assert.deepEqual(report, {
      path: backupPath,
      integrity: "ok",
      schemaVersion: 1,
    });

    const copy = new SqliteMoteMemoryStore(backupPath, { readOnly: true });
    try {
      assert.deepEqual(copy.read(), store.read());
      assert.throws(
        () => copy.appendMemory([memoryEvent("memory-2", "event-memory-2")]),
        /mote_memory_store_read_only/u,
      );
    } finally {
      copy.close();
    }
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
