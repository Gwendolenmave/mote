import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface MoteJournalProductionJob {
  readonly jobId: string;
  readonly targetKey: string;
  readonly state: "processing" | "failed_retryable" | "published" | "failed_terminal";
  readonly manifestFingerprint: string;
  readonly decisionId: string | null;
  readonly decisionJson: string | null;
  readonly bodySha256: string | null;
  readonly detail: string | null;
}

function row(value: Record<string, unknown>): MoteJournalProductionJob {
  return {
    jobId: String(value.job_id),
    targetKey: String(value.target_key),
    state: String(value.state) as MoteJournalProductionJob["state"],
    manifestFingerprint: String(value.manifest_fingerprint),
    decisionId: value.decision_id === null ? null : String(value.decision_id),
    decisionJson: value.decision_json === null ? null : String(value.decision_json),
    bodySha256: value.body_sha256 === null ? null : String(value.body_sha256),
    detail: value.detail === null ? null : String(value.detail),
  };
}

export class SqliteMoteJournalProductionStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") this.db.exec("PRAGMA journal_mode=WAL");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS mote_journal_production_jobs (" +
        "job_id TEXT PRIMARY KEY,target_key TEXT NOT NULL UNIQUE,state TEXT NOT NULL," +
        "manifest_fingerprint TEXT NOT NULL,decision_id TEXT,decision_json TEXT," +
        "body_sha256 TEXT,detail TEXT);",
    );
  }

  read(targetKey: string): MoteJournalProductionJob | null {
    const value = this.db.prepare("SELECT * FROM mote_journal_production_jobs WHERE target_key=?").get(targetKey) as Record<string, unknown> | undefined;
    return value === undefined ? null : row(value);
  }

  begin(jobId: string, targetKey: string, manifestFingerprint: string): MoteJournalProductionJob {
    this.db.prepare("INSERT INTO mote_journal_production_jobs(job_id,target_key,state,manifest_fingerprint,decision_id,decision_json,body_sha256,detail) VALUES(?,?, 'processing', ?,NULL,NULL,NULL,NULL) ON CONFLICT(target_key) DO UPDATE SET manifest_fingerprint=excluded.manifest_fingerprint,state=CASE WHEN mote_journal_production_jobs.manifest_fingerprint=excluded.manifest_fingerprint AND mote_journal_production_jobs.state='published' THEN 'published' ELSE 'processing' END,decision_id=CASE WHEN mote_journal_production_jobs.manifest_fingerprint=excluded.manifest_fingerprint THEN mote_journal_production_jobs.decision_id ELSE NULL END,decision_json=CASE WHEN mote_journal_production_jobs.manifest_fingerprint=excluded.manifest_fingerprint THEN mote_journal_production_jobs.decision_json ELSE NULL END,body_sha256=CASE WHEN mote_journal_production_jobs.manifest_fingerprint=excluded.manifest_fingerprint THEN mote_journal_production_jobs.body_sha256 ELSE NULL END,detail=CASE WHEN mote_journal_production_jobs.manifest_fingerprint=excluded.manifest_fingerprint THEN mote_journal_production_jobs.detail ELSE NULL END")
      .run(jobId, targetKey, manifestFingerprint);
    const value = this.db.prepare("SELECT * FROM mote_journal_production_jobs WHERE target_key=?").get(targetKey) as Record<string, unknown> | undefined;
    if (value === undefined) throw new Error("mote_journal_production_begin_missing");
    return row(value);
  }

  recordDecision(targetKey: string, decisionId: string, decisionJson: string): MoteJournalProductionJob {
    this.db.prepare("UPDATE mote_journal_production_jobs SET decision_id=?,decision_json=? WHERE target_key=? AND state='processing'").run(decisionId, decisionJson, targetKey);
    const value = this.db.prepare("SELECT * FROM mote_journal_production_jobs WHERE target_key=?").get(targetKey) as Record<string, unknown> | undefined;
    if (value === undefined) throw new Error("mote_journal_production_decision_missing");
    return row(value);
  }

  settle(targetKey: string, state: MoteJournalProductionJob["state"], detail?: string, bodySha256?: string): MoteJournalProductionJob {
    this.db.prepare("UPDATE mote_journal_production_jobs SET state=?,detail=?,body_sha256=COALESCE(?,body_sha256) WHERE target_key=?").run(state, detail?.slice(0, 256) ?? null, bodySha256 ?? null, targetKey);
    const value = this.db.prepare("SELECT * FROM mote_journal_production_jobs WHERE target_key=?").get(targetKey) as Record<string, unknown> | undefined;
    if (value === undefined) throw new Error("mote_journal_production_settle_missing");
    return row(value);
  }

  close(): void { this.db.close(); }
}
