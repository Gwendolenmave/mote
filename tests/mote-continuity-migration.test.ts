import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  importMoteContinuityBundle,
  projectMoteContinuityImport,
  type MoteContinuityImportBundle,
} from "../adapters/migration/continuity-bundle.js";
import { moteDailyJournalKey, SqliteMoteContinuityStore } from "../adapters/continuity/sqlite/mote-continuity-store.js";

const audit = {
  sourceRepository: "example/source",
  sourceVersion: "frozen-v1",
  importedAt: "2026-12-04T12:00:00.000Z",
} as const;

const memoryId = "memory-1";
const episodeId = "ep-" + "1".repeat(64);
const interestId = "interest-1";
const noteId = "reading-1";

function bundle(): MoteContinuityImportBundle {
  return {
    schemaVersion: 1,
    activities: [
      {
        sourceRecordId: "legacy-activity-a",
        agentId: "legacy-agent",
        source: "legacy-import",
        conversationId: "conversation-1",
        externalTurnKey: "turn-1",
        jobId: "wake",
        occurredAt: "2026-12-03T10:00:00.000Z",
        kind: "recall",
        scope: { kind: "domain", id: "project" },
        note: "Recalled the relevant project context.",
        continuation: {
          state: "continue",
          text: "Continue the project context.",
          from: null,
        },
        delivery: {
          kind: "no_send",
          reason: "background",
          text: null,
        },
        contextRefs: [
          { kind: "memory", id: memoryId, versionHash: "a".repeat(64) },
          { kind: "episode", id: episodeId, versionHash: "b".repeat(64) },
          {
            kind: "interest-reading",
            interestId,
            noteId,
            sourceId: "source-1",
            sourceVersionId: "source-version-1",
          },
        ],
        operationRefs: ["operation-1"],
      },
      {
        sourceRecordId: "legacy-activity-b",
        agentId: "legacy-agent",
        source: "legacy-import",
        conversationId: "conversation-1",
        externalTurnKey: "turn-2",
        jobId: "wake",
        occurredAt: "2026-12-03T11:00:00.000Z",
        kind: "reflect",
        scope: { kind: "domain", id: "project" },
        note: "Reflected on the prior activity.",
        continuation: {
          state: "continue",
          text: "Continue from the prior activity.",
          from: null,
        },
        continuationFromSourceRecordId: "legacy-activity-a",
        delivery: {
          kind: "send",
          reason: null,
          text: "A useful reflection.",
        },
        contextRefs: [{
          kind: "activity-source",
          sourceRecordId: "legacy-activity-a",
        }],
        operationRefs: [],
      },
    ],
    terminals: [{
      sourceRecordId: "legacy-activity-a",
      sourceEventId: "legacy-terminal-a",
      occurredAt: "2026-12-03T10:01:00.000Z",
      status: "completed",
      reason: "wake_completed",
      sourcePayloadHash: "c".repeat(64),
    }],
    visibility: [{
      sourceRecordId: "legacy-activity-a",
      sourceEventId: "legacy-visibility-a",
      occurredAt: "2026-12-03T10:02:00.000Z",
      hidden: true,
      operationId: "owner-hide-a",
    }],
    journals: [{
      target: {
        date: "2026-12-03",
        timezone: "Asia/Shanghai",
        windowStart: "2026-12-02T16:00:00.000Z",
        windowEnd: "2026-12-03T16:00:00.000Z",
        scheduledAt: "2026-12-03T16:00:00.000Z",
      },
      scope: { kind: "domain", id: "project" },
      body: "The project context was recalled and then reflected on.",
      sourceManifest: [
        {
          kind: "context-ref",
          ref: {
            kind: "activity-source",
            sourceRecordId: "legacy-activity-a",
          },
          versionHash: "c".repeat(64),
        },
        {
          kind: "transcript-span",
          conversationId: "conversation-1",
          turnId: "turn-2",
          messageIds: ["message-1", "message-2"],
          contentHash: "d".repeat(64),
          contextDomain: "reality",
        },
        {
          kind: "state-snapshot",
          namespace: "legacy-current-state",
          observedAt: "2026-12-03T15:59:00.000Z",
          snapshotHash: "e".repeat(64),
        },
      ],
      coverage: [
        {
          lane: "activity",
          inventoryCount: 2,
          includedCount: 1,
          omittedCount: 1,
          coveredIntervals: [{
            start: "2026-12-03T10:00:00.000Z",
            end: "2026-12-03T11:00:00.000Z",
          }],
          omittedIntervals: [{
            start: "2026-12-03T11:00:00.000Z",
            end: "2026-12-03T12:00:00.000Z",
          }],
        },
      ],
      evidenceAudit: {
        inputFingerprint: "f".repeat(64),
        sourceReadsComplete: true,
        manifestFingerprint: "1".repeat(64),
      },
      promptSha256: "2".repeat(64),
      modelIdentity: "legacy-model",
    }],
  };
}

const knownReferences = {
  memoryIds: new Set([memoryId]),
  episodeIds: new Set([episodeId]),
  interestIds: new Set([interestId]),
  noteIds: new Set([noteId]),
};

test("Continuity bundle rewrites source Activity refs and preserves lifecycle plus Journal evidence", () => {
  const projected = projectMoteContinuityImport({
    bundle: bundle(),
    audit,
    knownReferences,
  });
  assert.equal(projected.activities.length, 2);
  assert.equal(projected.lifecycle.length, 2);
  assert.equal(projected.journals.length, 1);
  assert.equal(projected.receipt.sourceActivityCount, 2);
  assert.equal(projected.receipt.projectedLifecycleEvents, 2);

  const firstId =
    projected.receipt.sourceRecordIdMap["legacy-activity-a"]!;
  const second = projected.activities.find(
    (activity) =>
      activity.sourceRecordId === "legacy-activity-b",
  )!;
  assert.deepEqual(second.contextRefs, [{
    kind: "activity",
    id: firstId,
  }]);
  assert.equal(second.continuation?.from, firstId);

  const journal = projected.journals[0]!;
  assert.equal(journal.target.scheduledAt, "2026-12-03T16:00:00.000Z");
  assert.equal(journal.evidenceAudit?.sourceReadsComplete, true);
  assert.equal(
    journal.coverage[0]?.coveredIntervals?.[0]?.start,
    "2026-12-03T10:00:00.000Z",
  );
  assert.deepEqual(journal.sourceManifest[0], {
    kind: "context-ref",
    ref: { kind: "activity", id: firstId },
    versionHash: "c".repeat(64),
  });

  const store = new SqliteMoteContinuityStore(":memory:");
  try {
    const first = importMoteContinuityBundle({
      store,
      bundle: bundle(),
      audit,
      knownReferences,
    });
    assert.equal(first.status, "imported");

    const replay = importMoteContinuityBundle({
      store,
      bundle: bundle(),
      audit,
      knownReferences,
    });
    assert.equal(replay.status, "already_imported");

    assert.equal(
      store.readActivities({ limit: 20 }).length,
      1,
      "hidden imported Activity must stay outside normal continuity recall",
    );
    const views = store.readActivityViews({
      limit: 20,
      includeHidden: true,
    });
    assert.equal(views.length, 2);
    const hidden = views.find(
      (view) =>
        view.record.sourceRecordId === "legacy-activity-a",
    )!;
    assert.equal(hidden.lifecycle.hidden, true);
    assert.equal(hidden.lifecycle.terminal?.status, "completed");

    const journals = store.readLatestJournals(10);
    assert.equal(journals.length, 1);
    assert.equal(journals[0]?.evidenceAudit?.inputFingerprint, "f".repeat(64));
  } finally {
    store.close();
  }
});

test("continuity schema v3 upgrades Journal rows to provenance-aware v4 identity", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-continuity-v4-"));
  const path = join(root, "continuity.sqlite");
  const projected = projectMoteContinuityImport({
    bundle: bundle(),
    audit,
    knownReferences,
  });
  const journal = projected.journals[0]!;
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "CREATE TABLE mote_continuity_migration_ledger (" +
        "version INTEGER PRIMARY KEY,description TEXT NOT NULL,applied_at TEXT NOT NULL,checksum TEXT NOT NULL);" +
      "CREATE TABLE mote_daily_journals (" +
        "seq INTEGER PRIMARY KEY AUTOINCREMENT,journal_key TEXT NOT NULL,body_sha256 TEXT NOT NULL," +
        "window_end TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(journal_key,body_sha256));" +
      "CREATE INDEX idx_mote_daily_journals_window ON mote_daily_journals(window_end,seq);",
    );
    const insertLedger = db.prepare(
      "INSERT INTO mote_continuity_migration_ledger(version,description,applied_at,checksum) VALUES(?,?,?,?)",
    );
    for (const version of [1, 2, 3]) {
      insertLedger.run(version, "legacy", "2026-12-05T00:00:00.000Z", String(version).repeat(64));
    }
    db.prepare(
      "INSERT INTO mote_daily_journals(journal_key,body_sha256,window_end,payload) VALUES(?,?,?,?)",
    ).run(
      moteDailyJournalKey(journal),
      journal.bodySha256,
      journal.target.windowEnd,
      JSON.stringify(journal),
    );
  } finally {
    db.close();
  }

  const store = new SqliteMoteContinuityStore(path);
  try {
    assert.equal(store.schemaVersion, 4);
    const latest = store.readLatestJournals(10);
    assert.equal(latest.length, 1);
    assert.equal(latest[0]?.bodySha256, journal.bodySha256);
    assert.equal(
      latest[0]?.evidenceAudit?.manifestFingerprint,
      journal.evidenceAudit?.manifestFingerprint,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Continuity bundle fails closed on dangling cross-layer references before import", () => {
  const base = bundle();
  const changed: MoteContinuityImportBundle = {
    ...base,
    activities: base.activities.map((activity, index) =>
      index === 0
        ? {
            ...activity,
            contextRefs: [
              { kind: "memory", id: "missing-memory" },
              ...activity.contextRefs.slice(1),
            ],
          }
        : activity
    ),
  };

  assert.throws(
    () => projectMoteContinuityImport({
      bundle: changed,
      audit,
      knownReferences,
    }),
    /mote_continuity_import_memory_ref_missing/u,
  );
});

test("same frozen source record with changed payload conflicts instead of silently appending a second Activity", () => {
  const store = new SqliteMoteContinuityStore(":memory:");
  try {
    assert.equal(
      importMoteContinuityBundle({
        store,
        bundle: bundle(),
        audit,
        knownReferences,
      }).status,
      "imported",
    );

    const base = bundle();
    const changed: MoteContinuityImportBundle = {
      ...base,
      activities: base.activities.map((activity, index) =>
        index === 0
          ? {
              ...activity,
              note: "Tampered under the same frozen source record.",
            }
          : activity
      ),
    };
    assert.throws(
      () => importMoteContinuityBundle({
        store,
        bundle: changed,
        audit,
        knownReferences,
      }),
      /mote_activity_id_payload_conflict/u,
    );
  } finally {
    store.close();
  }
});
