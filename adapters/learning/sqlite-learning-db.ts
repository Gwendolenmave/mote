import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const MOTE_LEARNING_SQLITE_SCHEMA_VERSION = 1 as const;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS mote_learning_migration_ledger (" +
    "version INTEGER PRIMARY KEY,description TEXT NOT NULL,applied_at TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_skill_proposals (" +
    "proposal_id TEXT PRIMARY KEY,proposal_hash TEXT NOT NULL,payload TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_skill_versions (" +
    "skill_id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL," +
    "PRIMARY KEY(skill_id,revision));",
  "CREATE TABLE IF NOT EXISTS mote_skill_approvals (" +
    "proposal_id TEXT PRIMARY KEY,skill_id TEXT NOT NULL,revision INTEGER NOT NULL," +
    "approved_at TEXT NOT NULL,payload TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_skill_current (" +
    "skill_id TEXT PRIMARY KEY,revision INTEGER NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_skill_eval_cases (" +
    "skill_id TEXT NOT NULL,case_id TEXT NOT NULL,payload TEXT NOT NULL," +
    "PRIMARY KEY(skill_id,case_id));",
  "CREATE TABLE IF NOT EXISTS mote_brief_revisions (" +
    "brief_id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL," +
    "PRIMARY KEY(brief_id,revision));",
  "CREATE TABLE IF NOT EXISTS mote_brief_current (" +
    "brief_id TEXT PRIMARY KEY,revision INTEGER NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_taste_entries (" +
    "taste_id TEXT PRIMARY KEY,payload TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_taste_proposals (" +
    "proposal_id TEXT PRIMARY KEY,proposal_hash TEXT NOT NULL,payload TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_taste_approvals (" +
    "proposal_id TEXT PRIMARY KEY,taste_entry_id TEXT NOT NULL,approved_at TEXT NOT NULL,payload TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_eval_results (" +
    "skill_id TEXT NOT NULL,run_id TEXT NOT NULL,payload TEXT NOT NULL," +
    "PRIMARY KEY(skill_id,run_id));",
  "CREATE TABLE IF NOT EXISTS mote_memory_suggestions (" +
    "suggestion_id TEXT PRIMARY KEY,suggestion_hash TEXT NOT NULL,payload TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_memory_suggestion_receipts (" +
    "suggestion_id TEXT PRIMARY KEY,payload TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_agency_revisions (" +
    "revision INTEGER PRIMARY KEY,payload TEXT NOT NULL);",
  "CREATE TABLE IF NOT EXISTS mote_nightly_reports (" +
    "report_date TEXT NOT NULL,evidence_digest TEXT NOT NULL,payload TEXT NOT NULL," +
    "completed_at TEXT,PRIMARY KEY(report_date,evidence_digest));",
].join("\n");

export function moteLearningDbPath(vaultRoot: string): string {
  return join(vaultRoot, "learning.sqlite");
}

function openMoteLearningDbPath(
  path: string,
  options: { readonly readOnly?: boolean } = {},
): DatabaseSync {
  if (!options.readOnly) mkdirSync(dirname(path), { recursive: true });
  if (options.readOnly && !existsSync(path)) {
    throw new Error("mote_learning_store_missing");
  }
  const db = new DatabaseSync(path, options.readOnly ? { readOnly: true } : {});
  try {
    db.exec("PRAGMA busy_timeout=5000");
    if (!options.readOnly) {
      db.exec("PRAGMA journal_mode=WAL");
      db.exec("BEGIN IMMEDIATE");
      try {
        db.exec(SCHEMA);
        const row = db.prepare(
          "SELECT COALESCE(MAX(version),0) AS version FROM mote_learning_migration_ledger",
        ).get() as { version: number };
        if (row.version === 0) {
          db.prepare(
            "INSERT INTO mote_learning_migration_ledger(version,description,applied_at) VALUES(?,?,?)",
          ).run(1, "initial Work Learning authority", new Date().toISOString());
        } else if (row.version !== MOTE_LEARNING_SQLITE_SCHEMA_VERSION) {
          throw new Error("mote_learning_schema_invalid");
        }
        db.exec("COMMIT");
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }
    const row = db.prepare(
      "SELECT COALESCE(MAX(version),0) AS version FROM mote_learning_migration_ledger",
    ).get() as { version: number };
    if (row.version !== MOTE_LEARNING_SQLITE_SCHEMA_VERSION) {
      throw new Error("mote_learning_schema_invalid");
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function openMoteLearningDb(
  vaultRoot: string,
  options: { readonly readOnly?: boolean } = {},
): DatabaseSync {
  return openMoteLearningDbPath(moteLearningDbPath(vaultRoot), options);
}

export class SqliteMoteLearningAuthorityStore {
  private readonly db: DatabaseSync;

  constructor(
    readonly path: string,
    options: { readonly readOnly?: boolean } = {},
  ) {
    this.db = openMoteLearningDbPath(path, options);
  }

  get schemaVersion(): number {
    return MOTE_LEARNING_SQLITE_SCHEMA_VERSION;
  }

  authorityDigest(): string {
    return moteLearningAuthorityDigest(this.db);
  }

  backupTo(destinationPath: string): {
    readonly schemaVersion: number;
    readonly integrity: "ok";
  } {
    return backupMoteLearningDb(this.db, destinationPath);
  }

  close(): void {
    this.db.close();
  }
}

export function withMoteLearningTransaction<T>(
  db: DatabaseSync,
  fn: () => T,
): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

export function moteLearningAuthorityDigest(db: DatabaseSync): string {
  const tables = [
    ["mote_skill_proposals", "proposal_id"],
    ["mote_skill_versions", "skill_id,revision"],
    ["mote_skill_approvals", "proposal_id"],
    ["mote_skill_current", "skill_id"],
    ["mote_skill_eval_cases", "skill_id,case_id"],
    ["mote_brief_revisions", "brief_id,revision"],
    ["mote_brief_current", "brief_id"],
    ["mote_taste_entries", "taste_id"],
    ["mote_taste_proposals", "proposal_id"],
    ["mote_taste_approvals", "proposal_id"],
    ["mote_eval_results", "skill_id,run_id"],
    ["mote_memory_suggestions", "suggestion_id"],
    ["mote_memory_suggestion_receipts", "suggestion_id"],
    ["mote_agency_revisions", "revision"],
    ["mote_nightly_reports", "report_date,evidence_digest"],
  ] as const;
  const snapshot = tables.map(([table, order]) => ({
    table,
    rows: db.prepare("SELECT * FROM " + table + " ORDER BY " + order).all(),
  }));
  return createHash("sha256")
    .update(JSON.stringify(snapshot), "utf8")
    .digest("hex");
}

export function backupMoteLearningDb(
  db: DatabaseSync,
  destinationPath: string,
): { readonly schemaVersion: number; readonly integrity: "ok" } {
  if (existsSync(destinationPath)) {
    throw new Error("refusing to overwrite existing Mote learning backup");
  }
  db.prepare("VACUUM INTO ?").run(destinationPath);
  const copy = new DatabaseSync(destinationPath, { readOnly: true });
  try {
    const integrity = copy.prepare("PRAGMA integrity_check").get() as {
      integrity_check: string;
    };
    if (integrity.integrity_check !== "ok") {
      throw new Error("Mote learning backup failed integrity check");
    }
  } finally {
    copy.close();
  }
  return { schemaVersion: MOTE_LEARNING_SQLITE_SCHEMA_VERSION, integrity: "ok" };
}
