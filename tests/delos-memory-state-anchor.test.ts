import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";

const MEMORY_ID = "memory-state-anchor";

function seed(store: SqliteMoteMemoryStore): void {
  const outcome = store.appendJoint(
    [{
      schemaVersion: 1,
      eventId: "content-created",
      occurredAt: "2026-12-02T00:00:00.000Z",
      event: {
        type: "memory_created",
        memoryId: MEMORY_ID,
        content: "The project uses the first design.",
        evidence: {
          kind: "owner_statement",
          source: { kind: "manual_entry", entryId: "manual-created" },
        },
        scope: { kind: "project", id: "mote" },
        visibility: { kind: "shared" },
      },
    }],
    [
      {
        eventId: "attributes-created",
        occurredAt: "2026-12-02T00:00:01.000Z",
        actor: { kind: "owner" },
        event: {
          type: "attributes_set",
          memoryId: MEMORY_ID,
          title: "Project design",
          tags: ["architecture"],
          importance: 3,
          contentClass: "standard",
          sourceBasis: "explicit",
        },
      },
      {
        eventId: "owner-confirmed",
        occurredAt: "2026-12-02T00:00:02.000Z",
        actor: { kind: "owner" },
        event: {
          type: "owner_confirmed",
          memoryId: MEMORY_ID,
        },
      },
    ],
  );
  assert.equal(outcome.status, "appended");
}

test("governance-only changes alter frozen state digest without changing content identity", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    seed(store);
    const before = store.latestMemoryStateAnchor(MEMORY_ID);
    assert(before);

    const changed = store.appendGovernance([{
      eventId: "retrieval-disabled",
      occurredAt: "2026-12-02T01:00:00.000Z",
      actor: { kind: "owner" },
      event: {
        type: "retrieval_set",
        memoryId: MEMORY_ID,
        enabled: false,
      },
    }]);
    assert.equal(changed.status, "appended");

    const after = store.latestMemoryStateAnchor(MEMORY_ID);
    assert(after);
    assert.ok(after.stateAnchorSeq > before.stateAnchorSeq);
    assert.equal(after.contentSha256, before.contentSha256);
    assert.equal(after.contentEventId, before.contentEventId);
    assert.notEqual(after.stateSha256, before.stateSha256);

    const historical = store.historicalMemoryState(
      MEMORY_ID,
      before.stateAnchorSeq,
    );
    assert(historical);
    assert.equal(historical.retrievalOverride, null);
    assert.equal(historical.approvalState, "owner_confirmed");

    const current = store.historicalMemoryState(
      MEMORY_ID,
      after.stateAnchorSeq,
    );
    assert(current);
    assert.equal(current.retrievalOverride, false);
  } finally {
    store.close();
  }
});

test("content revision changes both content and full-state digests while old prefix remains exact", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    seed(store);
    const before = store.latestMemoryStateAnchor(MEMORY_ID);
    assert(before);

    const revised = store.appendMemory([{
      schemaVersion: 1,
      eventId: "content-revised",
      occurredAt: "2026-12-02T02:00:00.000Z",
      event: {
        type: "memory_revised",
        memoryId: MEMORY_ID,
        revisionId: "revision-1",
        revisionKind: "correction",
        content: "The project uses the corrected design.",
        evidence: {
          kind: "owner_statement",
          source: { kind: "manual_entry", entryId: "manual-revision" },
        },
        scope: { kind: "project", id: "mote" },
        visibility: { kind: "shared" },
      },
    }]);
    assert.equal(revised.status, "appended");

    const after = store.latestMemoryStateAnchor(MEMORY_ID);
    assert(after);
    assert.equal(after.contentEventId, "content-revised");
    assert.notEqual(after.contentSha256, before.contentSha256);
    assert.notEqual(after.stateSha256, before.stateSha256);

    const historical = store.historicalMemoryState(
      MEMORY_ID,
      before.stateAnchorSeq,
    );
    assert(historical);
    assert.equal(historical.content, "The project uses the first design.");
    assert.equal(historical.contentEventId, "content-created");

    const current = store.historicalMemoryState(
      MEMORY_ID,
      after.stateAnchorSeq,
    );
    assert(current);
    assert.equal(current.content, "The project uses the corrected design.");
  } finally {
    store.close();
  }
});

test("frozen state anchor survives close and reopen with identical digests", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-state-anchor-"));
  const path = join(root, "memory.sqlite");

  const first = new SqliteMoteMemoryStore(path);
  let expected: ReturnType<SqliteMoteMemoryStore["latestMemoryStateAnchor"]>;
  try {
    seed(first);
    expected = first.latestMemoryStateAnchor(MEMORY_ID);
    assert(expected);
  } finally {
    first.close();
  }

  const reopened = new SqliteMoteMemoryStore(path);
  try {
    assert.deepEqual(reopened.latestMemoryStateAnchor(MEMORY_ID), expected);
    assert.deepEqual(
      reopened.historicalMemoryState(MEMORY_ID, expected!.stateAnchorSeq),
      reopened.historicalMemoryState(MEMORY_ID, expected!.stateAnchorSeq),
    );
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});
