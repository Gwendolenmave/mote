import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isMainThread } from "node:worker_threads";

import {
  foldMoteCurrentStateEvents,
  listActiveMoteCurrentState,
  validateMoteCurrentStateStream,
  type MoteCurrentStateEventEnvelope,
  type MoteCurrentStateRecord,
} from "../../../core/domain/current-state.js";
import type {
  MoteCurrentContextReader,
  MoteCurrentEntry,
} from "../../../core/services/mote-context-snapshot.js";

export const MOTE_CURRENT_SQLITE_SCHEMA_VERSION = 1 as const;

const MIGRATION_V1 = [
  "CREATE TABLE IF NOT EXISTS mote_current_events (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  event_id TEXT NOT NULL UNIQUE,",
  "  occurred_at TEXT NOT NULL,",
  "  type TEXT NOT NULL,",
  "  current_id TEXT NOT NULL,",
  "  payload TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_current_events_current",
  "  ON mote_current_events(current_id, seq);",
].join("\n");

const checksum = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");


function stableCurrentValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableCurrentValue);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, stableCurrentValue(record[key])]),
    );
  }
  return value;
}

function canonicalCurrentJson(value: unknown): string {
  return JSON.stringify(stableCurrentValue(value));
}

export type MoteCurrentAppendOutcome =
  | { readonly status: "appended"; readonly events: number }
  | { readonly status: "already_appended"; readonly events: number }
  | {
      readonly status: "rejected";
      readonly issues: readonly { readonly path: string; readonly message: string }[];
    };

export interface MoteCurrentBackupReport {
  readonly path: string;
  readonly integrity: "ok";
  readonly schemaVersion: number;
}

function sourceHandles(
  record: MoteCurrentStateRecord,
): { readonly sourceMessageId: string | null; readonly sourceTurnId: string | null } {
  switch (record.source.kind) {
    case "conversation_message":
      return {
        sourceMessageId: record.source.messageId,
        sourceTurnId: record.source.turnId ?? null,
      };
    case "manual_entry":
      return {
        sourceMessageId: null,
        sourceTurnId: null,
      };
    case "imported_record":
      return {
        sourceMessageId: record.source.sourceMessageId ?? null,
        sourceTurnId: record.source.sourceTurnId ?? null,
      };
  }
}

function toContextEntry(record: MoteCurrentStateRecord): MoteCurrentEntry {
  const source = sourceHandles(record);
  return {
    id: record.currentId,
    value: record.value,
    validFrom: record.validFrom,
    validUntil: record.validUntil,
    sourceMessageId: source.sourceMessageId,
    sourceTurnId: source.sourceTurnId,
    supersedes: record.supersedes,
    revision: record.revision,
    temporalMetadata:
      record.temporalMetadata === null
        ? null
        : structuredClone(record.temporalMetadata),
  };
}

export class SqliteMoteCurrentStore implements MoteCurrentContextReader {
  private readonly db: DatabaseSync;
  readonly readOnly: boolean;

  constructor(
    path: string,
    private readonly options: {
      readonly readOnly?: boolean;
      readonly fault?: (point: "after_commit") => void;
    } = {},
  ) {
    this.readOnly = this.options.readOnly === true;
    if (!this.readOnly && path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true });
    }
    this.db = new DatabaseSync(path, { readOnly: this.readOnly });

    if (this.readOnly) {
      this.validateExistingSchema();
      return;
    }

    if (path !== ":memory:") {
      this.ensureWalMode();
      const integrity = this.db
        .prepare("PRAGMA integrity_check")
        .get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") {
        this.db.close();
        throw new Error(
          "mote current database failed integrity check: " +
            integrity.integrity_check,
        );
      }
    }

    this.migrate();
  }

  private pauseForContention(ms: number): void {
    const until = Date.now() + ms;
    if (!isMainThread) {
      while (Date.now() < until) {
        Atomics.wait(
          new Int32Array(new SharedArrayBuffer(4)),
          0,
          0,
          ms,
        );
      }
      return;
    }
    while (Date.now() < until) {
      // Rare bounded same-vault contention only.
    }
  }

  private ensureWalMode(): void {
    const attempts = 50;
    const backoffMs = 20;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const current = this.db
          .prepare("PRAGMA journal_mode")
          .get() as { journal_mode: string };
        if (current.journal_mode.toLowerCase() === "wal") return;

        const changed = this.db
          .prepare("PRAGMA journal_mode=WAL")
          .get() as { journal_mode: string };
        if (changed.journal_mode.toLowerCase() === "wal") return;
        lastError = new Error(
          "journal mode did not become WAL: " + changed.journal_mode,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes("database is locked")) throw error;
        lastError = error;
      }
      this.pauseForContention(backoffMs);
    }

    throw new Error(
      "mote current WAL readiness exhausted: " +
        (lastError instanceof Error ? lastError.message : String(lastError)),
    );
  }

  private acquireWriteLock(): void {
    const attempts = 50;
    const backoffMs = 20;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        this.db.exec("BEGIN IMMEDIATE");
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes("database is locked")) throw error;
        lastError = error;
        this.pauseForContention(backoffMs);
      }
    }

    throw new Error(
      "mote current write lock exhausted: " +
        (lastError instanceof Error ? lastError.message : String(lastError)),
    );
  }

  private migrate(): void {
    const migrationExists = (): boolean =>
      this.db
        .prepare(
          "SELECT name FROM sqlite_master " +
            "WHERE type='table' AND name='mote_current_migration_ledger'",
        )
        .get() !== undefined;

    const currentVersion = (): number => {
      if (!migrationExists()) return 0;
      return Number(
        (
          this.db
            .prepare(
              "SELECT COALESCE(MAX(version), 0) AS version " +
                "FROM mote_current_migration_ledger",
            )
            .get() as { version: number }
        ).version,
      );
    };

    const observed = currentVersion();
    if (observed > MOTE_CURRENT_SQLITE_SCHEMA_VERSION) {
      throw new Error("mote_current_schema_too_new");
    }
    if (observed === MOTE_CURRENT_SQLITE_SCHEMA_VERSION) {
      this.validateExistingSchema();
      return;
    }

    this.acquireWriteLock();
    try {
      let locked = currentVersion();
      if (locked > MOTE_CURRENT_SQLITE_SCHEMA_VERSION) {
        throw new Error("mote_current_schema_too_new");
      }

      if (locked === 0) {
        this.db.exec(
          "CREATE TABLE IF NOT EXISTS mote_current_migration_ledger (" +
            "version INTEGER PRIMARY KEY, description TEXT NOT NULL, " +
            "applied_at TEXT NOT NULL, checksum TEXT NOT NULL)",
        );
        locked = currentVersion();
      }

      if (locked === 0) {
        this.db.exec(MIGRATION_V1);
        this.db.prepare(
          "INSERT INTO mote_current_migration_ledger " +
            "(version, description, applied_at, checksum) VALUES (?, ?, ?, ?)",
        ).run(
          1,
          "initial append-only Mote current-state event ledger",
          new Date().toISOString(),
          checksum(MIGRATION_V1),
        );
      } else if (locked !== MOTE_CURRENT_SQLITE_SCHEMA_VERSION) {
        throw new Error("mote_current_schema_unsupported");
      }

      this.db.exec("COMMIT");
      this.validateExistingSchema();
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private validateExistingSchema(): void {
    const migrationTable = this.db
      .prepare(
        "SELECT name FROM sqlite_master " +
          "WHERE type='table' AND name='mote_current_migration_ledger'",
      )
      .get() as { name: string } | undefined;
    if (migrationTable === undefined) {
      throw new Error("mote_current_schema_invalid");
    }

    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS version " +
          "FROM mote_current_migration_ledger",
      )
      .get() as { version: number };
    if (row.version !== MOTE_CURRENT_SQLITE_SCHEMA_VERSION) {
      throw new Error("mote_current_schema_invalid");
    }

    const columns = this.db
      .prepare("PRAGMA table_info(mote_current_events)")
      .all() as Array<{ name: string }>;
    if (
      columns.map((column) => column.name).join(",") !==
      "seq,event_id,occurred_at,type,current_id,payload"
    ) {
      throw new Error("mote_current_schema_invalid");
    }
  }

  get schemaVersion(): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS version " +
          "FROM mote_current_migration_ledger",
      )
      .get() as { version: number };
    return row.version;
  }

  private events(): MoteCurrentStateEventEnvelope[] {
    const rows = this.db
      .prepare("SELECT payload FROM mote_current_events ORDER BY seq")
      .all() as Array<{ payload: string }>;
    return rows.map(
      (row) => JSON.parse(row.payload) as MoteCurrentStateEventEnvelope,
    );
  }

  private classifyReplayInOpenTransaction(
    events: readonly MoteCurrentStateEventEnvelope[],
  ): MoteCurrentAppendOutcome | null {
    const existingRows = this.db
      .prepare("SELECT event_id, payload FROM mote_current_events")
      .all() as Array<{ event_id: string; payload: string }>;
    const existing = new Map(
      existingRows.map((row) => [row.event_id, row.payload]),
    );
    let matching = 0;
    const issues: Array<{
      readonly path: string;
      readonly message: string;
    }> = [];

    for (const envelope of events) {
      const prior = existing.get(envelope.eventId);
      if (prior === undefined) continue;
      matching += 1;
      if (
        canonicalCurrentJson(JSON.parse(prior)) !==
        canonicalCurrentJson(envelope)
      ) {
        issues.push({
          path: "eventId",
          message:
            "current_state_event_id_payload_conflict:" +
            envelope.eventId,
        });
      }
    }

    if (issues.length > 0) {
      return { status: "rejected", issues };
    }
    if (matching === events.length) {
      return { status: "already_appended", events: events.length };
    }
    if (matching > 0) {
      return {
        status: "rejected",
        issues: [{
          path: "eventId",
          message: "current_state_partial_idempotency_set",
        }],
      };
    }
    return null;
  }

  private appendFreshInOpenTransaction(
    events: readonly MoteCurrentStateEventEnvelope[],
  ): MoteCurrentAppendOutcome {
    const validation = validateMoteCurrentStateStream([
      ...this.events(),
      ...events,
    ]);
    if (!validation.ok) {
      return {
        status: "rejected",
        issues: validation.issues,
      };
    }

    const insert = this.db.prepare(
      "INSERT INTO mote_current_events " +
        "(event_id, occurred_at, type, current_id, payload) " +
        "VALUES (?, ?, ?, ?, ?)",
    );
    for (const envelope of events) {
      insert.run(
        envelope.eventId,
        envelope.occurredAt,
        envelope.event.type,
        envelope.event.currentId,
        JSON.stringify(envelope),
      );
    }
    return { status: "appended", events: events.length };
  }

  private finishOpenTransaction(
    outcome: MoteCurrentAppendOutcome,
  ): MoteCurrentAppendOutcome {
    if (outcome.status === "rejected") {
      this.db.exec("ROLLBACK");
      return outcome;
    }
    this.db.exec("COMMIT");
    if (outcome.status === "appended") {
      this.options.fault?.("after_commit");
    }
    return outcome;
  }

  append(
    events: readonly MoteCurrentStateEventEnvelope[],
  ): MoteCurrentAppendOutcome {
    if (this.readOnly) throw new Error("mote_current_store_read_only");
    if (events.length === 0) return { status: "appended", events: 0 };

    this.acquireWriteLock();
    try {
      const replay = this.classifyReplayInOpenTransaction(events);
      if (replay !== null) {
        return this.finishOpenTransaction(replay);
      }
      return this.finishOpenTransaction(
        this.appendFreshInOpenTransaction(events),
      );
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Delos-parity operation boundary for scheduling a successor.
   *
   * The low-level event ledger intentionally permits multiple histories.
   * This operation is stricter: under one SQLite write lock it checks the
   * predecessor revision, closes that predecessor's validity interval, and
   * appends exactly one successor. Competing clients that observed the same
   * predecessor revision therefore cannot both win.
   *
   * Exact replay is checked before the precondition so a caller that lost the
   * acknowledgement can retry the same operation successfully after restart.
   */
  scheduleTransitionGuarded(input: {
    readonly predecessorId: string;
    readonly expectedRevision: number;
    readonly predecessorRevision: MoteCurrentStateEventEnvelope;
    readonly successor: MoteCurrentStateEventEnvelope;
  }): MoteCurrentAppendOutcome {
    if (this.readOnly) throw new Error("mote_current_store_read_only");
    if (
      !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0
    ) {
      throw new Error("mote_current_expected_revision_invalid");
    }

    const revision = input.predecessorRevision.event;
    const successor = input.successor.event;
    if (
      revision.type !== "current_state_revised" ||
      revision.currentId !== input.predecessorId ||
      revision.revision !== input.expectedRevision + 1
    ) {
      throw new Error("mote_current_transition_revision_invalid");
    }
    if (
      successor.type !== "current_state_created" ||
      successor.supersedes !== input.predecessorId ||
      revision.validUntil !== successor.validFrom
    ) {
      throw new Error("mote_current_transition_successor_invalid");
    }

    const events = [
      input.predecessorRevision,
      input.successor,
    ] as const;

    this.acquireWriteLock();
    try {
      const replay = this.classifyReplayInOpenTransaction(events);
      if (replay !== null) {
        return this.finishOpenTransaction(replay);
      }

      const state = foldMoteCurrentStateEvents(this.events());
      const predecessor = state.records.find(
        (record) => record.currentId === input.predecessorId,
      );
      if (
        predecessor === undefined ||
        predecessor.lifecycle !== "active" ||
        predecessor.revision !== input.expectedRevision
      ) {
        return this.finishOpenTransaction({
          status: "rejected",
          issues: [{
            path: "precondition",
            message: "current_state_precondition_conflict",
          }],
        });
      }

      if (
        predecessor.value !== revision.value.trim() ||
        predecessor.validFrom !== revision.validFrom ||
        canonicalCurrentJson(predecessor.source) !==
          canonicalCurrentJson(revision.source)
      ) {
        return this.finishOpenTransaction({
          status: "rejected",
          issues: [{
            path: "precondition",
            message: "current_state_transition_mutates_predecessor_identity",
          }],
        });
      }

      const competingSuccessor = state.records.find(
        (record) =>
          record.supersedes === input.predecessorId &&
          record.lifecycle === "active",
      );
      if (competingSuccessor !== undefined) {
        return this.finishOpenTransaction({
          status: "rejected",
          issues: [{
            path: "precondition",
            message: "current_state_pending_successor_conflict",
          }],
        });
      }

      return this.finishOpenTransaction(
        this.appendFreshInOpenTransaction(events),
      );
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  read(nowIso: string): readonly MoteCurrentEntry[] {
    const state = foldMoteCurrentStateEvents(this.events());
    return listActiveMoteCurrentState(state, nowIso).map(toContextEntry);
  }

  readAll(): readonly MoteCurrentStateRecord[] {
    return foldMoteCurrentStateEvents(this.events()).records;
  }

  authorityDigest(): string {
    const rows = this.db
      .prepare(
        "SELECT seq,event_id,occurred_at,type,current_id,payload " +
          "FROM mote_current_events ORDER BY seq",
      )
      .all() as Array<{
        seq: number;
        event_id: string;
        occurred_at: string;
        type: string;
        current_id: string;
        payload: string;
      }>;
    return createHash("sha256")
      .update(JSON.stringify(rows), "utf8")
      .digest("hex");
  }

  backupTo(destinationPath: string): MoteCurrentBackupReport {
    if (this.readOnly) throw new Error("mote_current_store_read_only");
    if (existsSync(destinationPath)) {
      throw new Error(
        "refusing to overwrite existing Mote current backup: " +
          destinationPath,
      );
    }

    this.db.prepare("VACUUM INTO ?").run(destinationPath);
    const copy = new DatabaseSync(destinationPath, { readOnly: true });
    try {
      const integrity = copy
        .prepare("PRAGMA integrity_check")
        .get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") {
        throw new Error("Mote current backup failed integrity check");
      }
      const row = copy
        .prepare(
          "SELECT COALESCE(MAX(version), 0) AS version " +
            "FROM mote_current_migration_ledger",
        )
        .get() as { version: number };
      if (row.version !== this.schemaVersion) {
        throw new Error("Mote current backup schema mismatch");
      }
      return {
        path: destinationPath,
        integrity: "ok",
        schemaVersion: row.version,
      };
    } finally {
      copy.close();
    }
  }

  close(): void {
    this.db.close();
  }
}
