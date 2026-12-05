import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";
import type { MoteInterestEventEnvelope } from "../core/domain/interest-ledger.js";

const ownerInterest = createOwnerInterest("Mote architecture");

function created(): MoteInterestEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: "interest-created-1",
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "interest_created",
      interestId: ownerInterest.id,
      topic: ownerInterest.topic,
      origin: ownerInterest.origin,
    },
  };
}

test("SQLite interest store appends and replays current state", () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    assert.equal(store.schemaVersion, 4);
    assert.deepEqual(store.append([created()]), {
      status: "appended",
      events: 1,
    });
    assert.equal(store.readInterests().length, 1);
    assert.equal(store.readInterests()[0]?.topic, "Mote architecture");
    assert.deepEqual(store.readNotes(), []);
  } finally {
    store.close();
  }
});

test("invalid interest append rolls back without changing authority", () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    assert.equal(store.append([created()]).status, "appended");
    const outcome = store.append([{
      schemaVersion: 1,
      eventId: "interest-invalid-reopen",
      occurredAt: "2026-12-02T02:00:00.000Z",
      event: {
        type: "interest_status_changed",
        interestId: "missing-interest",
        status: "paused",
      },
    }]);
    assert.equal(outcome.status, "rejected");
    assert.equal(store.readInterests().length, 1);
    assert.equal(store.readInterests()[0]?.status, "active");
  } finally {
    store.close();
  }
});

test("interest store survives close and reopen", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-interest-store-"));
  const path = join(root, "interests.sqlite");
  const first = new SqliteMoteInterestStore(path);
  try {
    assert.equal(first.append([created()]).status, "appended");
  } finally {
    first.close();
  }

  const reopened = new SqliteMoteInterestStore(path);
  try {
    assert.equal(reopened.readInterests()[0]?.id, ownerInterest.id);
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("validated backup preserves the interest event truth", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-interest-backup-"));
  const path = join(root, "interests.sqlite");
  const backup = join(root, "interests.backup.sqlite");
  const store = new SqliteMoteInterestStore(path);
  try {
    assert.equal(store.append([created()]).status, "appended");
    assert.deepEqual(store.backupTo(backup), {
      path: backup,
      integrity: "ok",
    schemaVersion: 4,
    });
  } finally {
    store.close();
  }

  const copy = new SqliteMoteInterestStore(backup, { readOnly: true });
  try {
    assert.equal(copy.readInterests()[0]?.topic, "Mote architecture");
  } finally {
    copy.close();
    rmSync(root, { recursive: true, force: true });
  }
});
