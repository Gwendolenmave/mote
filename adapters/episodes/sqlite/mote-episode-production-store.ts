import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  canonicalMoteEvidenceJson,
  type MoteEvidenceScope,
} from "../../../core/domain/interaction-evidence.js";
import {
  deriveMoteEpisodeSegmentationOverrideId,
  deriveMoteEpisodeProductionJobIdentity,
  type MoteEpisodeFrontierState,
  type MoteEpisodeProductionEnqueueInput,
  type MoteEpisodeProductionJob,
  type MoteEpisodeProductionState,
  type MoteEpisodeProductionStore,
  type MoteEpisodeSegmentationOverride,
} from "../../../core/services/episode-production.js";

export const MOTE_EPISODE_PRODUCTION_SCHEMA_VERSION = 2 as const;

const STATES: readonly MoteEpisodeProductionState[] = [
  "deferred",
  "processing",
  "declined",
  "published",
  "failed_retryable",
  "failed_terminal",
  "quarantined",
];

const MIGRATION_V1 = [
  "CREATE TABLE IF NOT EXISTS mote_episode_frontier (",
  "  frontier_key TEXT PRIMARY KEY,",
  "  source TEXT NOT NULL,",
  "  conversation_id TEXT NOT NULL,",
  "  scope TEXT NOT NULL,",
  "  last_closed_first_turn_id TEXT,",
  "  last_closed_last_turn_id TEXT,",
  "  open_first_turn_id TEXT,",
  "  open_last_turn_id TEXT,",
  "  updated_at TEXT NOT NULL",
  ");",
  "CREATE TABLE IF NOT EXISTS mote_episode_production_jobs (",
  "  identity TEXT PRIMARY KEY,",
  "  source TEXT NOT NULL,",
  "  conversation_id TEXT NOT NULL,",
  "  first_turn_id TEXT NOT NULL,",
  "  last_turn_id TEXT NOT NULL,",
  "  message_ids TEXT NOT NULL,",
  "  scope TEXT NOT NULL,",
  "  source_hash TEXT NOT NULL,",
  "  source_revision TEXT NOT NULL,",
  "  qualification_digest TEXT NOT NULL,",
  "  started_at TEXT NOT NULL,",
  "  ended_at TEXT NOT NULL,",
  "  generation TEXT NOT NULL,",
  "  state TEXT NOT NULL,",
  "  attempts INTEGER NOT NULL,",
  "  queued_at TEXT NOT NULL,",
  "  next_attempt_at TEXT,",
  "  decided_at TEXT,",
  "  decision_id TEXT,",
  "  summary_json TEXT,",
  "  episode_id TEXT,",
  "  detail TEXT",
  ");",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_mote_episode_production_span",
  "  ON mote_episode_production_jobs(source,conversation_id,first_turn_id,last_turn_id,source_hash,generation);",
  "CREATE INDEX IF NOT EXISTS idx_mote_episode_production_claim",
  "  ON mote_episode_production_jobs(generation,state,next_attempt_at,queued_at);",
  "CREATE TABLE IF NOT EXISTS mote_episode_production_receipts (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  identity TEXT NOT NULL,",
  "  at TEXT NOT NULL,",
  "  from_state TEXT,",
  "  to_state TEXT NOT NULL,",
  "  detail TEXT",
  ");",
  "CREATE TABLE IF NOT EXISTS mote_episode_production_calls (",
  "  call_id TEXT PRIMARY KEY,",
  "  identity TEXT NOT NULL,",
  "  reserved_at TEXT NOT NULL,",
  "  settled_at TEXT,",
  "  outcome TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_episode_production_calls_time",
  "  ON mote_episode_production_calls(reserved_at);",
  "CREATE TABLE IF NOT EXISTS mote_episode_production_meta (",
  "  key TEXT PRIMARY KEY,",
  "  value TEXT NOT NULL",
  ");",
].join("\n");

const MIGRATION_V2 = [
  "CREATE TABLE IF NOT EXISTS mote_episode_segmentation_overrides (",
  "  override_id TEXT PRIMARY KEY,",
  "  source TEXT NOT NULL,",
  "  conversation_id TEXT NOT NULL,",
  "  scope TEXT NOT NULL,",
  "  left_turn_id TEXT NOT NULL,",
  "  right_turn_id TEXT NOT NULL,",
  "  decision TEXT NOT NULL,",
  "  created_at TEXT NOT NULL",
  ");",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_mote_episode_segmentation_override_pair",
  "  ON mote_episode_segmentation_overrides(source,conversation_id,scope,left_turn_id,right_turn_id);",
].join("\n");

type JobRow = {
  identity: string;
  source: string;
  conversation_id: string;
  first_turn_id: string;
  last_turn_id: string;
  message_ids: string;
  scope: string;
  source_hash: string;
  source_revision: string;
  qualification_digest: string;
  started_at: string;
  ended_at: string;
  generation: string;
  state: string;
  attempts: number;
  queued_at: string;
  next_attempt_at: string | null;
  decided_at: string | null;
  decision_id: string | null;
  summary_json: string | null;
  episode_id: string | null;
  detail: string | null;
};

type FrontierRow = {
  frontier_key: string;
  source: string;
  conversation_id: string;
  scope: string;
  last_closed_first_turn_id: string | null;
  last_closed_last_turn_id: string | null;
  open_first_turn_id: string | null;
  open_last_turn_id: string | null;
  updated_at: string;
};

type OverrideRow = {
  override_id: string;
  source: string;
  conversation_id: string;
  scope: string;
  left_turn_id: string;
  right_turn_id: string;
  decision: string;
  created_at: string;
};

function checksum(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function instant(value: string): void {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) throw new Error("mote_episode_production_time_invalid");
}

function scope(value: string): MoteEvidenceScope {
  const parsed = JSON.parse(value) as MoteEvidenceScope;
  if (parsed.kind === "global") return { kind: "global" };
  if ((parsed.kind === "project" || parsed.kind === "domain") && typeof parsed.id === "string" && parsed.id.length > 0) return { kind: parsed.kind, id: parsed.id };
  throw new Error("mote_episode_production_scope_invalid");
}

function state(value: string): MoteEpisodeProductionState {
  if ((STATES as readonly string[]).includes(value)) return value as MoteEpisodeProductionState;
  throw new Error("mote_episode_production_state_invalid");
}

function job(row: JobRow): MoteEpisodeProductionJob {
  instant(row.started_at);
  instant(row.ended_at);
  instant(row.queued_at);
  if (row.next_attempt_at !== null) instant(row.next_attempt_at);
  if (row.decided_at !== null) instant(row.decided_at);
  const messageIds = JSON.parse(row.message_ids) as unknown;
  if (!Array.isArray(messageIds) || !messageIds.every((value) => typeof value === "string")) throw new Error("mote_episode_production_message_ids_invalid");
  return {
    identity: row.identity,
    source: row.source,
    conversationId: row.conversation_id,
    firstTurnId: row.first_turn_id,
    lastTurnId: row.last_turn_id,
    messageIds,
    scope: scope(row.scope),
    sourceHash: row.source_hash,
    sourceRevision: row.source_revision,
    qualificationDigest: row.qualification_digest,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    generation: row.generation,
    state: state(row.state),
    attempts: row.attempts,
    queuedAt: row.queued_at,
    nextAttemptAt: row.next_attempt_at,
    decidedAt: row.decided_at,
    decisionId: row.decision_id,
    summaryJson: row.summary_json,
    episodeId: row.episode_id,
    detail: row.detail,
  };
}

function frontier(row: FrontierRow): MoteEpisodeFrontierState {
  instant(row.updated_at);
  return {
    key: row.frontier_key,
    source: row.source,
    conversationId: row.conversation_id,
    scope: scope(row.scope),
    lastClosedFirstTurnId: row.last_closed_first_turn_id,
    lastClosedLastTurnId: row.last_closed_last_turn_id,
    openFirstTurnId: row.open_first_turn_id,
    openLastTurnId: row.open_last_turn_id,
    updatedAt: row.updated_at,
  };
}

function override(row: OverrideRow): MoteEpisodeSegmentationOverride {
  instant(row.created_at);
  if (row.decision !== "split" && row.decision !== "merge") throw new Error("mote_episode_segmentation_override_invalid");
  return {
    overrideId: row.override_id,
    source: row.source,
    conversationId: row.conversation_id,
    scope: scope(row.scope),
    leftTurnId: row.left_turn_id,
    rightTurnId: row.right_turn_id,
    decision: row.decision,
    createdAt: row.created_at,
  };
}

export class SqliteMoteEpisodeProductionStore implements MoteEpisodeProductionStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") {
      this.db.exec("PRAGMA journal_mode=WAL");
      const integrity = this.db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") throw new Error("mote_episode_production_integrity_failed");
    }
    this.migrate();
  }

  private migrate(): void {
    this.db.exec("CREATE TABLE IF NOT EXISTS mote_episode_production_migrations (version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL, checksum TEXT NOT NULL)");
    const row = this.db.prepare("SELECT COALESCE(MAX(version),0) AS version FROM mote_episode_production_migrations").get() as { version: number };
    if (row.version > MOTE_EPISODE_PRODUCTION_SCHEMA_VERSION) throw new Error("mote_episode_production_schema_too_new");
    if (row.version === MOTE_EPISODE_PRODUCTION_SCHEMA_VERSION) return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      let version = row.version;
      if (version < 1) {
        this.db.exec(MIGRATION_V1);
        this.db.prepare("INSERT INTO mote_episode_production_migrations(version,description,applied_at,checksum) VALUES(?,?,?,?)")
          .run(1, "provider-neutral frontier and automatic Episode summary jobs", new Date().toISOString(), checksum(MIGRATION_V1));
        version = 1;
      }
      if (version < 2) {
        this.db.exec(MIGRATION_V2);
        this.db.prepare("INSERT INTO mote_episode_production_migrations(version,description,applied_at,checksum) VALUES(?,?,?,?)")
          .run(2, "generic owner-controlled segmentation overrides", new Date().toISOString(), checksum(MIGRATION_V2));
      }
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private readJobRow(identity: string): JobRow | undefined {
    return this.db.prepare("SELECT * FROM mote_episode_production_jobs WHERE identity=?").get(identity) as JobRow | undefined;
  }

  private receipt(identity: string, at: string, fromState: string | null, toState: string, detail: string | null): void {
    this.db.prepare("INSERT INTO mote_episode_production_receipts(identity,at,from_state,to_state,detail) VALUES(?,?,?,?,?)").run(identity, at, fromState, toState, detail);
  }

  readFrontier(key: string): MoteEpisodeFrontierState | null {
    const row = this.db.prepare("SELECT * FROM mote_episode_frontier WHERE frontier_key=?").get(key) as FrontierRow | undefined;
    return row === undefined ? null : frontier(row);
  }

  writeFrontier(value: MoteEpisodeFrontierState): void {
    instant(value.updatedAt);
    this.db.prepare(
      "INSERT INTO mote_episode_frontier(frontier_key,source,conversation_id,scope,last_closed_first_turn_id,last_closed_last_turn_id,open_first_turn_id,open_last_turn_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(frontier_key) DO UPDATE SET source=excluded.source,conversation_id=excluded.conversation_id,scope=excluded.scope,last_closed_first_turn_id=excluded.last_closed_first_turn_id,last_closed_last_turn_id=excluded.last_closed_last_turn_id,open_first_turn_id=excluded.open_first_turn_id,open_last_turn_id=excluded.open_last_turn_id,updated_at=excluded.updated_at",
    ).run(value.key, value.source, value.conversationId, JSON.stringify(value.scope), value.lastClosedFirstTurnId, value.lastClosedLastTurnId, value.openFirstTurnId, value.openLastTurnId, value.updatedAt);
  }

  enqueue(input: MoteEpisodeProductionEnqueueInput): { readonly status: "enqueued" | "already_enqueued"; readonly job: MoteEpisodeProductionJob } {
    const value = input.job;
    const identity = deriveMoteEpisodeProductionJobIdentity(value);
    instant(value.startedAt);
    instant(value.endedAt);
    instant(value.queuedAt);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const prior = this.readJobRow(identity);
      if (prior !== undefined) {
        const priorJob = job(prior);
        if (priorJob.sourceHash !== value.sourceHash || priorJob.generation !== value.generation || canonicalMoteEvidenceJson(priorJob.messageIds) !== canonicalMoteEvidenceJson(value.messageIds)) throw new Error("mote_episode_production_identity_conflict");
        this.db.exec("COMMIT");
        return { status: "already_enqueued", job: priorJob };
      }
      this.db.prepare("INSERT INTO mote_episode_production_jobs(identity,source,conversation_id,first_turn_id,last_turn_id,message_ids,scope,source_hash,source_revision,qualification_digest,started_at,ended_at,generation,state,attempts,queued_at,next_attempt_at,decided_at,decision_id,summary_json,episode_id,detail) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'deferred',0,?,NULL,NULL,NULL,NULL,NULL,NULL)")
        .run(identity, value.source, value.conversationId, value.firstTurnId, value.lastTurnId, JSON.stringify(value.messageIds), JSON.stringify(value.scope), value.sourceHash, value.sourceRevision, value.qualificationDigest, value.startedAt, value.endedAt, value.generation, value.queuedAt);
      this.receipt(identity, value.queuedAt, null, "deferred", "frontier_closed");
      const created = this.readJobRow(identity);
      if (created === undefined) throw new Error("mote_episode_production_enqueue_missing");
      this.db.exec("COMMIT");
      return { status: "enqueued", job: job(created) };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  readJob(identity: string): MoteEpisodeProductionJob | null {
    const row = this.readJobRow(identity);
    return row === undefined ? null : job(row);
  }

  claimNext(nowIso: string, generation: string): MoteEpisodeProductionJob | null {
    instant(nowIso);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db.prepare("SELECT * FROM mote_episode_production_jobs WHERE generation=? AND (state='deferred' OR (state='failed_retryable' AND (next_attempt_at IS NULL OR next_attempt_at<=?))) ORDER BY queued_at,identity LIMIT 1").get(generation, nowIso) as JobRow | undefined;
      if (row === undefined) {
        this.db.exec("ROLLBACK");
        return null;
      }
      this.db.prepare("UPDATE mote_episode_production_jobs SET state='processing',attempts=attempts+1,next_attempt_at=NULL WHERE identity=?").run(row.identity);
      this.receipt(row.identity, nowIso, row.state, "processing", `attempt:${row.attempts + 1}`);
      const updated = this.readJobRow(row.identity);
      if (updated === undefined) throw new Error("mote_episode_production_claim_missing");
      this.db.exec("COMMIT");
      return job(updated);
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  recoverProcessing(generation: string, nowIso: string): number {
    instant(nowIso);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const rows = this.db.prepare("SELECT identity FROM mote_episode_production_jobs WHERE generation=? AND state='processing'").all(generation) as Array<{ identity: string }>;
      for (const row of rows) {
        const prior = this.readJobRow(row.identity);
        if (prior === undefined) continue;
        this.db.prepare("UPDATE mote_episode_production_jobs SET state='deferred',next_attempt_at=NULL WHERE identity=?").run(row.identity);
        this.receipt(row.identity, nowIso, prior.state, "deferred", "crash_recovery_resume");
      }
      this.db.exec("COMMIT");
      return rows.length;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  recordSummary(identity: string, decisionId: string, summaryJson: string): MoteEpisodeProductionJob {
    if (summaryJson.length > 32_000) throw new Error("mote_episode_production_summary_too_large");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const prior = this.readJobRow(identity);
      if (prior === undefined) throw new Error("mote_episode_production_summary_identity_missing");
      if (prior.decision_id !== null || prior.summary_json !== null) {
        if (prior.decision_id !== decisionId || prior.summary_json !== summaryJson) throw new Error("mote_episode_production_summary_conflict");
        this.db.exec("COMMIT");
        return job(prior);
      }
      this.db.prepare("UPDATE mote_episode_production_jobs SET decision_id=?,summary_json=? WHERE identity=?").run(decisionId, summaryJson, identity);
      this.receipt(identity, new Date().toISOString(), prior.state, prior.state, "summary_persisted:" + decisionId);
      const updated = this.readJobRow(identity);
      if (updated === undefined) throw new Error("mote_episode_production_summary_missing");
      this.db.exec("COMMIT");
      return job(updated);
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  settle(identity: string, nextState: Exclude<MoteEpisodeProductionState, "deferred" | "processing">, options: { readonly detail?: string; readonly episodeId?: string; readonly nextAttemptAt?: string | null } = {}): MoteEpisodeProductionJob {
    const at = new Date().toISOString();
    if (options.nextAttemptAt !== undefined && options.nextAttemptAt !== null) instant(options.nextAttemptAt);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const prior = this.readJobRow(identity);
      if (prior === undefined) throw new Error("mote_episode_production_settle_identity_missing");
      const terminal = nextState !== "failed_retryable";
      this.db.prepare("UPDATE mote_episode_production_jobs SET state=?,next_attempt_at=?,decided_at=?,episode_id=COALESCE(?,episode_id),detail=? WHERE identity=?").run(nextState, options.nextAttemptAt ?? null, terminal ? at : null, options.episodeId ?? null, options.detail?.slice(0, 256) ?? null, identity);
      this.receipt(identity, at, prior.state, nextState, options.detail?.slice(0, 256) ?? null);
      const updated = this.readJobRow(identity);
      if (updated === undefined) throw new Error("mote_episode_production_settle_missing");
      this.db.exec("COMMIT");
      return job(updated);
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  reserveCall(identity: string, callId: string, reservedAt: string): void {
    instant(reservedAt);
    this.db.prepare("INSERT INTO mote_episode_production_calls(call_id,identity,reserved_at) VALUES(?,?,?)").run(callId, identity, reservedAt);
  }

  settleCall(callId: string, outcome: string, settledAt: string): void {
    instant(settledAt);
    this.db.prepare("UPDATE mote_episode_production_calls SET settled_at=?,outcome=? WHERE call_id=?").run(settledAt, outcome.slice(0, 128), callId);
  }

  callsReservedSince(sinceIso: string): number {
    instant(sinceIso);
    return (this.db.prepare("SELECT count(*) AS c FROM mote_episode_production_calls WHERE reserved_at>=?").get(sinceIso) as { c: number }).c;
  }

  getMeta(key: string): string | null {
    return (this.db.prepare("SELECT value FROM mote_episode_production_meta WHERE key=?").get(key) as { value: string } | undefined)?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO mote_episode_production_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
  }

  counters(generation: string): Readonly<Record<MoteEpisodeProductionState, number>> {
    const result = Object.fromEntries(STATES.map((value) => [value, 0])) as Record<MoteEpisodeProductionState, number>;
    for (const row of this.db.prepare("SELECT state,count(*) AS c FROM mote_episode_production_jobs WHERE generation=? GROUP BY state").all(generation) as Array<{ state: string; c: number }>) result[state(row.state)] = row.c;
    return result;
  }

  readSegmentationOverrides(source: string, conversationId: string, value: MoteEvidenceScope): readonly MoteEpisodeSegmentationOverride[] {
    const scopeJson = JSON.stringify(value);
    const rows = this.db.prepare(
      "SELECT * FROM mote_episode_segmentation_overrides WHERE source=? AND conversation_id=? AND scope=? ORDER BY created_at,override_id",
    ).all(source, conversationId, scopeJson) as OverrideRow[];
    return rows.map(override);
  }

  appendSegmentationOverride(value: MoteEpisodeSegmentationOverride): { readonly status: "appended" | "already_appended" } {
    instant(value.createdAt);
    const expectedId = deriveMoteEpisodeSegmentationOverrideId({
      source: value.source,
      conversationId: value.conversationId,
      scope: value.scope,
      leftTurnId: value.leftTurnId,
      rightTurnId: value.rightTurnId,
      decision: value.decision,
      createdAt: value.createdAt,
    });
    if (expectedId !== value.overrideId) throw new Error("mote_episode_segmentation_override_identity_invalid");
    const prior = this.db.prepare(
      "SELECT * FROM mote_episode_segmentation_overrides WHERE source=? AND conversation_id=? AND scope=? AND left_turn_id=? AND right_turn_id=?",
    ).get(value.source, value.conversationId, JSON.stringify(value.scope), value.leftTurnId, value.rightTurnId) as OverrideRow | undefined;
    if (prior !== undefined) {
      const existing = override(prior);
      if (existing.decision !== value.decision || existing.overrideId !== value.overrideId) throw new Error("mote_episode_segmentation_override_conflict");
      return { status: "already_appended" };
    }
    this.db.prepare(
      "INSERT INTO mote_episode_segmentation_overrides(override_id,source,conversation_id,scope,left_turn_id,right_turn_id,decision,created_at) VALUES(?,?,?,?,?,?,?,?)",
    ).run(value.overrideId, value.source, value.conversationId, JSON.stringify(value.scope), value.leftTurnId, value.rightTurnId, value.decision, value.createdAt);
    return { status: "appended" };
  }

  close(): void {
    this.db.close();
  }
}
