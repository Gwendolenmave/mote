import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isMainThread } from "node:worker_threads";

import { moteActorKey } from "../../../core/domain/mote-actor.js";
import {
  foldMoteMemoryEvents,
  validateMoteMemoryStream,
  type MoteMemoryEventEnvelope,
} from "../../../core/domain/memory-ledger.js";
import {
  foldMoteMemoryGovernance,
  validateMoteMemoryGovernanceStream,
  type MoteMemoryGovernanceEnvelope,
  type MoteMemoryGovernanceEvent,
} from "../../../core/domain/memory-governance.js";
import {
  classifyMoteExactDuplicateSet,
  canonicalMoteMemoryBody,
  moteDuplicateRealmFor,
  moteDuplicateVisibilityKey,
  type MoteExactDuplicateReviewReason,
} from "../../../core/services/memory-exact-duplicate.js";
import {
  buildMoteFrozenMemoryState,
  canonicalMoteMemoryStateDigest,
  type MoteFrozenMemoryState,
  type MoteMemoryStateAnchor,
} from "../../../core/services/memory-state-digest.js";
import type {
  MoteMemoryStateSnapshot,
  MoteMemoryStore,
  MoteMemoryStoreAppendOutcome,
  MoteMemoryStoreIssue,
} from "../../../core/ports/memory-state.js";

export const MOTE_SQLITE_SCHEMA_VERSION = 1 as const;

const MIGRATION_V1 = [
  "CREATE TABLE IF NOT EXISTS mote_memory_events (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  event_id TEXT NOT NULL UNIQUE,",
  "  stream TEXT NOT NULL CHECK (stream IN ('memory', 'governance')),",
  "  subject_id TEXT NOT NULL,",
  "  type TEXT NOT NULL,",
  "  payload TEXT NOT NULL,",
  "  occurred_at TEXT NOT NULL,",
  "  actor TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_memory_events_stream_seq",
  "  ON mote_memory_events(stream, seq);",
  "CREATE INDEX IF NOT EXISTS idx_mote_memory_events_subject",
  "  ON mote_memory_events(subject_id, seq);",
].join("\n");

const checksum = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");

export interface MoteSqliteBackupReport {
  readonly path: string;
  readonly integrity: "ok";
  readonly schemaVersion: number;
}

export type MoteInterleavedMemoryEvent =
  | {
      readonly stream: "memory";
      readonly envelope: MoteMemoryEventEnvelope;
    }
  | {
      readonly stream: "governance";
      readonly envelope: MoteMemoryGovernanceEnvelope;
    };

export type MoteGuardedMemoryCreationOutcome =
  | MoteMemoryStoreAppendOutcome
  | { readonly status: "duplicate"; readonly memoryId: string }
  | {
      readonly status: "owner_review";
      readonly memoryIds: readonly string[];
      readonly reason: MoteExactDuplicateReviewReason;
    };

function governanceSubjectId(event: MoteMemoryGovernanceEvent): string {
  switch (event.type) {
    case "attributes_set":
    case "owner_confirmed":
    case "provenance_set":
    case "sealed":
    case "unsealed":
    case "expiry_set":
    case "retrieval_set":
    case "policy_activated":
    case "policy_revision_recorded":
    case "curation_decision_recorded":
      return event.memoryId;
    case "curation_batch_recorded":
      return "curation:" + event.decisionSetId;
    case "owner_policy_set":
      return "policy:" + event.policyId;
    case "prior_proposed":
    case "prior_approved":
      return "prior:" + event.key;
  }
}

function cloneSnapshot(snapshot: MoteMemoryStateSnapshot): MoteMemoryStateSnapshot {
  return {
    memoryEvents: structuredClone(snapshot.memoryEvents),
    governanceEvents: structuredClone(snapshot.governanceEvents),
  };
}

function stableMemoryValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableMemoryValue);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, stableMemoryValue(record[key])]),
    );
  }
  return value;
}

function canonicalMemoryJson(value: unknown): string {
  return JSON.stringify(stableMemoryValue(value));
}

export class SqliteMoteMemoryStore implements MoteMemoryStore {
  readonly db: DatabaseSync;
  readonly transport: string;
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
    this.transport = "mote-sqlite " + path;

    if (this.readOnly) return;

    if (path !== ":memory:") {
      this.ensureWalMode();
      const integrity = this.db
        .prepare("PRAGMA integrity_check")
        .get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") {
        this.db.close();
        throw new Error(
          "mote memory database failed integrity check: " + integrity.integrity_check,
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
      // Bounded spin only for rare same-vault concurrent setup/write races.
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
      "mote WAL readiness exhausted: " +
        (lastError instanceof Error ? lastError.message : String(lastError)),
    );
  }

  private migrate(): void {
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS mote_migration_ledger (" +
        "version INTEGER PRIMARY KEY, description TEXT NOT NULL, " +
        "applied_at TEXT NOT NULL, checksum TEXT NOT NULL)",
    );

    const row = this.db
      .prepare("SELECT COALESCE(MAX(version), 0) AS version FROM mote_migration_ledger")
      .get() as { version: number };
    if (row.version > MOTE_SQLITE_SCHEMA_VERSION) {
      throw new Error(
        "mote_memory_schema_too_new:" + row.version + ">" + MOTE_SQLITE_SCHEMA_VERSION,
      );
    }
    if (row.version >= 1) return;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(MIGRATION_V1);
      this.db.prepare(
        "INSERT INTO mote_migration_ledger " +
          "(version, description, applied_at, checksum) VALUES (?, ?, ?, ?)",
      ).run(
        1,
        "initial append-only Mote memory and governance event ledger",
        new Date().toISOString(),
        checksum(MIGRATION_V1),
      );
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  get schemaVersion(): number {
    const row = this.db
      .prepare("SELECT COALESCE(MAX(version), 0) AS version FROM mote_migration_ledger")
      .get() as { version: number };
    return row.version;
  }

  private readMemoryEvents(throughSeq?: number): MoteMemoryEventEnvelope[] {
    const rows = throughSeq === undefined
      ? this.db
          .prepare(
            "SELECT payload FROM mote_memory_events " +
              "WHERE stream = 'memory' ORDER BY seq",
          )
          .all()
      : this.db
          .prepare(
            "SELECT payload FROM mote_memory_events " +
              "WHERE stream = 'memory' AND seq <= ? ORDER BY seq",
          )
          .all(throughSeq);
    return (rows as Array<{ payload: string }>).map(
      (row) => JSON.parse(row.payload) as MoteMemoryEventEnvelope,
    );
  }

  private readGovernanceEvents(
    throughSeq?: number,
  ): MoteMemoryGovernanceEnvelope[] {
    const rows = throughSeq === undefined
      ? this.db
          .prepare(
            "SELECT payload FROM mote_memory_events " +
              "WHERE stream = 'governance' ORDER BY seq",
          )
          .all()
      : this.db
          .prepare(
            "SELECT payload FROM mote_memory_events " +
              "WHERE stream = 'governance' AND seq <= ? ORDER BY seq",
          )
          .all(throughSeq);
    return (rows as Array<{ payload: string }>).map(
      (row) => JSON.parse(row.payload) as MoteMemoryGovernanceEnvelope,
    );
  }

  historicalMemoryState(
    memoryId: string,
    stateAnchorSeq: number,
  ): MoteFrozenMemoryState | null {
    if (!Number.isSafeInteger(stateAnchorSeq) || stateAnchorSeq < 1) {
      throw new Error("mote_memory_state_anchor_invalid");
    }

    const memory = foldMoteMemoryEvents(this.readMemoryEvents(stateAnchorSeq));
    const record = memory.records.find((item) => item.memoryId === memoryId);
    if (record === undefined) return null;

    const governance = foldMoteMemoryGovernance(
      this.readGovernanceEvents(stateAnchorSeq),
    );
    return buildMoteFrozenMemoryState(
      record,
      governance.overlays.get(memoryId),
    );
  }

  latestMemoryStateAnchor(memoryId: string): MoteMemoryStateAnchor | null {
    const row = this.db
      .prepare(
        "SELECT MAX(seq) AS seq FROM mote_memory_events " +
          "WHERE subject_id = ? AND stream IN ('memory','governance')",
      )
      .get(memoryId) as { seq: number | null };
    if (row.seq === null) return null;

    const state = this.historicalMemoryState(memoryId, row.seq);
    if (state === null) return null;
    return {
      memoryId,
      stateAnchorSeq: row.seq,
      contentEventId: state.contentEventId,
      contentSha256: state.contentSha256,
      stateSha256: canonicalMoteMemoryStateDigest(state),
    };
  }

  read(): MoteMemoryStateSnapshot {
    const ownsTransaction = !this.db.isTransaction;
    if (ownsTransaction) this.db.exec("BEGIN");
    try {
      const snapshot = {
        memoryEvents: this.readMemoryEvents(),
        governanceEvents: this.readGovernanceEvents(),
      };
      if (ownsTransaction) this.db.exec("COMMIT");
      return cloneSnapshot(snapshot);
    } catch (error) {
      if (ownsTransaction && this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  appendMemory(
    events: readonly MoteMemoryEventEnvelope[],
  ): MoteMemoryStoreAppendOutcome {
    return this.appendJoint(events, []);
  }

  appendGovernance(
    events: readonly MoteMemoryGovernanceEnvelope[],
  ): MoteMemoryStoreAppendOutcome {
    return this.appendJoint([], events);
  }

  private classifyJointReplay(
    memoryEvents: readonly MoteMemoryEventEnvelope[],
    governanceEvents: readonly MoteMemoryGovernanceEnvelope[],
  ): MoteMemoryStoreAppendOutcome | null {
    const incoming = [
      ...memoryEvents.map((envelope) => ({
        stream: "memory" as const,
        envelope,
      })),
      ...governanceEvents.map((envelope) => ({
        stream: "governance" as const,
        envelope,
      })),
    ];

    const issues: MoteMemoryStoreIssue[] = [];
    const seenIncoming = new Set<string>();
    for (const item of incoming) {
      if (seenIncoming.has(item.envelope.eventId)) {
        issues.push({
          path: "eventId",
          message:
            "duplicate event id within Mote append request: " +
            item.envelope.eventId,
        });
      }
      seenIncoming.add(item.envelope.eventId);
    }
    if (issues.length > 0) {
      return { status: "rejected", issues };
    }

    const existingRows = this.db
      .prepare(
        "SELECT event_id, stream, payload FROM mote_memory_events",
      )
      .all() as Array<{
        event_id: string;
        stream: "memory" | "governance";
        payload: string;
      }>;
    const existing = new Map(
      existingRows.map((row) => [row.event_id, row]),
    );

    let matching = 0;
    for (const item of incoming) {
      const prior = existing.get(item.envelope.eventId);
      if (prior === undefined) continue;

      let priorValue: unknown;
      try {
        priorValue = JSON.parse(prior.payload);
      } catch {
        issues.push({
          path: "eventId",
          message:
            "existing memory event payload is corrupt: " +
            item.envelope.eventId,
        });
        continue;
      }

      if (
        prior.stream !== item.stream ||
        canonicalMemoryJson(priorValue) !==
          canonicalMemoryJson(item.envelope)
      ) {
        issues.push({
          path: "eventId",
          message:
            "memory_event_id_payload_conflict:" +
            item.envelope.eventId,
        });
        continue;
      }
      matching += 1;
    }

    if (issues.length > 0) {
      return { status: "rejected", issues };
    }
    if (matching === 0) return null;
    if (matching === incoming.length) {
      return {
        status: "already_appended",
        memoryEvents: memoryEvents.length,
        governanceEvents: governanceEvents.length,
      };
    }
    return {
      status: "rejected",
      issues: [{
        path: "eventId",
        message: "memory_partial_idempotency_set",
      }],
    };
  }

  private appendJointInOpenTransaction(
    memoryEvents: readonly MoteMemoryEventEnvelope[],
    governanceEvents: readonly MoteMemoryGovernanceEnvelope[],
  ): MoteMemoryStoreAppendOutcome {
    const replay = this.classifyJointReplay(memoryEvents, governanceEvents);
    if (replay !== null) return replay;

    const existingMemory = this.readMemoryEvents();
    const existingGovernance = this.readGovernanceEvents();
    const memoryValidation = validateMoteMemoryStream([
      ...existingMemory,
      ...memoryEvents,
    ]);
    const governanceValidation = validateMoteMemoryGovernanceStream([
      ...existingGovernance,
      ...governanceEvents,
    ]);

    const issues: MoteMemoryStoreIssue[] = [];
    if (!memoryValidation.ok) issues.push(...memoryValidation.issues);
    if (!governanceValidation.ok) issues.push(...governanceValidation.issues);

    if (issues.length > 0) {
      return { status: "rejected", issues };
    }

    const insert = this.db.prepare(
      "INSERT INTO mote_memory_events " +
        "(event_id, stream, subject_id, type, payload, occurred_at, actor) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
    );

    for (const envelope of memoryEvents) {
      insert.run(
        envelope.eventId,
        "memory",
        envelope.event.memoryId,
        envelope.event.type,
        JSON.stringify(envelope),
        envelope.occurredAt,
        "system",
      );
    }

    for (const envelope of governanceEvents) {
      insert.run(
        envelope.eventId,
        "governance",
        governanceSubjectId(envelope.event),
        envelope.event.type,
        JSON.stringify(envelope),
        envelope.occurredAt,
        moteActorKey(envelope.actor),
      );
    }

    return {
      status: "appended",
      memoryEvents: memoryEvents.length,
      governanceEvents: governanceEvents.length,
    };
  }

  appendInterleaved(
    events: readonly MoteInterleavedMemoryEvent[],
  ): MoteMemoryStoreAppendOutcome {
    if (this.readOnly) {
      throw new Error("mote_memory_store_read_only");
    }
    if (events.length === 0) {
      return { status: "appended", memoryEvents: 0, governanceEvents: 0 };
    }

    const memoryEvents = events
      .filter(
        (item): item is Extract<
          MoteInterleavedMemoryEvent,
          { readonly stream: "memory" }
        > => item.stream === "memory",
      )
      .map((item) => item.envelope);
    const governanceEvents = events
      .filter(
        (item): item is Extract<
          MoteInterleavedMemoryEvent,
          { readonly stream: "governance" }
        > => item.stream === "governance",
      )
      .map((item) => item.envelope);

    this.acquireGuardedWriteLock();
    try {
      const replay = this.classifyJointReplay(memoryEvents, governanceEvents);
      if (replay !== null) {
        if (replay.status === "rejected") {
          this.db.exec("ROLLBACK");
        } else {
          this.db.exec("COMMIT");
        }
        return replay;
      }

      const existingMemory = this.readMemoryEvents();
      const existingGovernance = this.readGovernanceEvents();
      const memoryValidation = validateMoteMemoryStream([
        ...existingMemory,
        ...memoryEvents,
      ]);
      const governanceValidation = validateMoteMemoryGovernanceStream([
        ...existingGovernance,
        ...governanceEvents,
      ]);
      const issues: MoteMemoryStoreIssue[] = [];
      if (!memoryValidation.ok) issues.push(...memoryValidation.issues);
      if (!governanceValidation.ok) {
        issues.push(...governanceValidation.issues);
      }
      if (issues.length > 0) {
        this.db.exec("ROLLBACK");
        return { status: "rejected", issues };
      }

      const insert = this.db.prepare(
        "INSERT INTO mote_memory_events " +
          "(event_id, stream, subject_id, type, payload, occurred_at, actor) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?)",
      );
      for (const item of events) {
        if (item.stream === "memory") {
          const envelope = item.envelope;
          insert.run(
            envelope.eventId,
            "memory",
            envelope.event.memoryId,
            envelope.event.type,
            JSON.stringify(envelope),
            envelope.occurredAt,
            "system",
          );
        } else {
          const envelope = item.envelope;
          insert.run(
            envelope.eventId,
            "governance",
            governanceSubjectId(envelope.event),
            envelope.event.type,
            JSON.stringify(envelope),
            envelope.occurredAt,
            moteActorKey(envelope.actor),
          );
        }
      }

      this.db.exec("COMMIT");
      this.options.fault?.("after_commit");
      return {
        status: "appended",
        memoryEvents: memoryEvents.length,
        governanceEvents: governanceEvents.length,
      };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  appendJoint(
    memoryEvents: readonly MoteMemoryEventEnvelope[],
    governanceEvents: readonly MoteMemoryGovernanceEnvelope[],
  ): MoteMemoryStoreAppendOutcome {
    if (this.readOnly) {
      throw new Error("mote_memory_store_read_only");
    }
    if (memoryEvents.length === 0 && governanceEvents.length === 0) {
      return { status: "appended", memoryEvents: 0, governanceEvents: 0 };
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const outcome = this.appendJointInOpenTransaction(
        memoryEvents,
        governanceEvents,
      );
      if (outcome.status === "rejected") {
        this.db.exec("ROLLBACK");
        return outcome;
      }
      this.db.exec("COMMIT");
      if (outcome.status === "appended") {
        this.options.fault?.("after_commit");
      }
      return outcome;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Final-authority exact duplicate gate for a new memory creation.
   *
   * Classification happens only after BEGIN IMMEDIATE, against event truth
   * reread under the write lock. Two writers therefore cannot both decide
   * from the same stale prefix and create duplicate durable authority.
   */
  private acquireGuardedWriteLock(): void {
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
      "mote guarded memory write lock exhausted: " +
        (lastError instanceof Error ? lastError.message : String(lastError)),
    );
  }

  appendNewMemoryGuarded(
    creation: MoteMemoryEventEnvelope,
    governanceEvents: readonly MoteMemoryGovernanceEnvelope[],
    nowIso: string,
  ): MoteGuardedMemoryCreationOutcome {
    if (this.readOnly) {
      throw new Error("mote_memory_store_read_only");
    }
    if (creation.event.type !== "memory_created") {
      throw new Error("mote_guarded_creation_requires_memory_created");
    }

    const incomingScope =
      [...governanceEvents]
        .reverse()
        .find(
          (envelope) =>
            envelope.event.type === "attributes_set" &&
            envelope.event.memoryId === creation.event.memoryId &&
            envelope.event.scope !== undefined,
        )?.event;
    const effectiveIncomingScope =
      incomingScope?.type === "attributes_set" &&
      incomingScope.scope !== undefined
        ? incomingScope.scope
        : creation.event.scope;
    const incomingRealm = moteDuplicateRealmFor(effectiveIncomingScope);
    if (incomingRealm === null) {
      return this.appendJoint([creation], governanceEvents);
    }

    this.acquireGuardedWriteLock();
    try {
      const replay = this.classifyJointReplay([creation], governanceEvents);
      if (replay !== null) {
        if (replay.status === "rejected") {
          this.db.exec("ROLLBACK");
        } else {
          this.db.exec("COMMIT");
        }
        return replay;
      }

      const memory = foldMoteMemoryEvents(this.readMemoryEvents());
      const governance = foldMoteMemoryGovernance(
        this.readGovernanceEvents(),
      );
      const canonical = canonicalMoteMemoryBody(creation.event.content);
      const visibilityKey = moteDuplicateVisibilityKey(
        creation.event.visibility,
      );

      const matches = memory.records
        .filter((record) => record.lifecycle === "active")
        .filter((record) => {
          const scope =
            governance.overlays.get(record.memoryId)?.scopeOverride ??
            record.scope;
          return moteDuplicateRealmFor(scope) !== null;
        })
        .filter(
          (record) =>
            moteDuplicateVisibilityKey(record.visibility) === visibilityKey,
        )
        .filter(
          (record) =>
            canonicalMoteMemoryBody(record.content) === canonical,
        )
        .map((record) => {
          const overlay = governance.overlays.get(record.memoryId);
          return {
            memoryId: record.memoryId,
            approvalState: overlay?.approvalState ?? "candidate",
            sealState: overlay?.sealState ?? "unsealed",
            retrieval:
              overlay?.retrievalOverride === false ? "disabled" : "enabled",
            expiresAt: overlay?.expiresAt ?? null,
          };
        });

      const classification = classifyMoteExactDuplicateSet(matches, nowIso);
      if (classification.status !== "no_match") {
        this.db.exec("ROLLBACK");
        return classification;
      }

      const outcome = this.appendJointInOpenTransaction(
        [creation],
        governanceEvents,
      );
      if (outcome.status === "rejected") {
        this.db.exec("ROLLBACK");
        return outcome;
      }

      this.db.exec("COMMIT");
      if (outcome.status === "appended") {
        this.options.fault?.("after_commit");
      }
      return outcome;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  authorityDigest(): string {
    const rows = this.db
      .prepare(
        "SELECT seq,event_id,stream,subject_id,type,payload,occurred_at,actor " +
          "FROM mote_memory_events ORDER BY seq",
      )
      .all() as Array<{
        seq: number;
        event_id: string;
        stream: string;
        subject_id: string | null;
        type: string;
        payload: string;
        occurred_at: string;
        actor: string;
      }>;
    return createHash("sha256")
      .update(JSON.stringify(rows), "utf8")
      .digest("hex");
  }

  backupTo(destinationPath: string): MoteSqliteBackupReport {
    if (this.readOnly) throw new Error("mote_memory_store_read_only");
    if (existsSync(destinationPath)) {
      throw new Error(
        "refusing to overwrite existing Mote memory backup: " + destinationPath,
      );
    }

    this.db.prepare("VACUUM INTO ?").run(destinationPath);
    const copy = new DatabaseSync(destinationPath, { readOnly: true });
    try {
      const integrity = copy
        .prepare("PRAGMA integrity_check")
        .get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") {
        throw new Error(
          "Mote memory backup failed integrity check: " + integrity.integrity_check,
        );
      }
      const row = copy
        .prepare(
          "SELECT COALESCE(MAX(version), 0) AS version FROM mote_migration_ledger",
        )
        .get() as { version: number };
      if (row.version !== this.schemaVersion) {
        throw new Error(
          "Mote memory backup schema mismatch: " + row.version + " != " + this.schemaVersion,
        );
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
