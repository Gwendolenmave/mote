import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteCurrentStore } from "../adapters/current/sqlite/mote-current-store.js";
import type { MoteCurrentStateEventEnvelope } from "../core/domain/current-state.js";

function event(): MoteCurrentStateEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: "current-event-1",
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "current_state_created",
      currentId: "current-1",
      value: "The user is preparing Mote for review.",
      validFrom: "2026-12-02T00:00:00.000Z",
      validUntil: "2026-12-03T00:00:00.000Z",
      source: {
        kind: "conversation_message",
        conversationId: "conversation-1",
        messageId: "message-1",
        turnId: "turn-1",
      },
    },
  };
}

test("SQLite current store exposes only state active at the requested instant", () => {
  const store = new SqliteMoteCurrentStore(":memory:");
  try {
    assert.equal(store.schemaVersion, 1);
    assert.deepEqual(store.append([event()]), {
      status: "appended",
      events: 1,
    });

    const active = store.read("2026-12-02T12:00:00.000Z");
    assert.equal(active.length, 1);
    assert.deepEqual(active[0], {
      id: "current-1",
      value: "The user is preparing Mote for review.",
      validFrom: "2026-12-02T00:00:00.000Z",
      validUntil: "2026-12-03T00:00:00.000Z",
      sourceMessageId: "message-1",
      sourceTurnId: "turn-1",
      supersedes: null,
      revision: 0,
      temporalMetadata: null,
    });

    assert.deepEqual(
      store.read("2026-12-03T00:00:00.000Z"),
      [],
    );
  } finally {
    store.close();
  }
});

test("invalid append rolls back without changing current-state authority", () => {
  const store = new SqliteMoteCurrentStore(":memory:");
  try {
    assert.equal(store.append([event()]).status, "appended");
    const outcome = store.append([{
      schemaVersion: 1,
      eventId: "bad-deactivate",
      occurredAt: "2026-12-02T01:00:00.000Z",
      event: {
        type: "current_state_deactivated",
        currentId: "missing-current",
      },
    }]);
    assert.equal(outcome.status, "rejected");
    assert.equal(store.readAll().length, 1);
    assert.equal(store.readAll()[0]?.lifecycle, "active");
  } finally {
    store.close();
  }
});

test("current store survives close and reopen with identical event truth", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-current-store-"));
  const path = join(root, "current.sqlite");

  const first = new SqliteMoteCurrentStore(path);
  try {
    assert.equal(first.append([event()]).status, "appended");
  } finally {
    first.close();
  }

  const reopened = new SqliteMoteCurrentStore(path);
  try {
    assert.equal(
      reopened.read("2026-12-02T12:00:00.000Z")[0]?.id,
      "current-1",
    );
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("validated backup reopens read-only with the same current-state truth", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-current-backup-"));
  const path = join(root, "current.sqlite");
  const backup = join(root, "current.backup.sqlite");

  const store = new SqliteMoteCurrentStore(path);
  try {
    assert.equal(store.append([event()]).status, "appended");
    assert.deepEqual(store.backupTo(backup), {
      path: backup,
      integrity: "ok",
      schemaVersion: 1,
    });
  } finally {
    store.close();
  }

  const copy = new SqliteMoteCurrentStore(backup, { readOnly: true });
  try {
    assert.equal(
      copy.read("2026-12-02T12:00:00.000Z")[0]?.value,
      "The user is preparing Mote for review.",
    );
  } finally {
    copy.close();
    rmSync(root, { recursive: true, force: true });
  }
});
