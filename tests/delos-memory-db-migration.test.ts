import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";
import { readDelosMemoryLogRows } from "../adapters/migration/delos-memory-db.js";
import {
  importDelosMemoryLogMigration,
  type DelosMemoryMigrationOptions,
} from "../adapters/migration/delos-memory.js";
import { foldMoteMemoryEvents } from "../core/domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../core/domain/memory-governance.js";
import { buildMoteMemoryView } from "../core/services/memory-view.js";

const options: DelosMemoryMigrationOptions = {
  legacyOwnerActor: "owner-v1",
  legacyAgentActor: "agent-v1",
  legacyAgentId: "legacy-agent",
};

const audit = {
  sourceRepository: "example/delos",
  sourceVersion: "frozen-memory-db-fixture",
  importedAt: "2026-12-02T12:00:00.000Z",
} as const;

function insertLegacy(
  db: DatabaseSync,
  seq: number,
  subjectKind: string,
  subjectId: string,
  type: string,
  payload: unknown,
  actor: string,
): void {
  db.prepare(
    "INSERT INTO memory_events " +
      "(seq,event_id,subject_kind,subject_id,type,payload,occurred_at,actor) " +
      "VALUES (?,?,?,?,?,?,?,?)",
  ).run(
    seq,
    (payload as { eventId: string }).eventId,
    subjectKind,
    subjectId,
    type,
    JSON.stringify(payload),
    (payload as { occurredAt: string }).occurredAt,
    actor,
  );
}

function buildLegacyDb(path: string): void {
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "CREATE TABLE memory_events (" +
        "seq INTEGER PRIMARY KEY, " +
        "event_id TEXT NOT NULL UNIQUE, " +
        "subject_kind TEXT NOT NULL, " +
        "subject_id TEXT NOT NULL, " +
        "type TEXT NOT NULL, " +
        "payload TEXT NOT NULL, " +
        "occurred_at TEXT NOT NULL, " +
        "actor TEXT)",
    );

    insertLegacy(db, 1, "memory", "memory-1", "memory_created", {
      schemaVersion: 1,
      eventId: "memory-create-1",
      occurredAt: "2026-12-01T00:00:00.000Z",
      event: {
        type: "memory_created",
        memoryId: "memory-1",
        content: "Initial project fact.",
        evidence: {
          kind: "user_statement",
          source: {
            kind: "manual_entry",
            manualEntryId: "manual-1",
          },
        },
        scope: { kind: "shared" },
      },
    }, "system");

    insertLegacy(db, 2, "governance", "memory-1", "attributes_set", {
      eventId: "attributes-project",
      occurredAt: "2026-12-01T00:00:01.000Z",
      actor: "owner-v1",
      event: {
        type: "attributes_set",
        memoryId: "memory-1",
        title: "Project fact",
        tags: ["project"],
        scope: "project",
        sensitivity: "normal",
        importance: 2,
        sourceBasis: "explicit",
      },
    }, "owner-v1");

    insertLegacy(db, 3, "governance", "memory-1", "confirmed", {
      eventId: "confirmed-1",
      occurredAt: "2026-12-01T00:00:02.000Z",
      actor: "owner-v1",
      event: {
        type: "confirmed",
        memoryId: "memory-1",
        by: "owner-v1",
      },
    }, "owner-v1");

    insertLegacy(db, 4, "memory", "memory-1", "memory_revised", {
      schemaVersion: 1,
      eventId: "memory-revise-1",
      occurredAt: "2026-12-01T00:00:03.000Z",
      event: {
        type: "memory_revised",
        memoryId: "memory-1",
        revisionId: "revision-1",
        revisionKind: "correction",
        content: "Revised relationship fact.",
        evidence: {
          kind: "user_confirmation",
          source: {
            kind: "manual_entry",
            manualEntryId: "manual-2",
          },
        },
        scope: { kind: "shared" },
      },
    }, "system");

    insertLegacy(db, 5, "governance", "memory-1", "attributes_set", {
      eventId: "attributes-relationship",
      occurredAt: "2026-12-01T00:00:04.000Z",
      actor: "owner-v1",
      event: {
        type: "attributes_set",
        memoryId: "memory-1",
        title: "Relationship fact",
        tags: ["relationship"],
        scope: "relationship",
        sensitivity: "normal",
        importance: 3,
        sourceBasis: "explicit",
        entityIdentity: {
          aliases: ["Project Nightingale", "Bluebird"],
          sourceEventId: "memory-revise-1",
        },
      },
    }, "owner-v1");
  } finally {
    db.close();
  }
}

test("preferred DB migration preserves cross-stream global order and historical scope prefixes", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-delos-db-import-"));
  const legacyPath = join(root, "legacy.sqlite");
  const motePath = join(root, "mote.sqlite");
  buildLegacyDb(legacyPath);

  const rows = readDelosMemoryLogRows(legacyPath);
  assert.deepEqual(rows.map((row) => row.seq), [1, 2, 3, 4, 5]);

  const store = new SqliteMoteMemoryStore(motePath);
  try {
    const first = importDelosMemoryLogMigration({
      store,
      rows,
      options,
      audit,
    });
    assert.equal(first.outcome.status, "appended");
    assert.equal(first.receipt.ordering, "global_seq");
    assert.equal(first.receipt.sourceRows, 5);
    assert.equal(first.receipt.sourceRepository, "example/delos");
    assert.equal(first.receipt.sourceVersion, "frozen-memory-db-fixture");
    assert.equal(first.receipt.importedAt, "2026-12-02T12:00:00.000Z");
    assert.equal(first.receipt.skipped.length, 0);

    const rawOrder = store.db.prepare(
      "SELECT seq,event_id,stream FROM mote_memory_events ORDER BY seq",
    ).all() as Array<{ seq: number; event_id: string; stream: string }>;
    assert.deepEqual(
      rawOrder.map((row) => [row.seq, row.event_id, row.stream]),
      [
        [1, "memory-create-1", "memory"],
        [2, "attributes-project", "governance"],
        [3, "confirmed-1", "governance"],
        [4, "memory-revise-1", "memory"],
        [5, "attributes-relationship", "governance"],
      ],
    );

    const atProject = store.historicalMemoryState("memory-1", 3);
    assert(atProject);
    assert.equal(atProject.content, "Initial project fact.");
    assert.deepEqual(atProject.scope, { kind: "project" });

    const afterRevision = store.historicalMemoryState("memory-1", 4);
    assert(afterRevision);
    assert.equal(afterRevision.content, "Revised relationship fact.");
    assert.deepEqual(
      afterRevision.scope,
      { kind: "project" },
      "scope remains the prior governance truth until the later attributes event",
    );

    const final = store.historicalMemoryState("memory-1", 5);
    assert(final);
    assert.deepEqual(final.scope, {
      kind: "domain",
      id: "relationship",
    });

    const snapshot = store.read();
    const view = buildMoteMemoryView({
      memory: foldMoteMemoryEvents(snapshot.memoryEvents),
      governance: foldMoteMemoryGovernance(snapshot.governanceEvents),
      activeScopes: [{ kind: "domain", id: "relationship" }],
      agentId: "agent-a",
      nowIso: "2026-12-02T12:00:00.000Z",
    });
    assert.deepEqual(view.retrievable[0]?.entityIdentity, {
      aliases: ["Project Nightingale", "Bluebird"],
      sourceEventId: "memory-revise-1",
    });

    const replay = importDelosMemoryLogMigration({
      store,
      rows,
      options,
      audit,
    });
    assert.equal(replay.outcome.status, "already_appended");
    assert.equal(store.read().memoryEvents.length, 2);
    assert.equal(store.read().governanceEvents.length, 3);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("legacy source database is read-only and malformed payload fails before destination writes", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-delos-db-invalid-"));
  const legacyPath = join(root, "legacy.sqlite");
  buildLegacyDb(legacyPath);

  const db = new DatabaseSync(legacyPath);
  try {
    db.prepare(
      "UPDATE memory_events SET payload=? WHERE seq=4",
    ).run("{not-json");
  } finally {
    db.close();
  }

  assert.throws(
    () => readDelosMemoryLogRows(legacyPath),
    /delos_migration_payload_json_invalid:seq=4/u,
  );

  const verify = new DatabaseSync(legacyPath, { readOnly: true });
  try {
    const count = verify.prepare(
      "SELECT COUNT(*) AS count FROM memory_events",
    ).get() as { count: number };
    assert.equal(count.count, 5);
  } finally {
    verify.close();
    rmSync(root, { recursive: true, force: true });
  }
});
