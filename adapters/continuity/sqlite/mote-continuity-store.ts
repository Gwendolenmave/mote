import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  foldAgentActivityLifecycle,
  normalizeAgentActivityRecord,
  type AgentActivityLifecycleEnvelope,
  type AgentActivityLifecycleState,
  type AgentActivityRecord,
} from "../../../core/domain/agent-activity.js";
import {
  buildDailyJournalEntry,
  type DailyJournalEntry,
} from "../../../core/domain/daily-journal.js";
import { buildMoteContinuityProjectionEntry, type MoteContinuityProjectionEntry } from "../../../core/domain/continuity-projection.js";

export const MOTE_CONTINUITY_SQLITE_SCHEMA_VERSION = 4 as const;

export type MoteContinuityAppendOutcome =
  | { readonly status: "appended" }
  | { readonly status: "already_appended" }
  | { readonly status: "rejected"; readonly reason: string };

export interface MoteContinuityBackupReport {
  readonly path: string;
  readonly integrity: "ok";
  readonly schemaVersion: number;
}

export interface MoteActivityView {
  readonly record: AgentActivityRecord;
  readonly lifecycle: AgentActivityLifecycleState;
}

const MIGRATION_V1 = [
  "CREATE TABLE IF NOT EXISTS mote_agent_activities (",
  "  activity_id TEXT PRIMARY KEY,",
  "  occurred_at TEXT NOT NULL,",
  "  agent_id TEXT NOT NULL,",
  "  kind TEXT NOT NULL,",
  "  payload TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_agent_activities_time",
  "  ON mote_agent_activities(occurred_at, activity_id);",
  "CREATE TABLE IF NOT EXISTS mote_daily_journals (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  journal_key TEXT NOT NULL,",
  "  body_sha256 TEXT NOT NULL,",
  "  window_end TEXT NOT NULL,",
  "  payload TEXT NOT NULL,",
  "  UNIQUE(journal_key, body_sha256)",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_daily_journals_window",
  "  ON mote_daily_journals(window_end, seq);",
].join("\n");

const MIGRATION_V2 = [
  "CREATE TABLE IF NOT EXISTS mote_activity_lifecycle_events (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  event_id TEXT NOT NULL UNIQUE,",
  "  occurred_at TEXT NOT NULL,",
  "  activity_id TEXT NOT NULL,",
  "  type TEXT NOT NULL,",
  "  payload TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_activity_lifecycle_activity",
  "  ON mote_activity_lifecycle_events(activity_id, seq);",
].join("\n");

const MIGRATION_V3 = "CREATE TABLE IF NOT EXISTS mote_continuity_projections (" +
  "projection_key TEXT PRIMARY KEY,revision INTEGER NOT NULL,window_start TEXT NOT NULL,window_end TEXT NOT NULL," +
  "scope TEXT NOT NULL,body TEXT NOT NULL,body_sha256 TEXT NOT NULL,source_manifest TEXT NOT NULL," +
  "source_fingerprint TEXT NOT NULL,prompt_sha256 TEXT NOT NULL,model_identity TEXT NOT NULL)";

const MIGRATION_V4 = [
  "DROP INDEX IF EXISTS idx_mote_daily_journals_window;",
  "ALTER TABLE mote_daily_journals RENAME TO mote_daily_journals_v3;",
  "CREATE TABLE mote_daily_journals (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  journal_key TEXT NOT NULL,",
  "  entry_sha256 TEXT NOT NULL,",
  "  body_sha256 TEXT NOT NULL,",
  "  window_end TEXT NOT NULL,",
  "  payload TEXT NOT NULL,",
  "  UNIQUE(journal_key, entry_sha256)",
  ");",
  "CREATE INDEX idx_mote_daily_journals_window",
  "  ON mote_daily_journals(window_end, seq);",
].join("\n");

function checksum(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record).sort().map((key) => [key, stable(record[key])]),
    );
  }
  return value;
}

function canonical(value: unknown): string {
  return JSON.stringify(stable(value));
}

export function moteDailyJournalKey(
  entry: Pick<DailyJournalEntry, "target" | "scope">,
): string {
  return "journal-" +
    createHash("sha256")
      .update(JSON.stringify({
        date: entry.target.date,
        timezone: entry.target.timezone,
        windowStart: entry.target.windowStart,
        windowEnd: entry.target.windowEnd,
        scope: entry.scope ?? { kind: "global" },
      }), "utf8")
      .digest("hex");
}

function normalizedJournal(entry: DailyJournalEntry): DailyJournalEntry {
  return buildDailyJournalEntry({
    target: entry.target,
    ...(entry.scope === undefined ? {} : { scope: entry.scope }),
    body: entry.body,
    sourceManifest: entry.sourceManifest,
    coverage: entry.coverage,
    ...(entry.evidenceAudit === undefined
      ? {}
      : { evidenceAudit: entry.evidenceAudit }),
    promptSha256: entry.promptSha256,
    modelIdentity: entry.modelIdentity,
  });
}

export class SqliteMoteContinuityStore {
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
      this.db.exec("PRAGMA journal_mode=WAL");
      const integrity = this.db
        .prepare("PRAGMA integrity_check")
        .get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") {
        this.db.close();
        throw new Error(
          "mote continuity database failed integrity check: " +
            integrity.integrity_check,
        );
      }
    }
    this.migrate();
  }

  private migrate(): void {
    const table = this.db
      .prepare(
        "SELECT name FROM sqlite_master " +
          "WHERE type='table' AND name='mote_continuity_migration_ledger'",
      )
      .get() as { name: string } | undefined;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (table === undefined) {
        this.db.exec(
          "CREATE TABLE mote_continuity_migration_ledger (" +
            "version INTEGER PRIMARY KEY, description TEXT NOT NULL, " +
            "applied_at TEXT NOT NULL, checksum TEXT NOT NULL)",
        );
        this.db.exec(MIGRATION_V1);
        this.db.prepare(
          "INSERT INTO mote_continuity_migration_ledger " +
            "(version,description,applied_at,checksum) VALUES (?,?,?,?)",
        ).run(
          1,
          "initial append-only Mote continuity store",
          new Date().toISOString(),
          checksum(MIGRATION_V1),
        );
      }

      let version = Number(
        (
          this.db
            .prepare(
              "SELECT COALESCE(MAX(version),0) AS version " +
                "FROM mote_continuity_migration_ledger",
            )
            .get() as { version: number }
        ).version,
      );

      if (version === 1) {
        this.db.exec(MIGRATION_V2);
        this.db.prepare(
          "INSERT INTO mote_continuity_migration_ledger " +
            "(version,description,applied_at,checksum) VALUES (?,?,?,?)",
        ).run(
          2,
          "append-only Activity terminal and owner visibility lifecycle",
          new Date().toISOString(),
          checksum(MIGRATION_V2),
        );
        version = 2;
      }

      if (version === 2) {
        this.db.exec(MIGRATION_V3);
        this.db.prepare(
          "INSERT INTO mote_continuity_migration_ledger " +
            "(version,description,applied_at,checksum) VALUES (?,?,?,?)",
        ).run(
          3,
          "derived long-horizon continuity projection",
          new Date().toISOString(),
          checksum(MIGRATION_V3),
        );
        version = 3;
      }

      if (version === 3) {
        const legacyRows = this.db.prepare(
          "SELECT seq,journal_key,body_sha256,window_end,payload " +
            "FROM mote_daily_journals ORDER BY seq",
        ).all() as Array<{
          seq: number;
          journal_key: string;
          body_sha256: string;
          window_end: string;
          payload: string;
        }>;
        this.db.exec(MIGRATION_V4);
        const insertJournal = this.db.prepare(
          "INSERT INTO mote_daily_journals " +
            "(seq,journal_key,entry_sha256,body_sha256,window_end,payload) " +
            "VALUES (?,?,?,?,?,?)",
        );
        for (const row of legacyRows) {
          const normalized = normalizedJournal(
            JSON.parse(row.payload) as DailyJournalEntry,
          );
          const payload = JSON.stringify(normalized);
          insertJournal.run(
            row.seq,
            row.journal_key,
            checksum(canonical(normalized)),
            normalized.bodySha256,
            normalized.target.windowEnd,
            payload,
          );
        }
        this.db.exec("DROP TABLE mote_daily_journals_v3");
        this.db.prepare(
          "INSERT INTO mote_continuity_migration_ledger " +
            "(version,description,applied_at,checksum) VALUES (?,?,?,?)",
        ).run(
          4,
          "Journal provenance-aware version identity",
          new Date().toISOString(),
          checksum(MIGRATION_V4),
        );
        version = 4;
      }

      if (version !== MOTE_CONTINUITY_SQLITE_SCHEMA_VERSION) {
        throw new Error("mote_continuity_schema_invalid");
      }
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
    this.validateExistingSchema();
  }

  private validateExistingSchema(): void {
    const table = this.db
      .prepare(
        "SELECT name FROM sqlite_master " +
          "WHERE type='table' AND name='mote_continuity_migration_ledger'",
      )
      .get() as { name: string } | undefined;
    if (table === undefined) {
      throw new Error("mote_continuity_schema_invalid");
    }
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(version),0) AS version " +
          "FROM mote_continuity_migration_ledger",
      )
      .get() as { version: number };
    if (
      row.version !== MOTE_CONTINUITY_SQLITE_SCHEMA_VERSION &&
      !(this.readOnly && row.version >= 1 && row.version < MOTE_CONTINUITY_SQLITE_SCHEMA_VERSION)
    ) {
      throw new Error("mote_continuity_schema_invalid");
    }
  }

  get schemaVersion(): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(version),0) AS version " +
          "FROM mote_continuity_migration_ledger",
      )
      .get() as { version: number };
    return row.version;
  }

  appendActivity(record: AgentActivityRecord): MoteContinuityAppendOutcome {
    if (this.readOnly) throw new Error("mote_continuity_store_read_only");
    const normalized = normalizeAgentActivityRecord(record);
    const payload = JSON.stringify(normalized);
    const existing = this.db
      .prepare(
        "SELECT payload FROM mote_agent_activities WHERE activity_id=?",
      )
      .get(normalized.identity.activityId) as { payload: string } | undefined;
    if (existing !== undefined) {
      return canonical(JSON.parse(existing.payload)) === canonical(normalized)
        ? { status: "already_appended" }
        : {
            status: "rejected",
            reason: "mote_activity_id_payload_conflict",
          };
    }
    this.db.prepare(
      "INSERT INTO mote_agent_activities " +
        "(activity_id,occurred_at,agent_id,kind,payload) VALUES (?,?,?,?,?)",
    ).run(
      normalized.identity.activityId,
      normalized.occurredAt,
      normalized.identity.agentId,
      normalized.kind,
      payload,
    );
    return { status: "appended" };
  }

  private lifecycleEvents(): readonly AgentActivityLifecycleEnvelope[] {
    if (this.schemaVersion < 2) return [];
    return (
      this.db.prepare(
        "SELECT payload FROM mote_activity_lifecycle_events ORDER BY seq",
      ).all() as Array<{ payload: string }>
    ).map((row) =>
      JSON.parse(row.payload) as AgentActivityLifecycleEnvelope
    );
  }

  appendActivityLifecycle(
    events: readonly AgentActivityLifecycleEnvelope[],
  ): MoteContinuityAppendOutcome {
    if (this.readOnly) throw new Error("mote_continuity_store_read_only");
    if (events.length === 0) return { status: "appended" };
    if (this.schemaVersion < 2) {
      throw new Error("mote_activity_lifecycle_schema_unavailable");
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existingRows = this.db.prepare(
        "SELECT event_id,payload FROM mote_activity_lifecycle_events",
      ).all() as Array<{ event_id: string; payload: string }>;
      const existing = new Map(
        existingRows.map((row) => [row.event_id, row.payload]),
      );
      let matching = 0;
      for (const event of events) {
        const prior = existing.get(event.eventId);
        if (prior === undefined) continue;
        matching += 1;
        if (canonical(JSON.parse(prior)) !== canonical(event)) {
          this.db.exec("ROLLBACK");
          return {
            status: "rejected",
            reason:
              "mote_activity_lifecycle_event_id_payload_conflict:" +
              event.eventId,
          };
        }
      }
      if (matching === events.length) {
        this.db.exec("COMMIT");
        return { status: "already_appended" };
      }
      if (matching > 0) {
        this.db.exec("ROLLBACK");
        return {
          status: "rejected",
          reason: "mote_activity_lifecycle_partial_idempotency_set",
        };
      }

      const activityIds = new Set(
        (
          this.db.prepare(
            "SELECT activity_id FROM mote_agent_activities",
          ).all() as Array<{ activity_id: string }>
        ).map((row) => row.activity_id),
      );
      try {
        foldAgentActivityLifecycle(
          activityIds,
          [...this.lifecycleEvents(), ...events],
        );
      } catch (error) {
        this.db.exec("ROLLBACK");
        return {
          status: "rejected",
          reason:
            error instanceof Error
              ? error.message
              : "mote_activity_lifecycle_invalid",
        };
      }

      const insert = this.db.prepare(
        "INSERT INTO mote_activity_lifecycle_events " +
          "(event_id,occurred_at,activity_id,type,payload) VALUES (?,?,?,?,?)",
      );
      for (const event of events) {
        insert.run(
          event.eventId,
          event.occurredAt,
          event.event.activityId,
          event.event.type,
          JSON.stringify(event),
        );
      }
      this.db.exec("COMMIT");
      return { status: "appended" };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private lifecycleMap(): ReadonlyMap<
    string,
    AgentActivityLifecycleState
  > {
    const activityIds = new Set(
      (
        this.db.prepare(
          "SELECT activity_id FROM mote_agent_activities",
        ).all() as Array<{ activity_id: string }>
      ).map((row) => row.activity_id),
    );
    return foldAgentActivityLifecycle(
      activityIds,
      this.lifecycleEvents(),
    );
  }

  readActivityLifecycle(
    activityId: string,
  ): AgentActivityLifecycleState | null {
    const exists = this.db.prepare(
      "SELECT activity_id FROM mote_agent_activities WHERE activity_id=?",
    ).get(activityId) as { activity_id: string } | undefined;
    if (exists === undefined) return null;
    return this.lifecycleMap().get(activityId) ?? {
      activityId,
      terminal: null,
      hidden: false,
      history: [],
    };
  }

  readAllActivityViews(input: {
    readonly agentId?: string;
    readonly includeHidden?: boolean;
  } = {}): readonly MoteActivityView[] {
    const rows = input.agentId === undefined
      ? this.db.prepare(
          "SELECT payload FROM mote_agent_activities " +
            "ORDER BY occurred_at DESC,activity_id",
        ).all()
      : this.db.prepare(
          "SELECT payload FROM mote_agent_activities WHERE agent_id=? " +
            "ORDER BY occurred_at DESC,activity_id",
        ).all(input.agentId);
    const lifecycle = this.lifecycleMap();
    const views: MoteActivityView[] = [];
    for (const row of rows as Array<{ payload: string }>) {
      const record = normalizeAgentActivityRecord(
        JSON.parse(row.payload) as AgentActivityRecord,
      );
      const state = lifecycle.get(record.identity.activityId) ?? {
        activityId: record.identity.activityId,
        terminal: null,
        hidden: false,
        history: [],
      };
      if (state.hidden && input.includeHidden !== true) continue;
      views.push({
        record,
        lifecycle: {
          ...state,
          history: state.history.map((event) => structuredClone(event)),
        },
      });
    }
    return views;
  }

  readActivityViews(input: {
    readonly limit?: number;
    readonly agentId?: string;
    readonly includeHidden?: boolean;
  } = {}): readonly MoteActivityView[] {
    const limit = input.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > 500) {
      throw new Error("mote_activity_limit_invalid");
    }
    return this.readAllActivityViews(input).slice(0, limit);
  }

  readActivities(input: {
    readonly limit?: number;
    readonly agentId?: string;
    readonly includeHidden?: boolean;
  } = {}): readonly AgentActivityRecord[] {
    return this.readActivityViews(input).map((view) => view.record);
  }

  appendJournal(entry: DailyJournalEntry): MoteContinuityAppendOutcome {
    if (this.readOnly) throw new Error("mote_continuity_store_read_only");
    const normalized = normalizedJournal(entry);
    const key = moteDailyJournalKey(normalized);
    const payload = JSON.stringify(normalized);
    const entrySha256 = checksum(canonical(normalized));
    const existing = this.db
      .prepare(
        "SELECT payload FROM mote_daily_journals " +
          "WHERE journal_key=? AND entry_sha256=?",
      )
      .get(key, entrySha256) as { payload: string } | undefined;
    if (existing !== undefined) {
      return canonical(JSON.parse(existing.payload)) === canonical(normalized)
        ? { status: "already_appended" }
        : {
            status: "rejected",
            reason: "mote_journal_identity_payload_conflict",
          };
    }
    this.db.prepare(
      "INSERT INTO mote_daily_journals " +
        "(journal_key,entry_sha256,body_sha256,window_end,payload) " +
        "VALUES (?,?,?,?,?)",
    ).run(
      key,
      entrySha256,
      normalized.bodySha256,
      normalized.target.windowEnd,
      payload,
    );
    return { status: "appended" };
  }

  readLatestJournals(limit = 7): readonly DailyJournalEntry[] {
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > 365) {
      throw new Error("mote_journal_limit_invalid");
    }
    const rows = this.db.prepare(
      "SELECT seq,journal_key,payload FROM mote_daily_journals " +
        "ORDER BY seq DESC",
    ).all() as Array<{
      seq: number;
      journal_key: string;
      payload: string;
    }>;
    const seen = new Set<string>();
    const entries: DailyJournalEntry[] = [];
    for (const row of rows) {
      if (seen.has(row.journal_key)) continue;
      seen.add(row.journal_key);
      entries.push(
        normalizedJournal(JSON.parse(row.payload) as DailyJournalEntry),
      );
      if (entries.length >= limit) break;
    }
    return entries;
  }

  appendContinuityProjection(
    entry: MoteContinuityProjectionEntry,
    expectedRevision: number | null,
  ): MoteContinuityAppendOutcome {
    if (this.readOnly) throw new Error("mote_continuity_store_read_only");
    const normalized = buildMoteContinuityProjectionEntry(entry);
    const prior = this.db.prepare("SELECT * FROM mote_continuity_projections WHERE projection_key=?").get(normalized.key) as Record<string, unknown> | undefined;
    const currentRevision = prior === undefined ? null : Number(prior["revision"]);
    if (expectedRevision !== currentRevision) return { status: "rejected", reason: "mote_continuity_projection_precondition_conflict" };
    if (prior !== undefined && canonical(JSON.parse(String(prior["source_manifest"]))) === canonical(normalized.sourceManifest) && String(prior["body_sha256"]) === normalized.bodySha256 && String(prior["source_fingerprint"]) === normalized.sourceFingerprint) {
      return { status: "already_appended" };
    }
    const next = currentRevision === null ? normalized.revision : normalized.revision;
    this.db.prepare("INSERT INTO mote_continuity_projections(projection_key,revision,window_start,window_end,scope,body,body_sha256,source_manifest,source_fingerprint,prompt_sha256,model_identity) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(projection_key) DO UPDATE SET revision=excluded.revision,window_start=excluded.window_start,window_end=excluded.window_end,scope=excluded.scope,body=excluded.body,body_sha256=excluded.body_sha256,source_manifest=excluded.source_manifest,source_fingerprint=excluded.source_fingerprint,prompt_sha256=excluded.prompt_sha256,model_identity=excluded.model_identity")
      .run(normalized.key, next, normalized.windowStart, normalized.windowEnd, normalized.scope, normalized.body, normalized.bodySha256, JSON.stringify(normalized.sourceManifest), normalized.sourceFingerprint, normalized.promptSha256, normalized.modelIdentity);
    return { status: "appended" };
  }

  readContinuityProjections(limit = 31): readonly MoteContinuityProjectionEntry[] {
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > 365) throw new Error("mote_continuity_projection_limit_invalid");
    const rows = this.db.prepare("SELECT * FROM mote_continuity_projections ORDER BY window_end DESC,projection_key LIMIT ?").all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => buildMoteContinuityProjectionEntry({
      key: String(row["projection_key"]), revision: Number(row["revision"]), windowStart: String(row["window_start"]), windowEnd: String(row["window_end"]), scope: String(row["scope"]), body: String(row["body"]), sourceManifest: JSON.parse(String(row["source_manifest"])), sourceFingerprint: String(row["source_fingerprint"]), promptSha256: String(row["prompt_sha256"]), modelIdentity: String(row["model_identity"]),
    }));
  }

  authorityDigest(): string {
    const activities = this.db.prepare(
      "SELECT activity_id,occurred_at,agent_id,kind,payload " +
        "FROM mote_agent_activities ORDER BY activity_id",
    ).all();
    const journals = this.db.prepare(
      "SELECT seq,journal_key,body_sha256,window_end,payload " +
        "FROM mote_daily_journals ORDER BY seq",
    ).all();
    const lifecycle = this.schemaVersion < 2
      ? []
      : this.db.prepare(
          "SELECT seq,event_id,occurred_at,activity_id,type,payload " +
            "FROM mote_activity_lifecycle_events ORDER BY seq",
        ).all();
    const projections = this.schemaVersion < 3 ? [] : this.db.prepare("SELECT projection_key,revision,window_start,window_end,scope,body,body_sha256,source_manifest,source_fingerprint,prompt_sha256,model_identity FROM mote_continuity_projections ORDER BY projection_key").all();
    return createHash("sha256")
      .update(JSON.stringify({ activities, journals, lifecycle, projections }), "utf8")
      .digest("hex");
  }

  backupTo(destinationPath: string): MoteContinuityBackupReport {
    if (this.readOnly) throw new Error("mote_continuity_store_read_only");
    if (existsSync(destinationPath)) {
      throw new Error("refusing to overwrite existing Mote continuity backup");
    }
    this.db.prepare("VACUUM INTO ?").run(destinationPath);
    const copy = new DatabaseSync(destinationPath, { readOnly: true });
    try {
      const integrity = copy
        .prepare("PRAGMA integrity_check")
        .get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") {
        throw new Error("Mote continuity backup failed integrity check");
      }
      return {
        path: destinationPath,
        integrity: "ok",
        schemaVersion: this.schemaVersion,
      };
    } finally {
      copy.close();
    }
  }

  close(): void {
    this.db.close();
  }
}
