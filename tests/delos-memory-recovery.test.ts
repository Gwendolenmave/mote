import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";

const MEMORY_ID = "memory-recovery-1";

const creation = {
  schemaVersion: 1 as const,
  eventId: "memory-create-1",
  occurredAt: "2026-12-02T12:00:00.000Z",
  event: {
    type: "memory_created" as const,
    memoryId: MEMORY_ID,
    content: "Portable context belongs to the user.",
    evidence: {
      kind: "owner_statement" as const,
      source: {
        kind: "manual_entry" as const,
        entryId: "manual-memory-1",
      },
    },
    scope: { kind: "global" as const },
    visibility: { kind: "shared" as const },
  },
};

const confirmation = {
  eventId: "memory-confirm-1",
  occurredAt: "2026-12-02T12:00:01.000Z",
  actor: { kind: "owner" as const },
  event: {
    type: "owner_confirmed" as const,
    memoryId: MEMORY_ID,
  },
};

test("joint memory commit followed by lost acknowledgement replays as already appended after restart", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-memory-ack-"));
  const path = join(root, "memory.sqlite");

  const first = new SqliteMoteMemoryStore(path, {
    fault(point) {
      if (point === "after_commit") throw new Error("synthetic_ack_loss");
    },
  });
  try {
    assert.throws(
      () => first.appendJoint([creation], [confirmation]),
      /synthetic_ack_loss/u,
    );
  } finally {
    first.close();
  }

  const reopened = new SqliteMoteMemoryStore(path);
  try {
    assert.deepEqual(
      reopened.appendJoint([creation], [confirmation]),
      {
        status: "already_appended",
        memoryEvents: 1,
        governanceEvents: 1,
      },
    );
    const snapshot = reopened.read();
    assert.equal(snapshot.memoryEvents.length, 1);
    assert.equal(snapshot.governanceEvents.length, 1);
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("guarded creation replay is recognized before semantic duplicate classification", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-memory-guarded-ack-"));
  const path = join(root, "memory.sqlite");

  const first = new SqliteMoteMemoryStore(path, {
    fault(point) {
      if (point === "after_commit") throw new Error("synthetic_ack_loss");
    },
  });
  try {
    assert.throws(
      () =>
        first.appendNewMemoryGuarded(
          creation,
          [confirmation],
          "2026-12-02T12:00:01.000Z",
        ),
      /synthetic_ack_loss/u,
    );
  } finally {
    first.close();
  }

  const reopened = new SqliteMoteMemoryStore(path);
  try {
    assert.deepEqual(
      reopened.appendNewMemoryGuarded(
        creation,
        [confirmation],
        "2026-12-02T12:00:01.000Z",
      ),
      {
        status: "already_appended",
        memoryEvents: 1,
        governanceEvents: 1,
      },
      "retry must resolve the original operation, not report a semantic duplicate",
    );
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("same event identity with altered payload or stream fails closed", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(
      store.appendJoint([creation], [confirmation]).status,
      "appended",
    );

    const altered = store.appendMemory([{
      ...creation,
      event: {
        ...creation.event,
        content: "Changed content under the same event identity.",
      },
    }]);
    assert.equal(altered.status, "rejected");
    if (altered.status === "rejected") {
      assert.ok(
        altered.issues.some((issue) =>
          issue.message.includes("memory_event_id_payload_conflict"),
        ),
      );
    }

    const crossStream = store.appendGovernance([{
      eventId: creation.eventId,
      occurredAt: "2026-12-02T12:00:02.000Z",
      actor: { kind: "owner" },
      event: {
        type: "sealed",
        memoryId: MEMORY_ID,
      },
    }]);
    assert.equal(crossStream.status, "rejected");
    if (crossStream.status === "rejected") {
      assert.ok(
        crossStream.issues.some((issue) =>
          issue.message.includes("memory_event_id_payload_conflict"),
        ),
      );
    }

    const snapshot = store.read();
    assert.equal(snapshot.memoryEvents[0]?.event.type, "memory_created");
    assert.equal(snapshot.memoryEvents.length, 1);
    assert.equal(snapshot.governanceEvents.length, 1);
  } finally {
    store.close();
  }
});

test("mixed replay plus new event is rejected instead of partially extending an operation", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(store.appendMemory([creation]).status, "appended");

    const result = store.appendMemory([
      creation,
      {
        schemaVersion: 1,
        eventId: "memory-create-2",
        occurredAt: "2026-12-02T12:01:00.000Z",
        event: {
          type: "memory_created",
          memoryId: "memory-recovery-2",
          content: "A second fact.",
          evidence: {
            kind: "owner_statement",
            source: {
              kind: "manual_entry",
              entryId: "manual-memory-2",
            },
          },
          scope: { kind: "global" },
          visibility: { kind: "shared" },
        },
      },
    ]);

    assert.equal(result.status, "rejected");
    if (result.status === "rejected") {
      assert.ok(
        result.issues.some((issue) =>
          issue.message === "memory_partial_idempotency_set",
        ),
      );
    }
    assert.equal(store.read().memoryEvents.length, 1);
  } finally {
    store.close();
  }
});
