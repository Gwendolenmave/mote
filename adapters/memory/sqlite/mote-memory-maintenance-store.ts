import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  canonicalMoteEvidenceJson,
  type MoteInteractionRecord,
  type MoteEvidenceScope,
} from "../../../core/domain/interaction-evidence.js";
import type {
  MoteMemoryMaintenanceEnqueueInput,
  MoteMemoryMaintenanceItem,
  MoteMemoryMaintenanceState,
  MoteMemoryMaintenanceStore,
} from "../../../core/services/memory-maintenance.js";

export const MOTE_MEMORY_MAINTENANCE_SCHEMA_VERSION = 1 as const;

const STATES: readonly MoteMemoryMaintenanceState[] = [
  "deferred",
  "processing",
  "declined",
  "candidate",
  "policy_activated",
  "duplicate",
  "quarantined",
  "failed_retryable",
  "failed_terminal",
];

const MIGRATION_V1 = [
  "CREATE TABLE IF NOT EXISTS mote_memory_maintenance_items (",
  "  identity TEXT PRIMARY KEY,",
  "  interaction_id TEXT NOT NULL,",
  "  source TEXT NOT NULL,",
  "  conversation_id TEXT NOT NULL,",
  "  turn_id TEXT NOT NULL,",
  "  source_digest TEXT NOT NULL,",
  "  source_revision TEXT NOT NULL,",
  "  scope TEXT NOT NULL,",
  "  generation TEXT NOT NULL,",
  "  state TEXT NOT NULL,",
  "  attempts INTEGER NOT NULL,",
  "  queued_at TEXT NOT NULL,",
  "  next_attempt_at TEXT,",
  "  decided_at TEXT,",
  "  memory_id TEXT,",
  "  decision_id TEXT,",
  "  decision_json TEXT,",
  "  detail TEXT",
  ");",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_mote_memory_maintenance_source",
  "  ON mote_memory_maintenance_items(interaction_id, source_digest, generation);",
  "CREATE INDEX IF NOT EXISTS idx_mote_memory_maintenance_claim",
  "  ON mote_memory_maintenance_items(generation, state, next_attempt_at, queued_at);",
  "CREATE TABLE IF NOT EXISTS mote_memory_maintenance_receipts (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  identity TEXT NOT NULL,",
  "  at TEXT NOT NULL,",
  "  from_state TEXT,",
  "  to_state TEXT NOT NULL,",
  "  detail TEXT",
  ");",
  "CREATE TABLE IF NOT EXISTS mote_memory_maintenance_calls (",
  "  call_id TEXT PRIMARY KEY,",
  "  identity TEXT NOT NULL,",
  "  reserved_at TEXT NOT NULL,",
  "  settled_at TEXT,",
  "  outcome TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_memory_maintenance_calls_time",
  "  ON mote_memory_maintenance_calls(reserved_at);",
  "CREATE TABLE IF NOT EXISTS mote_memory_maintenance_meta (",
  "  key TEXT PRIMARY KEY,",
  "  value TEXT NOT NULL",
  ");",
].join("\n");

type Row = {
  identity: string;
  interaction_id: string;
  source: string;
  conversation_id: string;
  turn_id: string;
  source_digest: string;
  source_revision: string;
  scope: string;
  generation: string;
  state: string;
  attempts: number;
  queued_at: string;
  next_attempt_at: string | null;
  decided_at: string | null;
  memory_id: string | null;
  decision_id: string | null;
  decision_json: string | null;
  detail: string | null;
};

function checksum(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function instant(value: string): void {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) throw new Error("mote_memory_maintenance_time_invalid");
}

function scope(value: string): MoteEvidenceScope {
  const parsed = JSON.parse(value) as MoteEvidenceScope;
  if (parsed.kind === "global") return { kind: "global" };
  if ((parsed.kind === "project" || parsed.kind === "domain") && typeof parsed.id === "string" && parsed.id.length > 0) {
    return { kind: parsed.kind, id: parsed.id };
  }
  throw new Error("mote_memory_maintenance_scope_invalid");
}

function state(value: string): MoteMemoryMaintenanceState {
  if ((STATES as readonly string[]).includes(value)) return value as MoteMemoryMaintenanceState;
  throw new Error("mote_memory_maintenance_state_invalid");
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function item(row: Row): MoteMemoryMaintenanceItem {
  instant(row.queued_at);
  if (row.next_attempt_at !== null) instant(row.next_attempt_at);
  if (row.decided_at !== null) instant(row.decided_at);
  if (!Number.isSafeInteger(row.attempts) || row.attempts < 0) throw new Error("mote_memory_maintenance_attempts_invalid");
  return {
    identity: row.identity,
    interactionId: row.interaction_id,
    source: row.source,
    conversationId: row.conversation_id,
    turnId: row.turn_id,
    sourceDigest: row.source_digest,
    sourceRevision: row.source_revision,
    scope: scope(row.scope),
    generation: row.generation,
    state: state(row.state),
    attempts: row.attempts,
    queuedAt: row.queued_at,
    nextAttemptAt: row.next_attempt_at,
    decidedAt: row.decided_at,
    memoryId: row.memory_id,
    decisionId: row.decision_id,
    decisionJson: row.decision_json,
    detail: row.detail,
  };
}

export function deriveMoteMemoryMaintenanceIdentity(
  interaction: MoteInteractionRecord,
  generation: string,
): string {
  return "d0-" + hash(canonicalMoteEvidenceJson({
    schemaVersion: 1,
    interactionId: interaction.interactionId,
    sourceDigest: interaction.snapshot.sourceDigest,
    generation,
  })).slice(0, 40);
}

export class SqliteMoteMemoryMaintenanceStore implements MoteMemoryMaintenanceStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") {
      this.db.exec("PRAGMA journal_mode=WAL");
      const integrity = this.db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") throw new Error("mote_memory_maintenance_integrity_failed");
    }
    this.migrate();
  }

  private migrate(): void {
    this.db.exec("CREATE TABLE IF NOT EXISTS mote_memory_maintenance_migrations (version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL, checksum TEXT NOT NULL)");
    const row = this.db.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM mote_memory_maintenance_migrations").get() as { version: number };
    if (row.version > MOTE_MEMORY_MAINTENANCE_SCHEMA_VERSION) throw new Error("mote_memory_maintenance_schema_too_new");
    if (row.version === MOTE_MEMORY_MAINTENANCE_SCHEMA_VERSION) return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(MIGRATION_V1);
      this.db.prepare("INSERT INTO mote_memory_maintenance_migrations(version,description,applied_at,checksum) VALUES(?,?,?,?)")
        .run(1, "provider-free trusted Interaction ingress and isolated Memory decisions", new Date().toISOString(), checksum(MIGRATION_V1));
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private row(identity: string): Row | undefined {
    return this.db.prepare("SELECT * FROM mote_memory_maintenance_items WHERE identity=?").get(identity) as Row | undefined;
  }

  private appendReceipt(identity: string, at: string, fromState: string | null, toState: string, detail: string | null): void {
    this.db.prepare("INSERT INTO mote_memory_maintenance_receipts(identity,at,from_state,to_state,detail) VALUES(?,?,?,?,?)")
      .run(identity, at, fromState, toState, detail);
  }

  enqueue(input: MoteMemoryMaintenanceEnqueueInput): { readonly status: "enqueued" | "already_enqueued"; readonly item: MoteMemoryMaintenanceItem } {
    const snapshot = input.interaction.snapshot;
    instant(input.queuedAt);
    const identity = deriveMoteMemoryMaintenanceIdentity(input.interaction, input.generation);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const prior = this.row(identity);
      if (prior !== undefined) {
        const priorItem = item(prior);
        if (
          prior.interaction_id !== input.interaction.interactionId ||
          prior.source !== snapshot.identity.source ||
          prior.conversation_id !== snapshot.identity.conversationId ||
          prior.turn_id !== snapshot.identity.turnId ||
          prior.source_digest !== snapshot.sourceDigest ||
          prior.source_revision !== snapshot.sourceRevision ||
          canonicalMoteEvidenceJson(JSON.parse(prior.scope)) !== canonicalMoteEvidenceJson(snapshot.scope) ||
          prior.generation !== input.generation
        ) throw new Error("mote_memory_maintenance_identity_conflict");
        this.db.exec("COMMIT");
        return { status: "already_enqueued", item: priorItem };
      }
      const conflicting = this.db.prepare("SELECT identity FROM mote_memory_maintenance_items WHERE interaction_id=? AND source_digest=? AND generation=?")
        .get(input.interaction.interactionId, snapshot.sourceDigest, input.generation) as { identity: string } | undefined;
      if (conflicting !== undefined) {
        const existing = this.row(conflicting.identity);
        if (existing === undefined) throw new Error("mote_memory_maintenance_identity_missing");
        this.db.exec("COMMIT");
        return { status: "already_enqueued", item: item(existing) };
      }
      this.db.prepare(
        "INSERT INTO mote_memory_maintenance_items(identity,interaction_id,source,conversation_id,turn_id,source_digest,source_revision,scope,generation,state,attempts,queued_at,next_attempt_at,decided_at,memory_id,decision_id,decision_json,detail) VALUES(?,?,?,?,?,?,?,?,?,'deferred',0,?,NULL,NULL,NULL,NULL,NULL,NULL)",
      ).run(identity, input.interaction.interactionId, snapshot.identity.source, snapshot.identity.conversationId, snapshot.identity.turnId, snapshot.sourceDigest, snapshot.sourceRevision, JSON.stringify(snapshot.scope), input.generation, input.queuedAt);
      this.appendReceipt(identity, input.queuedAt, null, "deferred", "trusted_interaction");
      const created = this.row(identity);
      if (created === undefined) throw new Error("mote_memory_maintenance_enqueue_missing");
      this.db.exec("COMMIT");
      return { status: "enqueued", item: item(created) };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  read(identity: string): MoteMemoryMaintenanceItem | null {
    const found = this.row(identity);
    return found === undefined ? null : clone(item(found));
  }

  readByInteraction(interactionId: string): readonly MoteMemoryMaintenanceItem[] {
    return (this.db.prepare("SELECT * FROM mote_memory_maintenance_items WHERE interaction_id=? ORDER BY queued_at, identity").all(interactionId) as Row[]).map((row) => clone(item(row)));
  }

  claimNext(nowIso: string, generation: string): MoteMemoryMaintenanceItem | null {
    instant(nowIso);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const candidate = this.db.prepare(
        "SELECT * FROM mote_memory_maintenance_items WHERE generation=? AND (state='deferred' OR (state='failed_retryable' AND (next_attempt_at IS NULL OR next_attempt_at<=?))) ORDER BY queued_at, identity LIMIT 1",
      ).get(generation, nowIso) as Row | undefined;
      if (candidate === undefined) {
        this.db.exec("ROLLBACK");
        return null;
      }
      const claimedAt = nowIso;
      this.db.prepare("UPDATE mote_memory_maintenance_items SET state='processing', attempts=attempts+1, next_attempt_at=NULL WHERE identity=?")
        .run(candidate.identity);
      this.appendReceipt(candidate.identity, claimedAt, candidate.state, "processing", `attempt:${candidate.attempts + 1}`);
      const updated = this.row(candidate.identity);
      if (updated === undefined) throw new Error("mote_memory_maintenance_claim_missing");
      this.db.exec("COMMIT");
      return clone(item(updated));
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  recoverProcessing(generation: string, nowIso: string): number {
    instant(nowIso);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const rows = this.db.prepare("SELECT identity FROM mote_memory_maintenance_items WHERE generation=? AND state='processing'").all(generation) as Array<{ identity: string }>;
      for (const row of rows) {
        const prior = this.row(row.identity);
        if (prior === undefined) continue;
        this.db.prepare("UPDATE mote_memory_maintenance_items SET state='deferred', next_attempt_at=NULL WHERE identity=?").run(row.identity);
        this.appendReceipt(row.identity, nowIso, prior.state, "deferred", "crash_recovery_resume");
      }
      this.db.exec("COMMIT");
      return rows.length;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  recordDecision(identity: string, decisionId: string, decisionJson: string): MoteMemoryMaintenanceItem {
    if (decisionJson.length > 32_000) throw new Error("mote_memory_maintenance_decision_too_large");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const prior = this.row(identity);
      if (prior === undefined) throw new Error("mote_memory_maintenance_decision_identity_missing");
      if (prior.decision_id !== null || prior.decision_json !== null) {
        if (prior.decision_id !== decisionId || prior.decision_json !== decisionJson) throw new Error("mote_memory_maintenance_decision_conflict");
        this.db.exec("COMMIT");
        return item(prior);
      }
      this.db.prepare("UPDATE mote_memory_maintenance_items SET decision_id=?, decision_json=? WHERE identity=?").run(decisionId, decisionJson, identity);
      this.appendReceipt(identity, new Date().toISOString(), prior.state, prior.state, "decision_persisted:" + decisionId);
      const updated = this.row(identity);
      if (updated === undefined) throw new Error("mote_memory_maintenance_decision_missing");
      this.db.exec("COMMIT");
      return item(updated);
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  settle(
    identity: string,
    nextState: Exclude<MoteMemoryMaintenanceState, "deferred" | "processing">,
    options: { readonly detail?: string; readonly memoryId?: string; readonly nextAttemptAt?: string | null } = {},
  ): MoteMemoryMaintenanceItem {
    const at = new Date().toISOString();
    if (options.nextAttemptAt !== undefined && options.nextAttemptAt !== null) instant(options.nextAttemptAt);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const prior = this.row(identity);
      if (prior === undefined) throw new Error("mote_memory_maintenance_settle_identity_missing");
      const terminal = nextState !== "failed_retryable";
      this.db.prepare("UPDATE mote_memory_maintenance_items SET state=?, next_attempt_at=?, decided_at=?, memory_id=COALESCE(?,memory_id), detail=? WHERE identity=?")
        .run(nextState, options.nextAttemptAt ?? null, terminal ? at : null, options.memoryId ?? null, options.detail?.slice(0, 256) ?? null, identity);
      this.appendReceipt(identity, at, prior.state, nextState, options.detail?.slice(0, 256) ?? null);
      const updated = this.row(identity);
      if (updated === undefined) throw new Error("mote_memory_maintenance_settle_missing");
      this.db.exec("COMMIT");
      return item(updated);
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  reserveCall(identity: string, callId: string, reservedAt: string): void {
    instant(reservedAt);
    this.db.prepare("INSERT INTO mote_memory_maintenance_calls(call_id,identity,reserved_at) VALUES(?,?,?)").run(callId, identity, reservedAt);
  }

  settleCall(callId: string, outcome: string, settledAt: string): void {
    instant(settledAt);
    this.db.prepare("UPDATE mote_memory_maintenance_calls SET settled_at=?, outcome=? WHERE call_id=?").run(settledAt, outcome.slice(0, 128), callId);
  }

  callsReservedSince(sinceIso: string): number {
    instant(sinceIso);
    return (this.db.prepare("SELECT count(*) AS c FROM mote_memory_maintenance_calls WHERE reserved_at>=?").get(sinceIso) as { c: number }).c;
  }

  getMeta(key: string): string | null {
    return (this.db.prepare("SELECT value FROM mote_memory_maintenance_meta WHERE key=?").get(key) as { value: string } | undefined)?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO mote_memory_maintenance_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
  }

  counters(generation: string): Readonly<Record<MoteMemoryMaintenanceState, number>> {
    const result = Object.fromEntries(STATES.map((value) => [value, 0])) as Record<MoteMemoryMaintenanceState, number>;
    for (const row of this.db.prepare("SELECT state,count(*) AS c FROM mote_memory_maintenance_items WHERE generation=? GROUP BY state").all(generation) as Array<{ state: string; c: number }>) {
      result[state(row.state)] = row.c;
    }
    return result;
  }

  close(): void {
    this.db.close();
  }
}
