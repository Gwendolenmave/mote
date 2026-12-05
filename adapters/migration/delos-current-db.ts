import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import {
  foldMoteCurrentStateEvents,
  type MoteCurrentStateEventEnvelope,
  type MoteCurrentStateLifecycle,
  type MoteCurrentStateRecord,
  type MoteCurrentTemporalMetadata,
} from "../../core/domain/current-state.js";
import type { SqliteMoteCurrentStore } from "../current/sqlite/mote-current-store.js";
import {
  normalizeDelosMigrationAudit,
  type DelosMigrationAuditMetadata,
} from "./migration-audit.js";

export interface DelosCurrentRow {
  readonly id: string;
  readonly value: string;
  readonly sourceMessageId: string | null;
  readonly sourceTurnId: string | null;
  readonly validFrom: string;
  readonly validUntil: string | null;
  readonly supersedes: string | null;
  readonly status: "active" | "expired" | "superseded";
  readonly createdAt: string;
  readonly revision: number;
  readonly temporalMetadata: unknown | null;
}

export interface DelosCurrentReceiptRow {
  readonly seq: number;
  readonly operationKey: string;
  readonly requestHash: string;
  readonly receiptJson: unknown;
  readonly committedAt: string;
}

export interface DelosCurrentDatabaseSnapshot {
  readonly rows: readonly DelosCurrentRow[];
  readonly receipts: readonly DelosCurrentReceiptRow[];
}

export interface DelosCurrentMigrationReceipt extends DelosMigrationAuditMetadata {
  readonly sourceRowsSha256: string;
  readonly sourceReceiptsSha256: string;
  readonly sourceRowCount: number;
  readonly sourceReceiptCount: number;
  readonly historyMode: "receipt_replay" | "final_snapshot";
  readonly seededRows: number;
  readonly replayedOperations: number;
  readonly projectedEvents: number;
  readonly lifecycleAdjustments: number;
  readonly temporalMetadataByCurrentId: Readonly<Record<string, unknown | null>>;
}

export interface ProjectedDelosCurrentMigration {
  readonly events: readonly MoteCurrentStateEventEnvelope[];
  readonly receipt: DelosCurrentMigrationReceipt;
}

interface ParsedReceipt {
  readonly seq: number;
  readonly operationKey: string;
  readonly requestHash: string;
  readonly intent:
    | "add"
    | "correct"
    | "transition"
    | "historical"
    | "cancel_pending"
    | "replace_pending";
  readonly before: readonly DelosCurrentRow[];
  readonly after: readonly DelosCurrentRow[];
  readonly newIds: readonly string[];
  readonly schedulePrior: DelosCurrentRow | null;
  readonly committedAt: string;
}

const REQUIRED_COLUMNS = [
  "id",
  "value",
  "source_message_id",
  "source_turn_id",
  "valid_from",
  "valid_until",
  "supersedes",
  "status",
  "created_at",
  "revision",
  "temporal_metadata",
] as const;

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .filter((key) => record[key] !== undefined)
        .map((key) => [key, stableValue(record[key])]),
    );
  }
  return value;
}

function stableJson(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

function sha256(value: unknown): string {
  return createHash("sha256")
    .update(stableJson(value), "utf8")
    .digest("hex");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("delos_current_invalid_" + field);
  }
  return value;
}

function canonicalInstant(value: string, field: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error("delos_current_invalid_" + field);
  }
  return new Date(ms).toISOString();
}

function storedStatus(
  value: unknown,
  id: string,
): DelosCurrentRow["status"] {
  if (value === "active" || value === "expired" || value === "superseded") {
    return value;
  }
  throw new Error("delos_current_status_invalid:" + id);
}

function revision(value: unknown, id: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) {
    throw new Error("delos_current_revision_invalid:" + id);
  }
  return Number(value);
}

function parseTemporalMetadata(raw: string | null): unknown | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error("delos_current_temporal_metadata_invalid");
  }
}

function normalizeRow(input: {
  readonly id: unknown;
  readonly value: unknown;
  readonly sourceMessageId: unknown;
  readonly sourceTurnId: unknown;
  readonly validFrom: unknown;
  readonly validUntil: unknown;
  readonly supersedes: unknown;
  readonly status: unknown;
  readonly createdAt: unknown;
  readonly revision: unknown;
  readonly temporalMetadata: unknown;
}): DelosCurrentRow {
  const id = text(input.id, "record_id");
  const validFrom = canonicalInstant(
    text(input.validFrom, "valid_from"),
    "valid_from",
  );
  const validUntil =
    input.validUntil === null
      ? null
      : canonicalInstant(
          text(input.validUntil, "valid_until"),
          "valid_until",
        );
  if (
    validUntil !== null &&
    Date.parse(validUntil) <= Date.parse(validFrom)
  ) {
    throw new Error("delos_current_interval_invalid:" + id);
  }

  return {
    id,
    value: text(input.value, "value"),
    sourceMessageId:
      input.sourceMessageId === null || input.sourceMessageId === undefined
        ? null
        : String(input.sourceMessageId),
    sourceTurnId:
      input.sourceTurnId === null || input.sourceTurnId === undefined
        ? null
        : String(input.sourceTurnId),
    validFrom,
    validUntil,
    supersedes:
      input.supersedes === null || input.supersedes === undefined
        ? null
        : String(input.supersedes),
    status: storedStatus(input.status, id),
    createdAt: canonicalInstant(
      text(input.createdAt, "created_at"),
      "created_at",
    ),
    revision: revision(input.revision ?? 0, id),
    temporalMetadata:
      input.temporalMetadata === undefined
        ? null
        : structuredClone(input.temporalMetadata),
  };
}

function rowFromReceipt(raw: unknown): DelosCurrentRow {
  if (!isObject(raw)) throw new Error("delos_current_receipt_record_invalid");
  return normalizeRow({
    id: raw["id"],
    value: raw["value"],
    sourceMessageId: raw["sourceMessageId"],
    sourceTurnId: raw["sourceTurnId"],
    validFrom: raw["validFrom"],
    validUntil: raw["validUntil"],
    supersedes: raw["supersedes"],
    status: raw["status"],
    createdAt: raw["createdAt"],
    revision: raw["revision"] ?? 0,
    temporalMetadata: raw["temporalMetadata"] ?? null,
  });
}

function uniqueRows(
  rows: readonly DelosCurrentRow[],
  label: string,
): ReadonlyMap<string, DelosCurrentRow> {
  const map = new Map<string, DelosCurrentRow>();
  for (const row of rows) {
    if (map.has(row.id)) {
      throw new Error("delos_current_" + label + "_duplicate_id:" + row.id);
    }
    map.set(row.id, row);
  }
  return map;
}

function parseReceipt(row: DelosCurrentReceiptRow): ParsedReceipt {
  if (!Number.isSafeInteger(row.seq) || row.seq < 1) {
    throw new Error("delos_current_receipt_seq_invalid");
  }
  if (!isObject(row.receiptJson)) {
    throw new Error("delos_current_receipt_invalid:" + row.operationKey);
  }
  const raw = row.receiptJson;
  if (raw["version"] !== 1 || !isObject(raw["request"])) {
    throw new Error("delos_current_receipt_invalid:" + row.operationKey);
  }
  const request = raw["request"];
  if (
    request["operationKey"] !== row.operationKey ||
    request["requestHash"] !== row.requestHash
  ) {
    throw new Error(
      "delos_current_receipt_identity_mismatch:" + row.operationKey,
    );
  }
  const committedAt = canonicalInstant(
    text(raw["committedAt"], "receipt_committed_at"),
    "receipt_committed_at",
  );
  if (committedAt !== row.committedAt) {
    throw new Error(
      "delos_current_receipt_commit_mismatch:" + row.operationKey,
    );
  }

  const intent = request["intent"];
  if (
    intent !== "add" &&
    intent !== "correct" &&
    intent !== "transition" &&
    intent !== "historical" &&
    intent !== "cancel_pending" &&
    intent !== "replace_pending"
  ) {
    throw new Error(
      "delos_current_receipt_intent_invalid:" + row.operationKey,
    );
  }
  if (!Array.isArray(raw["before"]) || !Array.isArray(raw["after"])) {
    throw new Error(
      "delos_current_receipt_snapshots_invalid:" + row.operationKey,
    );
  }
  if (!Array.isArray(raw["newIds"])) {
    throw new Error(
      "delos_current_receipt_new_ids_invalid:" + row.operationKey,
    );
  }

  const before = raw["before"].map(rowFromReceipt);
  const after = raw["after"].map(rowFromReceipt);
  const beforeMap = uniqueRows(before, "receipt_before");
  const afterMap = uniqueRows(after, "receipt_after");
  const newIds = raw["newIds"].map((value) =>
    text(value, "receipt_new_id")
  );
  if (new Set(newIds).size !== newIds.length) {
    throw new Error(
      "delos_current_receipt_new_ids_duplicate:" + row.operationKey,
    );
  }
  for (const id of newIds) {
    if (beforeMap.has(id) || !afterMap.has(id)) {
      throw new Error(
        "delos_current_receipt_new_id_inconsistent:" +
          row.operationKey +
          ":" +
          id,
      );
    }
  }
  for (const id of afterMap.keys()) {
    if (!beforeMap.has(id) && !newIds.includes(id)) {
      throw new Error(
        "delos_current_receipt_after_unexplained:" +
          row.operationKey +
          ":" +
          id,
      );
    }
  }

  const schedulePrior =
    raw["schedulePrior"] === null || raw["schedulePrior"] === undefined
      ? null
      : rowFromReceipt(raw["schedulePrior"]);

  return {
    seq: row.seq,
    operationKey: row.operationKey,
    requestHash: row.requestHash,
    intent,
    before,
    after,
    newIds,
    schedulePrior,
    committedAt,
  };
}

export function readDelosCurrentDatabase(
  databasePath: string,
): DelosCurrentDatabaseSnapshot {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const integrity = db
      .prepare("PRAGMA integrity_check")
      .get() as { integrity_check: string };
    if (integrity.integrity_check !== "ok") {
      throw new Error(
        "delos_current_source_integrity_failed:" +
          integrity.integrity_check,
      );
    }

    const version = Number(
      (
        db.prepare("PRAGMA user_version").get() as {
          user_version: number;
        }
      ).user_version,
    );
    if (version !== 1) {
      throw new Error("delos_current_schema_unsupported:" + version);
    }

    const table = db
      .prepare(
        "SELECT name FROM sqlite_master " +
          "WHERE type='table' AND name='current_situation'",
      )
      .get() as { name: string } | undefined;
    if (table?.name !== "current_situation") {
      throw new Error("delos_current_table_missing");
    }

    const columns = db
      .prepare("PRAGMA table_info(current_situation)")
      .all() as Array<{ name: string }>;
    const names = new Set(columns.map((column) => String(column.name)));
    if (!REQUIRED_COLUMNS.every((name) => names.has(name))) {
      throw new Error("delos_current_schema_invalid");
    }

    const rawRows = db
      .prepare(
        "SELECT id,value,source_message_id,source_turn_id,valid_from," +
          "valid_until,supersedes,status,created_at,revision,temporal_metadata " +
          "FROM current_situation ORDER BY created_at,id",
      )
      .all() as Array<{
        id: string;
        value: string;
        source_message_id: string | null;
        source_turn_id: string | null;
        valid_from: string;
        valid_until: string | null;
        supersedes: string | null;
        status: string;
        created_at: string;
        revision: number;
        temporal_metadata: string | null;
      }>;

    const rows = rawRows.map((row) =>
      normalizeRow({
        id: row.id,
        value: row.value,
        sourceMessageId: row.source_message_id,
        sourceTurnId: row.source_turn_id,
        validFrom: row.valid_from,
        validUntil: row.valid_until,
        supersedes: row.supersedes,
        status: row.status,
        createdAt: row.created_at,
        revision: row.revision,
        temporalMetadata: parseTemporalMetadata(row.temporal_metadata),
      })
    );

    const receiptTable = db
      .prepare(
        "SELECT name FROM sqlite_master " +
          "WHERE type='table' AND name='current_situation_operations'",
      )
      .get() as { name: string } | undefined;
    if (receiptTable?.name !== "current_situation_operations") {
      throw new Error("delos_current_receipt_table_missing");
    }

    const rawReceipts = db
      .prepare(
        "SELECT rowid AS seq,operation_key,request_hash,receipt_json,committed_at " +
          "FROM current_situation_operations ORDER BY rowid",
      )
      .all() as Array<{
        seq: number;
        operation_key: string;
        request_hash: string;
        receipt_json: string;
        committed_at: string;
      }>;

    const receipts: DelosCurrentReceiptRow[] = rawReceipts.map((row) => {
      let receiptJson: unknown;
      try {
        receiptJson = JSON.parse(row.receipt_json) as unknown;
      } catch {
        throw new Error(
          "delos_current_receipt_json_invalid:" +
            row.operation_key,
        );
      }
      return {
        seq: Number(row.seq),
        operationKey: String(row.operation_key),
        requestHash: String(row.request_hash),
        receiptJson,
        committedAt: canonicalInstant(
          row.committed_at,
          "receipt_committed_at",
        ),
      };
    });

    return { rows, receipts };
  } finally {
    db.close();
  }
}

function importedSource(row: DelosCurrentRow) {
  return {
    kind: "imported_record" as const,
    source: "delos-current-situation",
    recordId: row.id,
    ...(row.sourceMessageId === null
      ? {}
      : { sourceMessageId: row.sourceMessageId }),
    ...(row.sourceTurnId === null
      ? {}
      : { sourceTurnId: row.sourceTurnId }),
  };
}

function temporal(
  row: DelosCurrentRow,
): MoteCurrentTemporalMetadata | null {
  return structuredClone(
    row.temporalMetadata,
  ) as MoteCurrentTemporalMetadata | null;
}

function migrationEventId(
  namespace: string,
  currentId: string,
  operation = "",
  ordinal = 0,
): string {
  return "migration-current:" +
    createHash("sha256")
      .update(
        namespace +
          "\u0000" +
          operation +
          "\u0000" +
          currentId +
          "\u0000" +
          ordinal,
        "utf8",
      )
      .digest("hex")
      .slice(0, 48);
}

function createEvent(
  row: DelosCurrentRow,
  eventId: string,
): MoteCurrentStateEventEnvelope {
  return {
    schemaVersion: 1,
    eventId,
    occurredAt: row.createdAt,
    event: {
      type: "current_state_created",
      currentId: row.id,
      value: row.value,
      validFrom: row.validFrom,
      validUntil: row.validUntil,
      source: importedSource(row),
      ...(row.supersedes === null ? {} : { supersedes: row.supersedes }),
      temporalMetadata: temporal(row),
      revision: row.revision,
    },
  };
}

function desiredLifecycle(
  row: DelosCurrentRow,
): MoteCurrentStateLifecycle {
  return row.status === "active"
    ? "active"
    : row.status === "superseded"
      ? "superseded"
      : "inactive";
}

function recordOf(
  events: readonly MoteCurrentStateEventEnvelope[],
  currentId: string,
): MoteCurrentStateRecord {
  const record = foldMoteCurrentStateEvents(events).records.find(
    (item) => item.currentId === currentId,
  );
  if (record === undefined) {
    throw new Error("delos_current_projection_record_missing:" + currentId);
  }
  return record;
}

function semanticSnapshot(record: MoteCurrentStateRecord): unknown {
  const source =
    record.source.kind === "imported_record"
      ? {
          sourceMessageId: record.source.sourceMessageId ?? null,
          sourceTurnId: record.source.sourceTurnId ?? null,
        }
      : { sourceMessageId: null, sourceTurnId: null };
  return {
    id: record.currentId,
    value: record.value,
    ...source,
    validFrom: record.validFrom,
    validUntil: record.validUntil,
    supersedes: record.supersedes,
    status:
      record.lifecycle === "inactive"
        ? "expired"
        : record.lifecycle,
    createdAt: record.history[0]?.occurredAt ?? null,
    revision: record.revision,
    temporalMetadata: record.temporalMetadata,
  };
}

function expectedSnapshot(row: DelosCurrentRow): unknown {
  return {
    id: row.id,
    value: row.value,
    sourceMessageId: row.sourceMessageId,
    sourceTurnId: row.sourceTurnId,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    supersedes: row.supersedes,
    status: row.status,
    createdAt: row.createdAt,
    revision: row.revision,
    temporalMetadata: row.temporalMetadata,
  };
}

function assertSnapshot(
  events: readonly MoteCurrentStateEventEnvelope[],
  row: DelosCurrentRow,
  phase: string,
): void {
  const actual = semanticSnapshot(recordOf(events, row.id));
  const expected = expectedSnapshot(row);
  if (stableJson(actual) !== stableJson(expected)) {
    throw new Error(
      "delos_current_" +
        phase +
        "_mismatch:" +
        row.id +
        ":expected=" +
        stableJson(expected) +
        ":actual=" +
        stableJson(actual),
    );
  }
}

function reconcileLifecycle(
  events: MoteCurrentStateEventEnvelope[],
  row: DelosCurrentRow,
  operationKey: string,
  occurredAt: string,
  ordinal: number,
): number {
  const current = recordOf(events, row.id);
  const desired = desiredLifecycle(row);
  if (current.lifecycle === desired) return 0;

  if (desired === "active" && current.lifecycle === "superseded") {
    events.push({
      schemaVersion: 1,
      eventId: migrationEventId(
        "reactivate",
        row.id,
        operationKey,
        ordinal,
      ),
      occurredAt,
      event: {
        type: "current_state_reactivated",
        currentId: row.id,
        reason: "legacy_receipt_status",
      },
    });
    return 1;
  }

  if (
    desired === "superseded" &&
    (current.lifecycle === "active" || current.lifecycle === "inactive")
  ) {
    events.push({
      schemaVersion: 1,
      eventId: migrationEventId(
        "supersede",
        row.id,
        operationKey,
        ordinal,
      ),
      occurredAt,
      event: {
        type: "current_state_superseded",
        currentId: row.id,
        reason: "legacy_receipt_status",
      },
    });
    return 1;
  }

  if (desired === "inactive" && current.lifecycle === "active") {
    events.push({
      schemaVersion: 1,
      eventId: migrationEventId(
        "deactivate",
        row.id,
        operationKey,
        ordinal,
      ),
      occurredAt,
      event: {
        type: "current_state_deactivated",
        currentId: row.id,
        reason: "legacy_stored_expired",
      },
    });
    return 1;
  }

  throw new Error(
    "delos_current_lifecycle_reconciliation_failed:" +
      row.id +
      ":" +
      current.lifecycle +
      "->" +
      desired,
  );
}

function topologicalRows(
  rows: readonly DelosCurrentRow[],
  existingIds: ReadonlySet<string> = new Set(),
): readonly DelosCurrentRow[] {
  const remaining = new Map(rows.map((row) => [row.id, row]));
  if (remaining.size !== rows.length) {
    throw new Error("delos_current_duplicate_record_id");
  }

  const emitted = new Set(existingIds);
  const ordered: DelosCurrentRow[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining.values()]
      .filter(
        (row) =>
          row.supersedes === null ||
          emitted.has(row.supersedes),
      )
      .sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) ||
          left.id.localeCompare(right.id),
      );
    if (ready.length === 0) {
      const unresolved = [...remaining.values()][0]!;
      throw new Error(
        "delos_current_missing_predecessor:" +
          unresolved.id +
          ":" +
          String(unresolved.supersedes),
      );
    }
    for (const row of ready) {
      ordered.push(row);
      emitted.add(row.id);
      remaining.delete(row.id);
    }
  }
  return ordered;
}

function seedEvents(
  rows: readonly DelosCurrentRow[],
): {
  readonly events: MoteCurrentStateEventEnvelope[];
  readonly adjustments: number;
} {
  const events: MoteCurrentStateEventEnvelope[] = [];
  let adjustments = 0;
  const ordered = topologicalRows(rows);
  for (const row of ordered) {
    events.push(
      createEvent(
        row,
        migrationEventId("seed", row.id),
      ),
    );
  }
  ordered.forEach((row, index) => {
    adjustments += reconcileLifecycle(
      events,
      row,
      "seed",
      row.createdAt,
      index,
    );
  });
  for (const row of rows) assertSnapshot(events, row, "seed");
  return { events, adjustments };
}

function mutableSnapshot(row: DelosCurrentRow): unknown {
  return {
    value: row.value,
    sourceMessageId: row.sourceMessageId,
    sourceTurnId: row.sourceTurnId,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    temporalMetadata: row.temporalMetadata,
  };
}

function appendRevision(
  events: MoteCurrentStateEventEnvelope[],
  from: DelosCurrentRow,
  to: DelosCurrentRow,
  receipt: ParsedReceipt,
  ordinal: number,
): void {
  if (to.id !== from.id || to.supersedes !== from.supersedes) {
    throw new Error(
      "delos_current_revision_identity_changed:" +
        receipt.operationKey +
        ":" +
        from.id,
    );
  }

  const mutableChanged =
    stableJson(mutableSnapshot(from)) !== stableJson(mutableSnapshot(to));
  const revisionChanged = to.revision !== from.revision;
  if (!mutableChanged && !revisionChanged) return;
  if (to.revision !== from.revision + 1) {
    throw new Error(
      "delos_current_revision_jump:" +
        receipt.operationKey +
        ":" +
        from.id +
        ":" +
        from.revision +
        "->" +
        to.revision,
    );
  }

  events.push({
    schemaVersion: 1,
    eventId: migrationEventId(
      "revise",
      to.id,
      receipt.operationKey,
      ordinal,
    ),
    occurredAt: receipt.committedAt,
    event: {
      type: "current_state_revised",
      currentId: to.id,
      revisionId: migrationEventId(
        "revision-id",
        to.id,
        receipt.operationKey,
        ordinal,
      ),
      value: to.value,
      validFrom: to.validFrom,
      validUntil: to.validUntil,
      source: importedSource(to),
      temporalMetadata: temporal(to),
      revision: to.revision,
      reason: "legacy_operation:" + receipt.intent,
    },
  });
}

function replayReceipts(
  finalRows: readonly DelosCurrentRow[],
  receiptRows: readonly DelosCurrentReceiptRow[],
): {
  readonly events: MoteCurrentStateEventEnvelope[];
  readonly seededRows: number;
  readonly operations: number;
  readonly adjustments: number;
} {
  const receipts = [...receiptRows]
    .sort((left, right) => left.seq - right.seq)
    .map(parseReceipt);
  const seenSeq = new Set<number>();
  for (const receipt of receipts) {
    if (seenSeq.has(receipt.seq)) {
      throw new Error("delos_current_receipt_seq_duplicate");
    }
    seenSeq.add(receipt.seq);
  }

  const produced = new Set<string>();
  const seeds = new Map<string, DelosCurrentRow>();
  for (const receipt of receipts) {
    for (const before of receipt.before) {
      if (!produced.has(before.id) && !seeds.has(before.id)) {
        seeds.set(before.id, before);
      }
    }
    for (const id of receipt.newIds) produced.add(id);
  }
  for (const row of finalRows) {
    if (!produced.has(row.id) && !seeds.has(row.id)) {
      seeds.set(row.id, row);
    }
  }

  const seeded = seedEvents([...seeds.values()]);
  const events = [...seeded.events];
  let adjustments = seeded.adjustments;

  for (const receipt of receipts) {
    for (const before of receipt.before) {
      assertSnapshot(events, before, "receipt_before");
    }

    const beforeMap = uniqueRows(receipt.before, "receipt_before_runtime");
    const afterMap = uniqueRows(receipt.after, "receipt_after_runtime");

    for (const [id, after] of afterMap) {
      const before = beforeMap.get(id);
      if (before === undefined) continue;

      let prior = before;
      const middle =
        receipt.schedulePrior !== null &&
        receipt.schedulePrior.id === id &&
        receipt.schedulePrior.revision > before.revision &&
        receipt.schedulePrior.revision < after.revision
          ? receipt.schedulePrior
          : null;
      if (middle !== null) {
        appendRevision(events, prior, middle, receipt, middle.revision);
        prior = middle;
      }
      appendRevision(events, prior, after, receipt, after.revision);
    }

    const existingIds = new Set(
      foldMoteCurrentStateEvents(events).records.map(
        (record) => record.currentId,
      ),
    );
    const newRows = receipt.newIds.map((id) => {
      const row = afterMap.get(id);
      if (row === undefined) {
        throw new Error(
          "delos_current_new_record_missing:" +
            receipt.operationKey +
            ":" +
            id,
        );
      }
      return row;
    });
    for (const row of topologicalRows(newRows, existingIds)) {
      events.push(
        createEvent(
          row,
          migrationEventId(
            "create",
            row.id,
            receipt.operationKey,
          ),
        ),
      );
    }

    receipt.after.forEach((row, index) => {
      adjustments += reconcileLifecycle(
        events,
        row,
        receipt.operationKey,
        receipt.committedAt,
        1000 + index,
      );
    });

    for (const after of receipt.after) {
      assertSnapshot(events, after, "receipt_after");
    }
  }

  const finalById = uniqueRows(finalRows, "final");
  const state = foldMoteCurrentStateEvents(events);
  if (state.records.length !== finalById.size) {
    throw new Error("delos_current_final_record_count_mismatch");
  }
  for (const row of finalRows) assertSnapshot(events, row, "final");

  return {
    events,
    seededRows: seeds.size,
    operations: receipts.length,
    adjustments,
  };
}

export function projectDelosCurrentMigration(
  snapshot: DelosCurrentDatabaseSnapshot,
  auditInput: DelosMigrationAuditMetadata,
): ProjectedDelosCurrentMigration {
  const audit = normalizeDelosMigrationAudit(auditInput);
  const temporalMetadataByCurrentId: Record<string, unknown | null> = {};
  for (const row of snapshot.rows) {
    temporalMetadataByCurrentId[row.id] = structuredClone(
      row.temporalMetadata,
    );
  }

  const projected =
    snapshot.receipts.length > 0
      ? replayReceipts(snapshot.rows, snapshot.receipts)
      : (() => {
          const seeded = seedEvents(snapshot.rows);
          return {
            events: seeded.events,
            seededRows: snapshot.rows.length,
            operations: 0,
            adjustments: seeded.adjustments,
          };
        })();

  foldMoteCurrentStateEvents(projected.events);

  return {
    events: projected.events,
    receipt: {
      ...audit,
      sourceRowsSha256: sha256(snapshot.rows),
      sourceReceiptsSha256: sha256(snapshot.receipts),
      sourceRowCount: snapshot.rows.length,
      sourceReceiptCount: snapshot.receipts.length,
      historyMode:
        snapshot.receipts.length > 0
          ? "receipt_replay"
          : "final_snapshot",
      seededRows: projected.seededRows,
      replayedOperations: projected.operations,
      projectedEvents: projected.events.length,
      lifecycleAdjustments: projected.adjustments,
      temporalMetadataByCurrentId,
    },
  };
}

export function importDelosCurrentMigration(input: {
  readonly store: Pick<SqliteMoteCurrentStore, "append">;
  readonly snapshot: DelosCurrentDatabaseSnapshot;
  readonly audit: DelosMigrationAuditMetadata;
}) {
  const projected = projectDelosCurrentMigration(
    input.snapshot,
    input.audit,
  );
  const outcome = input.store.append(projected.events);
  return {
    outcome,
    receipt: projected.receipt,
  };
}
