import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteCurrentStore } from "../adapters/current/sqlite/mote-current-store.js";
import type { MoteCurrentStateEventEnvelope } from "../core/domain/current-state.js";

function event(value = "Preparing the demo."): MoteCurrentStateEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: "current-operation-1",
    occurredAt: "2026-12-02T12:00:00.000Z",
    event: {
      type: "current_state_created",
      currentId: "current-operation-state",
      value,
      validFrom: "2026-12-02T12:00:00.000Z",
      validUntil: null,
      source: {
        kind: "manual_entry",
        entryId: "manual-operation-1",
      },
    },
  };
}

test("Delos parity: commit followed by lost acknowledgement resolves as already appended after restart", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-current-ack-"));
  const path = join(root, "current.sqlite");

  const first = new SqliteMoteCurrentStore(path, {
    fault(point) {
      if (point === "after_commit") {
        throw new Error("synthetic_ack_loss");
      }
    },
  });

  try {
    assert.throws(
      () => first.append([event()]),
      /synthetic_ack_loss/u,
    );
  } finally {
    first.close();
  }

  const reopened = new SqliteMoteCurrentStore(path);
  try {
    assert.deepEqual(reopened.append([event()]), {
      status: "already_appended",
      events: 1,
    });
    assert.equal(reopened.readAll().length, 1);
    assert.equal(
      reopened.readAll()[0]?.value,
      "Preparing the demo.",
    );
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Delos parity: same durable event id with different payload fails closed", () => {
  const store = new SqliteMoteCurrentStore(":memory:");
  try {
    assert.deepEqual(store.append([event()]), {
      status: "appended",
      events: 1,
    });

    const conflict = store.append([event("Different payload.")]);
    assert.equal(conflict.status, "rejected");
    if (conflict.status === "rejected") {
      assert.ok(
        conflict.issues.some((issue) =>
          issue.message.includes("event_id_payload_conflict"),
        ),
      );
    }
    assert.equal(store.readAll()[0]?.value, "Preparing the demo.");
  } finally {
    store.close();
  }
});
