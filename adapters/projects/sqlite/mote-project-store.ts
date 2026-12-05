import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  foldMoteProjectEvents,
  type MoteProjectEventEnvelope,
  type MoteProjectRecord,
} from "../../../core/domain/project.js";

export const MOTE_PROJECT_SQLITE_SCHEMA_VERSION = 1 as const;

export type MoteProjectAppendOutcome =
  | { readonly status: "appended"; readonly events: number }
  | { readonly status: "already_appended"; readonly events: number }
  | {
      readonly status: "rejected";
      readonly issues: readonly { readonly path: string; readonly message: string }[];
    };

export interface MoteProjectBackupReport {
  readonly path: string;
  readonly integrity: "ok";
  readonly schemaVersion: number;
}

const MIGRATION_V1 = [
  "CREATE TABLE IF NOT EXISTS mote_project_events (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  event_id TEXT NOT NULL UNIQUE,",
  "  occurred_at TEXT NOT NULL,",
  "  type TEXT NOT NULL,",
  "  project_id TEXT NOT NULL,",
  "  payload TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_project_events_project",
  "  ON mote_project_events(project_id, seq);",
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

export class SqliteMoteProjectStore {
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
          "mote project database failed integrity check: " +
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
          "WHERE type='table' AND name='mote_project_migration_ledger'",
      )
      .get() as { name: string } | undefined;

    if (table === undefined) {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.exec(
          "CREATE TABLE mote_project_migration_ledger (" +
            "version INTEGER PRIMARY KEY, description TEXT NOT NULL, " +
            "applied_at TEXT NOT NULL, checksum TEXT NOT NULL)",
        );
        this.db.exec(MIGRATION_V1);
        this.db.prepare(
          "INSERT INTO mote_project_migration_ledger " +
            "(version, description, applied_at, checksum) VALUES (?, ?, ?, ?)",
        ).run(
          1,
          "initial append-only Mote project registry",
          new Date().toISOString(),
          checksum(MIGRATION_V1),
        );
        this.db.exec("COMMIT");
      } catch (error) {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
        throw error;
      }
    }

    this.validateExistingSchema();
  }

  private validateExistingSchema(): void {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS version " +
          "FROM mote_project_migration_ledger",
      )
      .get() as { version: number };
    if (row.version !== MOTE_PROJECT_SQLITE_SCHEMA_VERSION) {
      throw new Error("mote_project_schema_invalid");
    }

    const columns = this.db
      .prepare("PRAGMA table_info(mote_project_events)")
      .all() as Array<{ name: string }>;
    if (
      columns.map((column) => column.name).join(",") !==
      "seq,event_id,occurred_at,type,project_id,payload"
    ) {
      throw new Error("mote_project_schema_invalid");
    }
  }

  get schemaVersion(): number {
    const row = this.db
      .prepare(
        "SELECT COALESCE(MAX(version), 0) AS version " +
          "FROM mote_project_migration_ledger",
      )
      .get() as { version: number };
    return row.version;
  }

  private events(): MoteProjectEventEnvelope[] {
    return (
      this.db
        .prepare("SELECT payload FROM mote_project_events ORDER BY seq")
        .all() as Array<{ payload: string }>
    ).map((row) => JSON.parse(row.payload) as MoteProjectEventEnvelope);
  }

  append(
    events: readonly MoteProjectEventEnvelope[],
  ): MoteProjectAppendOutcome {
    if (this.readOnly) throw new Error("mote_project_store_read_only");
    if (events.length === 0) return { status: "appended", events: 0 };

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existingRows = this.db
        .prepare("SELECT event_id,payload FROM mote_project_events")
        .all() as Array<{ event_id: string; payload: string }>;
      const existing = new Map(
        existingRows.map((row) => [row.event_id, row.payload]),
      );

      let matching = 0;
      const issues: Array<{ path: string; message: string }> = [];
      for (const event of events) {
        const prior = existing.get(event.eventId);
        if (prior === undefined) continue;
        matching += 1;
        if (canonical(JSON.parse(prior)) !== canonical(event)) {
          issues.push({
            path: "eventId",
            message: "mote_project_event_id_payload_conflict:" + event.eventId,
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
            message: "mote_project_partial_idempotency_set",
          }],
        };
      }

      try {
        foldMoteProjectEvents([...this.events(), ...events]);
      } catch (error) {
        this.db.exec("ROLLBACK");
        return {
          status: "rejected",
          issues: [{
            path: "events",
            message: error instanceof Error ? error.message : "mote_project_invalid",
          }],
        };
      }

      const insert = this.db.prepare(
        "INSERT INTO mote_project_events " +
          "(event_id,occurred_at,type,project_id,payload) VALUES (?,?,?,?,?)",
      );
      for (const envelope of events) {
        insert.run(
          envelope.eventId,
          envelope.occurredAt,
          envelope.event.type,
          envelope.event.projectId,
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

  readProjects(): readonly MoteProjectRecord[] {
    return foldMoteProjectEvents(this.events());
  }

  readActive(): readonly MoteProjectRecord[] {
    return this.readProjects().filter((project) => project.status === "active");
  }

  authorityDigest(): string {
    const rows = this.db
      .prepare(
        "SELECT seq,event_id,occurred_at,type,project_id,payload " +
          "FROM mote_project_events ORDER BY seq",
      )
      .all();
    return createHash("sha256")
      .update(JSON.stringify(rows), "utf8")
      .digest("hex");
  }

  backupTo(destinationPath: string): MoteProjectBackupReport {
    if (this.readOnly) throw new Error("mote_project_store_read_only");
    if (existsSync(destinationPath)) {
      throw new Error("refusing to overwrite existing Mote project backup");
    }
    this.db.prepare("VACUUM INTO ?").run(destinationPath);
    const copy = new DatabaseSync(destinationPath, { readOnly: true });
    try {
      const integrity = copy
        .prepare("PRAGMA integrity_check")
        .get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") {
        throw new Error("Mote project backup failed integrity check");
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
