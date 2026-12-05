import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  importDelosCurrentMigration,
  projectDelosCurrentMigration,
  readDelosCurrentDatabase,
  type DelosCurrentRow,
} from "../adapters/migration/delos-current-db.js";
import { SqliteMoteCurrentStore } from "../adapters/current/sqlite/mote-current-store.js";

const audit = {
  sourceRepository: "example/delos",
  sourceVersion: "frozen-current-fixture",
  importedAt: "2026-12-02T12:00:00.000Z",
} as const;

const T0 = "2026-12-01T00:00:00.000Z";
const T1 = "2026-12-01T01:00:00.000Z";
const T2 = "2026-12-01T02:00:00.000Z";
const T3 = "2026-12-01T03:00:00.000Z";
const BOUNDARY_1 = "2026-12-03T00:00:00.000Z";
const BOUNDARY_2 = "2026-12-04T00:00:00.000Z";

function row(input: {
  id: string;
  value: string;
  validFrom: string;
  validUntil: string | null;
  supersedes?: string | null;
  status?: "active" | "expired" | "superseded";
  createdAt: string;
  revision: number;
  source?: string;
  sourceMessageId?: string | null;
  sourceTurnId?: string | null;
  temporalMetadata?: unknown | null;
}): DelosCurrentRow {
  const sourceMessageId =
    input.sourceMessageId !== undefined
      ? input.sourceMessageId
      : input.source ?? null;
  const sourceTurnId =
    input.sourceTurnId !== undefined
      ? input.sourceTurnId
      : input.source === undefined
        ? null
        : "turn-" + input.source;
  return {
    id: input.id,
    value: input.value,
    sourceMessageId,
    sourceTurnId,
    validFrom: input.validFrom,
    validUntil: input.validUntil,
    supersedes: input.supersedes ?? null,
    status: input.status ?? "active",
    createdAt: input.createdAt,
    revision: input.revision,
    temporalMetadata: input.temporalMetadata ?? null,
  };
}

const A0 = row({
  id: "current-a",
  value: "The original arrangement remains in force.",
  validFrom: T0,
  validUntil: null,
  createdAt: T0,
  revision: 0,
  source: "message-a",
  temporalMetadata: {
    version: 1,
    from: { basis: "instant" },
    until: null,
  },
});

const A1 = row({
  ...A0,
  validUntil: BOUNDARY_1,
  revision: 1,
  temporalMetadata: {
    version: 1,
    from: { basis: "instant" },
    until: {
      basis: "calendar_day_boundary",
      date: "2026-12-03",
      timezone: "UTC",
    },
  },
});

const A2 = row({
  ...A0,
  revision: 2,
});

const A3 = row({
  ...A0,
  validUntil: BOUNDARY_2,
  revision: 3,
  temporalMetadata: {
    version: 1,
    from: { basis: "instant" },
    until: {
      basis: "calendar_day_boundary",
      date: "2026-12-04",
      timezone: "UTC",
    },
  },
});

const A4 = row({
  ...A0,
  revision: 4,
});

const B0 = row({
  id: "current-b",
  value: "The first scheduled arrangement.",
  validFrom: BOUNDARY_1,
  validUntil: null,
  supersedes: "current-a",
  createdAt: T1,
  revision: 0,
  source: "message-b",
  temporalMetadata: {
    version: 1,
    from: {
      basis: "calendar_day_boundary",
      date: "2026-12-03",
      timezone: "UTC",
    },
    until: null,
  },
});

const B1 = row({
  ...B0,
  status: "superseded",
  revision: 1,
});

const C0 = row({
  id: "current-c",
  value: "The replacement scheduled arrangement.",
  validFrom: BOUNDARY_2,
  validUntil: null,
  supersedes: "current-a",
  createdAt: T2,
  revision: 0,
  source: "message-c",
  temporalMetadata: {
    version: 1,
    from: {
      basis: "calendar_day_boundary",
      date: "2026-12-04",
      timezone: "UTC",
    },
    until: null,
  },
});

const C1 = row({
  ...C0,
  status: "superseded",
  revision: 1,
});

function receipt(input: {
  operationKey: string;
  requestHash: string;
  intent:
    | "add"
    | "transition"
    | "replace_pending"
    | "cancel_pending";
  committedAt: string;
  before: readonly DelosCurrentRow[];
  after: readonly DelosCurrentRow[];
  newIds: readonly string[];
  schedulePrior?: DelosCurrentRow | null;
}) {
  return {
    version: 1,
    request: {
      operationKey: input.operationKey,
      requestHash: input.requestHash,
      intent: input.intent,
    },
    before: input.before,
    after: input.after,
    newIds: input.newIds,
    schedulePrior: input.schedulePrior ?? null,
    appliedBoundary: null,
    cancelsOperationKey: null,
    committedAt: input.committedAt,
  };
}

function makeSource(path: string): void {
  const db = new DatabaseSync(path);
  try {
    db.exec([
      "CREATE TABLE current_situation (",
      "id TEXT PRIMARY KEY,",
      "value TEXT NOT NULL,",
      "source_message_id TEXT,",
      "source_turn_id TEXT,",
      "valid_from TEXT NOT NULL,",
      "valid_until TEXT,",
      "supersedes TEXT,",
      "status TEXT NOT NULL,",
      "created_at TEXT NOT NULL,",
      "revision INTEGER NOT NULL DEFAULT 0,",
      "temporal_metadata TEXT",
      ");",
      "CREATE TABLE current_situation_operations (",
      "operation_key TEXT PRIMARY KEY,",
      "request_hash TEXT NOT NULL,",
      "receipt_json TEXT NOT NULL,",
      "committed_at TEXT NOT NULL",
      ");",
      "PRAGMA user_version=1;",
    ].join("\n"));

    const insert = db.prepare(
      "INSERT INTO current_situation " +
        "(id,value,source_message_id,source_turn_id,valid_from,valid_until," +
        "supersedes,status,created_at,revision,temporal_metadata) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    );
    for (const item of [A4, B1, C1]) {
      insert.run(
        item.id,
        item.value,
        item.sourceMessageId,
        item.sourceTurnId,
        item.validFrom,
        item.validUntil,
        item.supersedes,
        item.status,
        item.createdAt,
        item.revision,
        item.temporalMetadata === null
          ? null
          : JSON.stringify(item.temporalMetadata),
      );
    }

    const operations = [
      {
        key: "z-add",
        hash: "a".repeat(64),
        at: T0,
        value: receipt({
          operationKey: "z-add",
          requestHash: "a".repeat(64),
          intent: "add",
          committedAt: T0,
          before: [],
          after: [A0],
          newIds: ["current-a"],
        }),
      },
      {
        key: "a-transition",
        hash: "b".repeat(64),
        at: T1,
        value: receipt({
          operationKey: "a-transition",
          requestHash: "b".repeat(64),
          intent: "transition",
          committedAt: T1,
          before: [A0],
          after: [A1, B0],
          newIds: ["current-b"],
          schedulePrior: A0,
        }),
      },
      {
        key: "m-replace",
        hash: "c".repeat(64),
        at: T2,
        value: receipt({
          operationKey: "m-replace",
          requestHash: "c".repeat(64),
          intent: "replace_pending",
          committedAt: T2,
          before: [A1, B0],
          after: [A3, B1, C0],
          newIds: ["current-c"],
          schedulePrior: A2,
        }),
      },
      {
        key: "b-cancel",
        hash: "d".repeat(64),
        at: T3,
        value: receipt({
          operationKey: "b-cancel",
          requestHash: "d".repeat(64),
          intent: "cancel_pending",
          committedAt: T3,
          before: [A3, C0],
          after: [A4, C1],
          newIds: [],
        }),
      },
    ];

    const insertOperation = db.prepare(
      "INSERT INTO current_situation_operations " +
        "(operation_key,request_hash,receipt_json,committed_at) " +
        "VALUES (?,?,?,?)",
    );
    for (const operation of operations) {
      insertOperation.run(
        operation.key,
        operation.hash,
        JSON.stringify(operation.value),
        operation.at,
      );
    }
  } finally {
    db.close();
  }
}

test("receipt-first Current migration preserves schedule replace cancel history in SQLite commit order", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-current-receipts-"));
  const sourcePath = join(root, "delos.sqlite");
  makeSource(sourcePath);

  try {
    const snapshot = readDelosCurrentDatabase(sourcePath);
    assert.deepEqual(
      snapshot.receipts.map((item) => item.operationKey),
      ["z-add", "a-transition", "m-replace", "b-cancel"],
      "receipt replay follows SQLite insertion order, not operation-key order",
    );

    const projected = projectDelosCurrentMigration(snapshot, audit);
    assert.equal(projected.receipt.historyMode, "receipt_replay");
    assert.equal(projected.receipt.seededRows, 0);
    assert.equal(projected.receipt.replayedOperations, 4);
    assert.equal(projected.receipt.sourceRowCount, 3);
    assert.equal(projected.receipt.sourceReceiptCount, 4);

    const target = new SqliteMoteCurrentStore(":memory:");
    try {
      assert.equal(target.append(projected.events).status, "appended");
      const records = target.readAll();

      const a = records.find((item) => item.currentId === "current-a");
      const b = records.find((item) => item.currentId === "current-b");
      const c = records.find((item) => item.currentId === "current-c");

      assert.equal(a?.lifecycle, "active");
      assert.equal(a?.revision, 4);
      assert.equal(a?.validUntil, null);
      assert.equal(b?.lifecycle, "superseded");
      assert.equal(b?.revision, 1);
      assert.equal(c?.lifecycle, "superseded");
      assert.equal(c?.revision, 1);
      assert.equal(a?.source.kind, "imported_record");
      if (a?.source.kind === "imported_record") {
        assert.equal(a.source.sourceMessageId, "message-a");
        assert.equal(a.source.sourceTurnId, "turn-message-a");
      }

      assert.deepEqual(
        target.read("2026-12-02T12:00:00.000Z").map((item) => item.id),
        ["current-a"],
      );

      const aHistory = a?.history ?? [];
      const revisions = aHistory
        .filter((entry) => entry.event.type === "current_state_revised")
        .map((entry) =>
          entry.event.type === "current_state_revised"
            ? entry.event.revision
            : null
        );
      assert.deepEqual(
        revisions,
        [1, 2, 3, 4],
        "replace_pending preserves its intermediate restored predecessor revision",
      );
    } finally {
      target.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Current DB import is exact-replay idempotent with receipt history", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-current-idempotent-"));
  const sourcePath = join(root, "delos.sqlite");
  const targetPath = join(root, "current.sqlite");
  makeSource(sourcePath);

  const snapshot = readDelosCurrentDatabase(sourcePath);
  const target = new SqliteMoteCurrentStore(targetPath);
  try {
    const first = importDelosCurrentMigration({ store: target, snapshot, audit });
    assert.equal(first.outcome.status, "appended");

    const second = importDelosCurrentMigration({ store: target, snapshot, audit });
    assert.equal(second.outcome.status, "already_appended");
    assert.equal(second.receipt.historyMode, "receipt_replay");
    assert.equal(
      second.receipt.sourceReceiptsSha256,
      first.receipt.sourceReceiptsSha256,
    );
    assert.equal(target.readAll().length, 3);
  } finally {
    target.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("tampered receipt identity fails before destination writes", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-current-tamper-"));
  const sourcePath = join(root, "delos.sqlite");
  makeSource(sourcePath);

  try {
    const snapshot = readDelosCurrentDatabase(sourcePath);
    const tampered = {
      ...snapshot,
      receipts: snapshot.receipts.map((item, index) =>
        index === 1
          ? { ...item, requestHash: "f".repeat(64) }
          : item,
      ),
    };
    assert.throws(
      () => projectDelosCurrentMigration(tampered, audit),
      /delos_current_receipt_identity_mismatch/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("final table drift from replayed receipts fails closed", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-current-final-drift-"));
  const sourcePath = join(root, "delos.sqlite");
  makeSource(sourcePath);

  try {
    const snapshot = readDelosCurrentDatabase(sourcePath);
    const changed = {
      ...snapshot,
      rows: snapshot.rows.map((item) =>
        item.id === "current-a"
          ? { ...item, value: "Conflicting final-table value." }
          : item,
      ),
    };
    assert.throws(
      () => projectDelosCurrentMigration(changed, audit),
      /delos_current_final_mismatch:current-a/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("receipt-free legacy snapshot remains supported but is explicitly marked final_snapshot", () => {
  const snapshot = {
    rows: [
      row({
        id: "legacy-a",
        value: "Legacy predecessor.",
        validFrom: T0,
        validUntil: null,
        createdAt: T0,
        revision: 2,
      }),
      row({
        id: "legacy-b",
        value: "Canceled legacy successor.",
        validFrom: BOUNDARY_1,
        validUntil: null,
        supersedes: "legacy-a",
        status: "superseded" as const,
        createdAt: T1,
        revision: 1,
      }),
    ],
    receipts: [],
  };

  const projected = projectDelosCurrentMigration(snapshot, audit);
  assert.equal(projected.receipt.sourceRepository, "example/delos");
  assert.equal(projected.receipt.sourceVersion, "frozen-current-fixture");
  assert.equal(projected.receipt.importedAt, "2026-12-02T12:00:00.000Z");
  assert.equal(projected.receipt.historyMode, "final_snapshot");
  assert.equal(projected.receipt.seededRows, 2);
  assert.equal(projected.receipt.replayedOperations, 0);

  const target = new SqliteMoteCurrentStore(":memory:");
  try {
    assert.equal(target.append(projected.events).status, "appended");
    assert.equal(
      target.readAll().find((item) => item.currentId === "legacy-a")?.revision,
      2,
    );
    assert.equal(
      target.readAll().find((item) => item.currentId === "legacy-b")?.lifecycle,
      "superseded",
    );
  } finally {
    target.close();
  }
});

test("source database with a broken predecessor chain fails closed", () => {
  const snapshot = {
    rows: [row({
      id: "orphan",
      value: "Orphaned legacy state.",
      validFrom: T0,
      validUntil: null,
      supersedes: "missing",
      createdAt: T0,
      revision: 0,
    })],
    receipts: [],
  };

  assert.throws(
    () => projectDelosCurrentMigration(snapshot, audit),
    /delos_current_missing_predecessor/u,
  );
});
