import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isMainThread } from "node:worker_threads";

import {
  foldMoteInterestEvents,
  validateMoteInterestStream,
  type FoldedMoteInterestState,
  type MoteInterestEventEnvelope,
} from "../../../core/domain/interest-ledger.js";
import {
  evaluateInterestDiscoveryEligibility,
  nextInterestDiscoveryWakeAt,
} from "../../../core/services/interest-discovery-policy.js";
import type { MoteInterestEntry, MoteReadingNote } from "../../../core/domain/interest.js";

export const MOTE_INTEREST_SQLITE_SCHEMA_VERSION = 4 as const;

const MIGRATION_V1 = [
  "CREATE TABLE IF NOT EXISTS mote_interest_events (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  event_id TEXT NOT NULL UNIQUE,",
  "  occurred_at TEXT NOT NULL,",
  "  type TEXT NOT NULL,",
  "  interest_id TEXT NOT NULL,",
  "  payload TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_interest_events_interest",
  "  ON mote_interest_events(interest_id, seq);",
].join("\n");

const MIGRATION_V2 = `CREATE TABLE IF NOT EXISTS mote_discovery_runs (
  run_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, interest_id TEXT NOT NULL,
  started_at TEXT NOT NULL, phase TEXT NOT NULL, payload TEXT NOT NULL
)`;

const MIGRATION_V3 = `CREATE TABLE IF NOT EXISTS mote_scheduler_state (
  scheduler_id TEXT PRIMARY KEY,
  next_wake_at TEXT NOT NULL,
  wake_seq INTEGER NOT NULL,
  current_wake_id TEXT,
  current_interest_id TEXT,
  current_started_at TEXT,
  lease_owner TEXT,
  lease_until TEXT,
  last_completed_at TEXT,
  last_outcome TEXT,
  last_error_code TEXT,
  updated_at TEXT NOT NULL
)`;

const MIGRATION_V4 = `CREATE TABLE IF NOT EXISTS mote_interest_genesis_state (
  agent_id TEXT PRIMARY KEY,
  last_attempt_at TEXT NOT NULL,
  last_outcome TEXT NOT NULL,
  created_interest_id TEXT,
  updated_at TEXT NOT NULL
)`;

const checksum = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");

export type MoteInterestAppendOutcome =
  | { readonly status: "appended"; readonly events: number }
  | { readonly status: "already_appended"; readonly events: number }
  | {
      readonly status: "rejected";
      readonly issues: readonly { readonly path: string; readonly message: string }[];
    };

export interface MoteInterestBackupReport {
  readonly path: string;
  readonly integrity: "ok";
  readonly schemaVersion: number;
}

export type MoteDiscoveryPhase =
  | "reserved"
  | "candidates"
  | "reading"
  | "delivered"
  | "NO_ACTION"
  | "DEFER";

const DISCOVERY_TRANSITIONS: Readonly<Record<MoteDiscoveryPhase, readonly MoteDiscoveryPhase[]>> =
  Object.freeze({
    reserved: ["candidates", "NO_ACTION", "DEFER"],
    candidates: ["reading", "NO_ACTION"],
    reading: ["delivered"],
    delivered: [],
    NO_ACTION: [],
    DEFER: [],
  });

function isMoteDiscoveryPhase(value: string): value is MoteDiscoveryPhase {
  return Object.prototype.hasOwnProperty.call(DISCOVERY_TRANSITIONS, value);
}

export interface MoteSchedulerState {
  readonly schedulerId: string;
  readonly nextWakeAt: string;
  readonly wakeSeq: number;
  readonly currentWakeId: string | null;
  readonly currentInterestId: string | null;
  readonly currentStartedAt: string | null;
  readonly leaseOwner: string | null;
  readonly leaseUntil: string | null;
  readonly lastCompletedAt: string | null;
  readonly lastOutcome: string | null;
  readonly lastErrorCode: string | null;
  readonly updatedAt: string;
}

export type MoteSchedulerClaim =
  | {
      readonly status: "claimed";
      readonly schedulerId: string;
      readonly wakeId: string;
      readonly interestId: string;
      readonly startedAt: string;
      readonly leaseUntil: string;
      readonly recovery: boolean;
    }
  | {
      readonly status: "idle";
      readonly schedulerId: string;
      readonly reason:
        | "no_active_interests"
        | "not_due"
        | "leased"
        | "budget";
      readonly nextWakeAt: string;
    };

export interface MoteInterestDoctorIssue {
  readonly code: string;
  readonly runId?: string;
  readonly detail?: string;
}

export interface MoteInterestDoctorRun {
  readonly runId: string;
  readonly agentId: string;
  readonly interestId: string;
  readonly phase: MoteDiscoveryPhase;
  readonly startedAt: string;
  readonly interestStatus: MoteInterestEntry["status"] | "missing";
}

export interface MoteInterestDoctorReport {
  readonly healthy: boolean;
  readonly sqliteIntegrity: "ok" | "failed";
  readonly schemaVersion: number;
  readonly eventStream: "ok" | "invalid";
  readonly interestCount: number;
  readonly noteCount: number;
  readonly runCounts: Readonly<Record<MoteDiscoveryPhase, number>>;
  readonly resumableRuns: readonly MoteInterestDoctorRun[];
  readonly issues: readonly MoteInterestDoctorIssue[];
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function stableInterestValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableInterestValue);
  if (value !== null && typeof value === "object") {
    const item = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(item)
        .sort()
        .map((key) => [key, stableInterestValue(item[key])]),
    );
  }
  return value;
}

function canonicalInterestJson(value: unknown): string {
  return JSON.stringify(stableInterestValue(value));
}

export class SqliteMoteInterestStore {
  private readonly db: DatabaseSync;
  readonly readOnly: boolean;

  constructor(
    path: string,
    options: { readonly readOnly?: boolean } = {},
  ) {
    this.readOnly = options.readOnly === true;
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
          "mote interest database failed integrity check: " +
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
      "mote interest WAL readiness exhausted: " +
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
      "mote interest write lock exhausted: " +
        (lastError instanceof Error ? lastError.message : String(lastError)),
    );
  }

  private migrate(): void {
    const migrationExists = (): boolean =>
      this.db
        .prepare(
          "SELECT name FROM sqlite_master " +
            "WHERE type='table' AND name='mote_interest_migration_ledger'",
        )
        .get() !== undefined;

    const currentVersion = (): number => {
      if (!migrationExists()) return 0;
      return Number(
        (
          this.db
            .prepare(
              "SELECT COALESCE(MAX(version), 0) AS version " +
                "FROM mote_interest_migration_ledger",
            )
            .get() as { version: number }
        ).version,
      );
    };

    const observed = currentVersion();
    if (observed > MOTE_INTEREST_SQLITE_SCHEMA_VERSION) {
      throw new Error("mote_interest_schema_too_new");
    }
    if (observed === MOTE_INTEREST_SQLITE_SCHEMA_VERSION) {
      this.validateExistingSchema();
      return;
    }

    this.acquireWriteLock();
    try {
      let locked = currentVersion();
      if (locked > MOTE_INTEREST_SQLITE_SCHEMA_VERSION) {
        throw new Error("mote_interest_schema_too_new");
      }

      if (locked === 0) {
        this.db.exec(
          "CREATE TABLE IF NOT EXISTS mote_interest_migration_ledger (" +
            "version INTEGER PRIMARY KEY, description TEXT NOT NULL, " +
            "applied_at TEXT NOT NULL, checksum TEXT NOT NULL)",
        );
        locked = currentVersion();
      }

      if (locked === 0) {
        this.db.exec(MIGRATION_V1);
        this.db.prepare(
          "INSERT INTO mote_interest_migration_ledger " +
            "(version, description, applied_at, checksum) VALUES (?, ?, ?, ?)",
        ).run(
          1,
          "initial append-only Mote interest event ledger",
          new Date().toISOString(),
          checksum(MIGRATION_V1),
        );
        locked = 1;
      }

      if (locked === 1) {
        this.db.exec(MIGRATION_V2);
        this.db.prepare(
          "INSERT INTO mote_interest_migration_ledger VALUES (?, ?, ?, ?)",
        ).run(
          2,
          "durable exploration receipts",
          new Date().toISOString(),
          checksum(MIGRATION_V2),
        );
        locked = 2;
      }

      if (locked === 2) {
        this.db.exec(MIGRATION_V3);
        this.db.prepare(
          "INSERT INTO mote_interest_migration_ledger VALUES (?, ?, ?, ?)",
        ).run(
          3,
          "durable wall-clock scheduler cursor and lease",
          new Date().toISOString(),
          checksum(MIGRATION_V3),
        );
        locked = 3;
      }

      if (locked === 3) {
        this.db.exec(MIGRATION_V4);
        this.db.prepare(
          "INSERT INTO mote_interest_migration_ledger VALUES (?, ?, ?, ?)",
        ).run(
          4,
          "bounded contextual agent-interest genesis receipt",
          new Date().toISOString(),
          checksum(MIGRATION_V4),
        );
        locked = 4;
      }

      if (locked !== MOTE_INTEREST_SQLITE_SCHEMA_VERSION) {
        throw new Error("mote_interest_schema_unsupported");
      }

      this.db.exec("COMMIT");
      this.validateExistingSchema();
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private validateExistingSchema(): void {
    const migration = this.db
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS version " +
          "FROM mote_interest_migration_ledger",
      )
      .get() as { version: number };
    if (
      migration.version !== MOTE_INTEREST_SQLITE_SCHEMA_VERSION &&
      !(this.readOnly && (migration.version === 1 || migration.version === 2 || migration.version === 3))
    ) {
      throw new Error("mote_interest_schema_invalid");
    }
    const columns = this.db
      .prepare("PRAGMA table_info(mote_interest_events)")
      .all() as Array<{ name: string }>;
    const names = columns.map((column) => column.name).join(",");
    if (
      names !== "seq,event_id,occurred_at,type,interest_id,payload"
    ) {
      throw new Error("mote_interest_schema_invalid");
    }
  }

  get schemaVersion(): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS version " +
          "FROM mote_interest_migration_ledger",
      )
      .get() as { version: number };
    return row.version;
  }

  private events(): MoteInterestEventEnvelope[] {
    const rows = this.db
      .prepare("SELECT payload FROM mote_interest_events ORDER BY seq")
      .all() as Array<{ payload: string }>;
    return rows.map(
      (row) => JSON.parse(row.payload) as MoteInterestEventEnvelope,
    );
  }

  read(): FoldedMoteInterestState {
    return foldMoteInterestEvents(this.events());
  }

  readInterests(): readonly MoteInterestEntry[] {
    return this.read().interests;
  }

  readNotes(): readonly MoteReadingNote[] {
    return this.read().notes;
  }

  readGenesisState(agentId: string): {
    readonly agentId: string;
    readonly lastAttemptAt: string;
    readonly lastOutcome: string;
    readonly createdInterestId: string | null;
    readonly updatedAt: string;
  } | null {
    if (this.schemaVersion < 4) return null;
    const row = this.db.prepare(
      "SELECT agent_id,last_attempt_at,last_outcome,created_interest_id,updated_at FROM mote_interest_genesis_state WHERE agent_id=?",
    ).get(agentId) as {
      agent_id: string;
      last_attempt_at: string;
      last_outcome: string;
      created_interest_id: string | null;
      updated_at: string;
    } | undefined;
    return row === undefined ? null : {
      agentId: row.agent_id,
      lastAttemptAt: row.last_attempt_at,
      lastOutcome: row.last_outcome,
      createdInterestId: row.created_interest_id,
      updatedAt: row.updated_at,
    };
  }

  reserveGenesisAttempt(agentId: string, nowIso: string, cooldownMs = 6 * 60 * 60_000): boolean {
    if (this.readOnly) throw new Error("mote_interest_store_read_only");
    const nowMs = Date.parse(nowIso);
    if (!Number.isFinite(nowMs) || !Number.isSafeInteger(cooldownMs) || cooldownMs < 0) throw new Error("mote_genesis_time_invalid");
    this.acquireWriteLock();
    try {
      const prior = this.readGenesisState(agentId);
      if (prior !== null && nowMs - Date.parse(prior.lastAttemptAt) < cooldownMs) {
        this.db.exec("COMMIT");
        return false;
      }
      this.db.prepare(
        "INSERT INTO mote_interest_genesis_state(agent_id,last_attempt_at,last_outcome,created_interest_id,updated_at) VALUES(?,?,?,?,?) " +
          "ON CONFLICT(agent_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at,last_outcome=excluded.last_outcome,created_interest_id=NULL,updated_at=excluded.updated_at",
      ).run(agentId, nowIso, "reserved", null, nowIso);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  settleGenesisAttempt(agentId: string, nowIso: string, outcome: string, createdInterestId?: string): void {
    if (this.readOnly) throw new Error("mote_interest_store_read_only");
    if (!Number.isFinite(Date.parse(nowIso)) || outcome.trim().length === 0 || outcome.length > 128) throw new Error("mote_genesis_outcome_invalid");
    this.db.prepare(
      "UPDATE mote_interest_genesis_state SET last_outcome=?,created_interest_id=?,updated_at=? WHERE agent_id=?",
    ).run(outcome.trim(), createdInterestId ?? null, nowIso, agentId);
  }

  append(
    events: readonly MoteInterestEventEnvelope[],
  ): MoteInterestAppendOutcome {
    if (this.readOnly) throw new Error("mote_interest_store_read_only");
    if (events.length === 0) return { status: "appended", events: 0 };

    this.acquireWriteLock();
    try {
      const existingRows = this.db
        .prepare("SELECT event_id, payload FROM mote_interest_events")
        .all() as Array<{ event_id: string; payload: string }>;
      const existingById = new Map(
        existingRows.map((row) => [row.event_id, row.payload]),
      );
      const issues: Array<{ readonly path: string; readonly message: string }> = [];
      let matching = 0;

      for (const envelope of events) {
        const prior = existingById.get(envelope.eventId);
        if (prior === undefined) continue;
        matching += 1;
        let parsed: unknown;
        try {
          parsed = JSON.parse(prior);
        } catch {
          issues.push({
            path: "eventId",
            message: "existing interest event payload is corrupt: " + envelope.eventId,
          });
          continue;
        }
        if (
          canonicalInterestJson(parsed) !==
          canonicalInterestJson(envelope)
        ) {
          issues.push({
            path: "eventId",
            message:
              "interest_event_id_payload_conflict:" + envelope.eventId,
          });
        }
      }

      if (issues.length > 0) {
        this.db.exec("ROLLBACK");
        return { status: "rejected", issues };
      }
      if (matching === events.length) {
        this.db.exec("COMMIT");
        return { status: "already_appended", events: events.length };
      }
      if (matching > 0) {
        this.db.exec("ROLLBACK");
        return {
          status: "rejected",
          issues: [{
            path: "eventId",
            message: "interest_partial_idempotency_set",
          }],
        };
      }

      const existing = this.events();
      const validation = validateMoteInterestStream([...existing, ...events]);
      if (!validation.ok) {
        this.db.exec("ROLLBACK");
        return { status: "rejected", issues: validation.issues };
      }

      const insert = this.db.prepare(
        "INSERT INTO mote_interest_events " +
          "(event_id, occurred_at, type, interest_id, payload) " +
          "VALUES (?, ?, ?, ?, ?)",
      );
      for (const envelope of events) {
        insert.run(
          envelope.eventId,
          envelope.occurredAt,
          envelope.event.type,
          envelope.event.interestId,
          JSON.stringify(envelope),
        );
      }
      this.db.exec("COMMIT");
      return { status: "appended", events: events.length };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  readSchedulerState(
    schedulerId = "agora",
  ): MoteSchedulerState | null {
    if (this.schemaVersion < 3) return null;
    const row = this.db.prepare(
      "SELECT scheduler_id,next_wake_at,wake_seq,current_wake_id," +
        "current_interest_id,current_started_at,lease_owner,lease_until," +
        "last_completed_at,last_outcome,last_error_code,updated_at " +
        "FROM mote_scheduler_state WHERE scheduler_id=?",
    ).get(schedulerId) as {
      scheduler_id: string;
      next_wake_at: string;
      wake_seq: number;
      current_wake_id: string | null;
      current_interest_id: string | null;
      current_started_at: string | null;
      lease_owner: string | null;
      lease_until: string | null;
      last_completed_at: string | null;
      last_outcome: string | null;
      last_error_code: string | null;
      updated_at: string;
    } | undefined;
    return row === undefined
      ? null
      : {
          schedulerId: String(row.scheduler_id),
          nextWakeAt: String(row.next_wake_at),
          wakeSeq: Number(row.wake_seq),
          currentWakeId:
            row.current_wake_id === null
              ? null
              : String(row.current_wake_id),
          currentInterestId:
            row.current_interest_id === null
              ? null
              : String(row.current_interest_id),
          currentStartedAt:
            row.current_started_at === null
              ? null
              : String(row.current_started_at),
          leaseOwner:
            row.lease_owner === null ? null : String(row.lease_owner),
          leaseUntil:
            row.lease_until === null ? null : String(row.lease_until),
          lastCompletedAt:
            row.last_completed_at === null
              ? null
              : String(row.last_completed_at),
          lastOutcome:
            row.last_outcome === null ? null : String(row.last_outcome),
          lastErrorCode:
            row.last_error_code === null
              ? null
              : String(row.last_error_code),
          updatedAt: String(row.updated_at),
        };
  }

  claimScheduledWake(input: {
    readonly schedulerId?: string;
    readonly ownerId: string;
    readonly nowIso: string;
    readonly leaseMs: number;
    readonly idlePollMs: number;
  }): MoteSchedulerClaim {
    if (this.readOnly) throw new Error("mote_interest_store_read_only");
    const schedulerId = input.schedulerId ?? "agora";
    const nowMs = Date.parse(input.nowIso);
    if (
      !Number.isFinite(nowMs) ||
      !Number.isSafeInteger(input.leaseMs) ||
      input.leaseMs < 1_000 ||
      !Number.isSafeInteger(input.idlePollMs) ||
      input.idlePollMs < 1_000 ||
      input.ownerId.trim().length === 0
    ) {
      throw new Error("mote_scheduler_claim_invalid");
    }
    const nowIso = new Date(nowMs).toISOString();
    const leaseUntil = new Date(nowMs + input.leaseMs).toISOString();

    this.acquireWriteLock();
    try {
      const interests = this.readInterests();
      const active = interests.filter((interest) => interest.status === "active");
      const starts = this.db.prepare(
        "SELECT started_at FROM mote_discovery_runs ORDER BY started_at",
      ).all() as Array<{ started_at: string }>;
      const history = {
        starts: starts.map((row) => String(row.started_at)),
      };

      let state = this.readSchedulerState(schedulerId);
      if (state === null) {
        this.db.prepare(
          "INSERT INTO mote_scheduler_state " +
            "(scheduler_id,next_wake_at,wake_seq,current_wake_id," +
            "current_interest_id,current_started_at,lease_owner,lease_until," +
            "last_completed_at,last_outcome,last_error_code,updated_at) " +
            "VALUES (?, ?, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?)",
        ).run(schedulerId, nowIso, nowIso);
        state = this.readSchedulerState(schedulerId)!;
      }

      if (state.currentWakeId !== null) {
        if (
          state.currentInterestId === null ||
          state.currentStartedAt === null
        ) {
          throw new Error("mote_scheduler_state_invalid");
        }

        const retryDueMs = Date.parse(state.nextWakeAt);
        if (
          state.leaseOwner === null &&
          Number.isFinite(retryDueMs) &&
          retryDueMs > nowMs
        ) {
          this.db.exec("COMMIT");
          return {
            status: "idle",
            schedulerId,
            reason: "not_due",
            nextWakeAt: state.nextWakeAt,
          };
        }

        const leaseMs = state.leaseUntil === null
          ? Number.NEGATIVE_INFINITY
          : Date.parse(state.leaseUntil);
        if (
          Number.isFinite(leaseMs) &&
          leaseMs > nowMs &&
          state.leaseOwner !== input.ownerId
        ) {
          this.db.exec("COMMIT");
          return {
            status: "idle",
            schedulerId,
            reason: "leased",
            nextWakeAt: state.leaseUntil!,
          };
        }

        this.db.prepare(
          "UPDATE mote_scheduler_state SET lease_owner=?,lease_until=?," +
            "updated_at=? WHERE scheduler_id=?",
        ).run(input.ownerId, leaseUntil, nowIso, schedulerId);
        this.db.exec("COMMIT");
        return {
          status: "claimed",
          schedulerId,
          wakeId: state.currentWakeId,
          interestId: state.currentInterestId,
          startedAt: state.currentStartedAt,
          leaseUntil,
          recovery: true,
        };
      }

      if (active.length === 0) {
        const next = new Date(nowMs + input.idlePollMs).toISOString();
        this.db.prepare(
          "UPDATE mote_scheduler_state SET next_wake_at=?,lease_owner=NULL," +
            "lease_until=NULL,last_error_code=NULL,updated_at=? " +
            "WHERE scheduler_id=?",
        ).run(next, nowIso, schedulerId);
        this.db.exec("COMMIT");
        return {
          status: "idle",
          schedulerId,
          reason: "no_active_interests",
          nextWakeAt: next,
        };
      }

      const policyNext = nextInterestDiscoveryWakeAt({
        interests,
        nowIso,
        history,
      });
      if (policyNext === null) {
        const next = new Date(nowMs + input.idlePollMs).toISOString();
        this.db.prepare(
          "UPDATE mote_scheduler_state SET next_wake_at=?,updated_at=? " +
            "WHERE scheduler_id=?",
        ).run(next, nowIso, schedulerId);
        this.db.exec("COMMIT");
        return {
          status: "idle",
          schedulerId,
          reason: "budget",
          nextWakeAt: next,
        };
      }
      const dueMs = Math.max(
        Date.parse(state.nextWakeAt),
        Date.parse(policyNext),
      );
      if (dueMs > nowMs) {
        const nextWakeAt = new Date(dueMs).toISOString();
        this.db.prepare(
          "UPDATE mote_scheduler_state SET next_wake_at=?,updated_at=? " +
            "WHERE scheduler_id=?",
        ).run(nextWakeAt, nowIso, schedulerId);
        this.db.exec("COMMIT");
        return {
          status: "idle",
          schedulerId,
          reason: "not_due",
          nextWakeAt,
        };
      }

      const interest = this.nextDiscoveryInterest(active);
      if (interest === undefined) {
        throw new Error("mote_scheduler_interest_missing");
      }
      const wakeSeq = state.wakeSeq + 1;
      const wakeId = "scheduler:" + schedulerId + ":" + wakeSeq;
      this.db.prepare(
        "UPDATE mote_scheduler_state SET wake_seq=?,current_wake_id=?," +
          "current_interest_id=?,current_started_at=?,lease_owner=?," +
          "lease_until=?,last_error_code=NULL,updated_at=? " +
          "WHERE scheduler_id=?",
      ).run(
        wakeSeq,
        wakeId,
        interest.id,
        nowIso,
        input.ownerId,
        leaseUntil,
        nowIso,
        schedulerId,
      );
      this.db.exec("COMMIT");
      return {
        status: "claimed",
        schedulerId,
        wakeId,
        interestId: interest.id,
        startedAt: nowIso,
        leaseUntil,
        recovery: false,
      };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  assertScheduledWakeLease(input: {
    readonly schedulerId?: string;
    readonly ownerId: string;
    readonly wakeId: string;
    readonly nowIso: string;
  }): void {
    const schedulerId = input.schedulerId ?? "agora";
    const nowMs = Date.parse(input.nowIso);
    if (!Number.isFinite(nowMs)) {
      throw new Error("mote_scheduler_time_invalid");
    }
    const state = this.readSchedulerState(schedulerId);
    if (
      state === null ||
      state.currentWakeId !== input.wakeId ||
      state.leaseOwner !== input.ownerId ||
      state.leaseUntil === null ||
      Date.parse(state.leaseUntil) <= nowMs
    ) {
      throw new Error("mote_scheduler_lease_lost");
    }
  }

  renewScheduledWakeLease(input: {
    readonly schedulerId?: string;
    readonly ownerId: string;
    readonly wakeId: string;
    readonly nowIso: string;
    readonly leaseMs: number;
  }): string {
    if (this.readOnly) throw new Error("mote_interest_store_read_only");
    const schedulerId = input.schedulerId ?? "agora";
    const nowMs = Date.parse(input.nowIso);
    if (
      !Number.isFinite(nowMs) ||
      !Number.isSafeInteger(input.leaseMs) ||
      input.leaseMs < 1_000
    ) {
      throw new Error("mote_scheduler_renew_invalid");
    }
    const nowIso = new Date(nowMs).toISOString();
    const leaseUntil = new Date(nowMs + input.leaseMs).toISOString();

    this.acquireWriteLock();
    try {
      const state = this.readSchedulerState(schedulerId);
      if (
        state === null ||
        state.currentWakeId !== input.wakeId ||
        state.leaseOwner !== input.ownerId ||
        state.leaseUntil === null ||
        Date.parse(state.leaseUntil) <= nowMs
      ) {
        throw new Error("mote_scheduler_lease_lost");
      }
      this.db.prepare(
        "UPDATE mote_scheduler_state SET lease_until=?,updated_at=? " +
          "WHERE scheduler_id=?",
      ).run(leaseUntil, nowIso, schedulerId);
      this.db.exec("COMMIT");
      return leaseUntil;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  settleScheduledWake(input: {
    readonly schedulerId?: string;
    readonly ownerId: string;
    readonly wakeId: string;
    readonly nowIso: string;
    readonly outcome: string;
    readonly idlePollMs: number;
  }): void {
    if (this.readOnly) throw new Error("mote_interest_store_read_only");
    const schedulerId = input.schedulerId ?? "agora";
    const nowMs = Date.parse(input.nowIso);
    if (
      !Number.isFinite(nowMs) ||
      input.outcome.trim().length === 0 ||
      input.outcome.length > 128 ||
      !Number.isSafeInteger(input.idlePollMs) ||
      input.idlePollMs < 1_000
    ) {
      throw new Error("mote_scheduler_settle_invalid");
    }
    const nowIso = new Date(nowMs).toISOString();

    this.acquireWriteLock();
    try {
      const state = this.readSchedulerState(schedulerId);
      if (
        state === null ||
        state.currentWakeId !== input.wakeId ||
        state.leaseOwner !== input.ownerId
      ) {
        throw new Error("mote_scheduler_lease_lost");
      }
      const starts = this.db.prepare(
        "SELECT started_at FROM mote_discovery_runs ORDER BY started_at",
      ).all() as Array<{ started_at: string }>;
      const interests = this.readInterests();
      const policyNext = nextInterestDiscoveryWakeAt({
        interests,
        nowIso,
        history: {
          starts: starts.map((row) => String(row.started_at)),
        },
      });
      const nextWakeAt = policyNext ??
        new Date(nowMs + input.idlePollMs).toISOString();

      this.db.prepare(
        "UPDATE mote_scheduler_state SET next_wake_at=?," +
          "current_wake_id=NULL,current_interest_id=NULL," +
          "current_started_at=NULL,lease_owner=NULL,lease_until=NULL," +
          "last_completed_at=?,last_outcome=?,last_error_code=NULL," +
          "updated_at=? WHERE scheduler_id=?",
      ).run(
        nextWakeAt,
        nowIso,
        input.outcome.trim(),
        nowIso,
        schedulerId,
      );
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  retryScheduledWake(input: {
    readonly schedulerId?: string;
    readonly ownerId: string;
    readonly wakeId: string;
    readonly nowIso: string;
    readonly retryAt: string;
    readonly errorCode: string;
  }): void {
    if (this.readOnly) throw new Error("mote_interest_store_read_only");
    const schedulerId = input.schedulerId ?? "agora";
    const nowMs = Date.parse(input.nowIso);
    const retryMs = Date.parse(input.retryAt);
    if (
      !Number.isFinite(nowMs) ||
      !Number.isFinite(retryMs) ||
      retryMs <= nowMs ||
      input.errorCode.trim().length === 0 ||
      input.errorCode.length > 128
    ) {
      throw new Error("mote_scheduler_retry_invalid");
    }
    const nowIso = new Date(nowMs).toISOString();
    const retryAt = new Date(retryMs).toISOString();

    this.acquireWriteLock();
    try {
      const state = this.readSchedulerState(schedulerId);
      if (
        state === null ||
        state.currentWakeId !== input.wakeId ||
        state.leaseOwner !== input.ownerId
      ) {
        throw new Error("mote_scheduler_lease_lost");
      }
      this.db.prepare(
        "UPDATE mote_scheduler_state SET next_wake_at=?,lease_owner=NULL," +
          "lease_until=NULL,last_error_code=?,updated_at=? " +
          "WHERE scheduler_id=?",
      ).run(
        retryAt,
        input.errorCode.trim(),
        nowIso,
        schedulerId,
      );
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  nextDiscoveryInterest(interests: readonly MoteInterestEntry[]) {
    const attempts = this.db.prepare(
      "SELECT interest_id, MAX(started_at) AS at FROM mote_discovery_runs GROUP BY interest_id"
    ).all();
    const latest = new Map(attempts.map(row => [String(row.interest_id), String(row.at)]));
    return [...interests].sort((a, b) => (latest.get(a.id) ?? "").localeCompare(latest.get(b.id) ?? ""))[0];
  }

  reserveRun(runId: string, agentId: string, interestId: string, nowIso: string): string | null {
    this.acquireWriteLock();
    try {
      const existingRun = this.rawRun(runId);
      if (existingRun !== null) {
        if (
          existingRun.agentId === agentId &&
          existingRun.interestId === interestId &&
          existingRun.startedAt === nowIso
        ) {
          this.db.exec("COMMIT");
          return null;
        }
        throw new Error("discovery_run_id_conflict");
      }

      const interests = this.readInterests();
      if (!interests.some(i => i.id === interestId && i.status === "active")) {
        throw new Error("interest_not_active");
      }
      const starts = this.db
        .prepare(
          "SELECT started_at FROM mote_discovery_runs ORDER BY started_at",
        )
        .all() as Array<{ started_at: string }>;
      const eligibility = evaluateInterestDiscoveryEligibility({
        interests,
        nowIso,
        history: {
          starts: starts.map((row) => String(row.started_at)),
        },
      });
      if (eligibility.eligible) {
        this.db.prepare("INSERT INTO mote_discovery_runs VALUES (?, ?, ?, ?, 'reserved', '{}')")
          .run(runId, agentId, interestId, nowIso);
      }
      this.db.exec("COMMIT");
      return eligibility.eligible ? null : eligibility.reason;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private rawRun(runId: string): {
    readonly runId: string;
    readonly agentId: string;
    readonly interestId: string;
    readonly startedAt: string;
    readonly phase: string;
    readonly payload: string;
  } | null {
    const row = this.db
      .prepare(
        "SELECT run_id, agent_id, interest_id, started_at, phase, payload " +
          "FROM mote_discovery_runs WHERE run_id=?",
      )
      .get(runId) as {
        run_id: string;
        agent_id: string;
        interest_id: string;
        started_at: string;
        phase: string;
        payload: string;
      } | undefined;
    return row === undefined
      ? null
      : {
          runId: String(row.run_id),
          agentId: String(row.agent_id),
          interestId: String(row.interest_id),
          startedAt: String(row.started_at),
          phase: String(row.phase),
          payload: String(row.payload),
        };
  }

  getRun(runId: string, agentId: string) {
    const row = this.rawRun(runId);
    if (row === null || row.agentId !== agentId) {
      throw new Error("unknown_discovery_run");
    }
    if (!this.readInterests().some(
      (interest) =>
        interest.id === row.interestId &&
        interest.status === "active",
    )) {
      throw new Error("interest_not_active");
    }
    return {
      interestId: row.interestId,
      phase: row.phase,
      payload: row.payload,
    };
  }

  advanceRun(
    runId: string,
    agentId: string,
    previous: string,
    next: string,
    payload: string,
  ): void {
    if (
      !isMoteDiscoveryPhase(previous) ||
      !isMoteDiscoveryPhase(next) ||
      !DISCOVERY_TRANSITIONS[previous].includes(next)
    ) {
      throw new Error("discovery_run_transition_invalid");
    }
    this.getRun(runId, agentId);
    const result = this.db.prepare(
      "UPDATE mote_discovery_runs SET phase=?, payload=? " +
        "WHERE run_id=? AND agent_id=? AND phase=?",
    ).run(next, payload, runId, agentId, previous);
    if (result.changes === 1) return;

    const current = this.rawRun(runId);
    if (
      current !== null &&
      current.agentId === agentId &&
      current.phase === next &&
      current.payload === payload
    ) {
      // Commit succeeded but the caller did not observe the acknowledgement.
      // Retrying the exact same phase transition is a no-op success.
      return;
    }

    throw new Error("discovery_run_idempotency_conflict");
  }

  doctor(): MoteInterestDoctorReport {
    const issues: MoteInterestDoctorIssue[] = [];
    const integrity = this.db
      .prepare("PRAGMA integrity_check")
      .get() as { integrity_check: string };
    const sqliteIntegrity =
      integrity.integrity_check === "ok" ? "ok" : "failed";
    if (sqliteIntegrity !== "ok") {
      issues.push({
        code: "sqlite_integrity_failed",
        detail: integrity.integrity_check,
      });
    }

    const eventRows = this.db
      .prepare("SELECT event_id, payload FROM mote_interest_events ORDER BY seq")
      .all() as Array<{ event_id: string; payload: string }>;
    const parsedEvents: MoteInterestEventEnvelope[] = [];
    for (const row of eventRows) {
      try {
        parsedEvents.push(
          JSON.parse(row.payload) as MoteInterestEventEnvelope,
        );
      } catch {
        issues.push({
          code: "interest_event_json_invalid",
          detail: row.event_id,
        });
      }
    }

    let eventStream: "ok" | "invalid" = "ok";
    let folded: FoldedMoteInterestState = {
      interests: [],
      notes: [],
    };
    if (parsedEvents.length !== eventRows.length) {
      eventStream = "invalid";
    } else {
      const validation = validateMoteInterestStream(parsedEvents);
      if (!validation.ok) {
        eventStream = "invalid";
        for (const issue of validation.issues) {
          issues.push({
            code: "interest_event_stream_invalid",
            detail: issue.path + ":" + issue.message,
          });
        }
      } else {
        folded = foldMoteInterestEvents(parsedEvents);
      }
    }

    const interestStatus = new Map(
      folded.interests.map((interest) => [
        interest.id,
        interest.status,
      ]),
    );
    const runCounts: Record<MoteDiscoveryPhase, number> = {
      reserved: 0,
      candidates: 0,
      reading: 0,
      delivered: 0,
      NO_ACTION: 0,
      DEFER: 0,
    };
    const resumableRuns: MoteInterestDoctorRun[] = [];

    const runs = this.db
      .prepare(
        "SELECT run_id, agent_id, interest_id, started_at, phase, payload " +
          "FROM mote_discovery_runs ORDER BY started_at, run_id",
      )
      .all() as Array<{
        run_id: string;
        agent_id: string;
        interest_id: string;
        started_at: string;
        phase: string;
        payload: string;
      }>;

    for (const row of runs) {
      const runId = String(row.run_id);
      const phase = String(row.phase);
      if (!isMoteDiscoveryPhase(phase)) {
        issues.push({
          code: "discovery_phase_invalid",
          runId,
          detail: phase,
        });
        continue;
      }
      runCounts[phase] += 1;

      const startedAtMs = Date.parse(String(row.started_at));
      if (!Number.isFinite(startedAtMs)) {
        issues.push({
          code: "discovery_started_at_invalid",
          runId,
          detail: String(row.started_at),
        });
      }

      const status = interestStatus.get(String(row.interest_id)) ?? "missing";
      if (status === "missing") {
        issues.push({
          code: "discovery_interest_missing",
          runId,
          detail: String(row.interest_id),
        });
      }

      let payload: unknown;
      try {
        payload = JSON.parse(String(row.payload));
      } catch {
        issues.push({
          code: "discovery_payload_json_invalid",
          runId,
        });
        continue;
      }
      const record = objectRecord(payload);
      if (record === null) {
        issues.push({
          code: "discovery_payload_shape_invalid",
          runId,
          detail: phase,
        });
        continue;
      }

      if (phase === "candidates") {
        if (
          typeof record["feed"] !== "string" ||
          typeof record["question"] !== "string" ||
          !Array.isArray(record["items"])
        ) {
          issues.push({
            code: "discovery_candidates_receipt_invalid",
            runId,
          });
        }
      } else if (phase === "reading") {
        const item = objectRecord(record["item"]);
        if (
          typeof record["feed"] !== "string" ||
          typeof record["question"] !== "string" ||
          item === null ||
          typeof item["sourceId"] !== "string" ||
          typeof item["originalUrl"] !== "string"
        ) {
          issues.push({
            code: "discovery_reading_receipt_invalid",
            runId,
          });
        }
      } else if (phase === "delivered") {
        const windowIds = record["windowIds"];
        const legacyWindowId = record["windowId"];
        if (
          record["runId"] !== runId ||
          record["interestId"] !== String(row.interest_id) ||
          typeof record["sourceId"] !== "string" ||
          typeof record["sourceVersionId"] !== "string" ||
          typeof record["sourceUrl"] !== "string" ||
          typeof legacyWindowId !== "string" ||
          (
            windowIds !== undefined &&
            (
              !Array.isArray(windowIds) ||
              windowIds.length === 0 ||
              !windowIds.every((id) => typeof id === "string") ||
              !windowIds.includes(legacyWindowId)
            )
          )
        ) {
          issues.push({
            code: "discovery_delivered_receipt_invalid",
            runId,
          });
        }
      }

      if (
        phase === "reserved" ||
        phase === "candidates" ||
        phase === "reading"
      ) {
        resumableRuns.push({
          runId,
          agentId: String(row.agent_id),
          interestId: String(row.interest_id),
          phase,
          startedAt: String(row.started_at),
          interestStatus: status,
        });
      }
    }

    return {
      healthy: issues.length === 0,
      sqliteIntegrity,
      schemaVersion: this.schemaVersion,
      eventStream,
      interestCount: folded.interests.length,
      noteCount: folded.notes.length,
      runCounts,
      resumableRuns,
      issues,
    };
  }

  authorityDigest(): string {
    const events = this.db
      .prepare(
        "SELECT seq,event_id,occurred_at,type,interest_id,payload " +
          "FROM mote_interest_events ORDER BY seq",
      )
      .all() as Array<{
        seq: number;
        event_id: string;
        occurred_at: string;
        type: string;
        interest_id: string;
        payload: string;
      }>;
    const runs = this.db
      .prepare(
        "SELECT run_id,agent_id,interest_id,started_at,phase,payload " +
          "FROM mote_discovery_runs ORDER BY run_id",
      )
      .all() as Array<{
        run_id: string;
        agent_id: string;
        interest_id: string;
        started_at: string;
        phase: string;
        payload: string;
      }>;
    const scheduler = this.schemaVersion < 3
      ? []
      : this.db.prepare(
          "SELECT scheduler_id,next_wake_at,wake_seq,current_wake_id," +
            "current_interest_id,current_started_at,lease_owner,lease_until," +
            "last_completed_at,last_outcome,last_error_code,updated_at " +
            "FROM mote_scheduler_state ORDER BY scheduler_id",
        ).all();
    return createHash("sha256")
      .update(JSON.stringify({ events, runs, scheduler }), "utf8")
      .digest("hex");
  }

  backupTo(destinationPath: string): MoteInterestBackupReport {
    if (this.readOnly) throw new Error("mote_interest_store_read_only");
    if (existsSync(destinationPath)) {
      throw new Error(
        "refusing to overwrite existing Mote interest backup: " +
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
        throw new Error("Mote interest backup failed integrity check");
      }
      const row = copy
        .prepare(
          "SELECT COALESCE(MAX(version), 0) AS version " +
            "FROM mote_interest_migration_ledger",
        )
        .get() as { version: number };
      if (row.version !== this.schemaVersion) {
        throw new Error("Mote interest backup schema mismatch");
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
