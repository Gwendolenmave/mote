import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface MoteGeneralWakeClaim {
  readonly wakeId: string;
  readonly startedAt: string;
  readonly leaseUntil: string;
}

export class SqliteMoteGeneralWakeStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") this.db.exec("PRAGMA journal_mode=WAL");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS mote_general_wake_state (" +
        "wake_id TEXT PRIMARY KEY, next_wake_at TEXT NOT NULL, state TEXT NOT NULL," +
        "lease_owner TEXT, lease_until TEXT, started_at TEXT, last_error TEXT);",
    );
  }

  private ensure(nowIso: string): void {
    const row = this.db.prepare("SELECT wake_id FROM mote_general_wake_state LIMIT 1").get();
    if (row !== undefined) return;
    this.db.prepare("INSERT INTO mote_general_wake_state(wake_id,next_wake_at,state,lease_owner,lease_until,started_at,last_error) VALUES(?,?,?,?,?,?,?)")
      .run("wake-" + createHash("sha256").update("mote-general-wake/v1", "utf8").digest("hex").slice(0, 32), nowIso, "idle", null, null, null, null);
  }

  claim(input: { readonly ownerId: string; readonly nowIso: string; readonly leaseMs: number }): MoteGeneralWakeClaim | null {
    const now = Date.parse(input.nowIso);
    if (!Number.isFinite(now) || !Number.isSafeInteger(input.leaseMs) || input.leaseMs < 1_000) throw new Error("mote_general_wake_claim_invalid");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.ensure(input.nowIso);
      const row = this.db.prepare("SELECT * FROM mote_general_wake_state LIMIT 1").get() as { wake_id: string; next_wake_at: string; state: string; lease_owner: string | null; lease_until: string | null };
      if (row.state === "processing" && row.lease_until !== null && Date.parse(row.lease_until) > now && row.lease_owner !== input.ownerId) {
        this.db.exec("ROLLBACK");
        return null;
      }
      if (Date.parse(row.next_wake_at) > now && row.state !== "processing") {
        this.db.exec("ROLLBACK");
        return null;
      }
      const wakeId = row.state === "processing" && row.lease_until !== null && Date.parse(row.lease_until) <= now
        ? row.wake_id
        : "wake-" + createHash("sha256").update([row.wake_id, input.nowIso].join("\u0000"), "utf8").digest("hex").slice(0, 32);
      const leaseUntil = new Date(now + input.leaseMs).toISOString();
      this.db.prepare("UPDATE mote_general_wake_state SET wake_id=?,state='processing',lease_owner=?,lease_until=?,started_at=?,last_error=NULL").run(wakeId, input.ownerId, leaseUntil, input.nowIso);
      this.db.exec("COMMIT");
      return { wakeId, startedAt: input.nowIso, leaseUntil };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  recover(nowIso: string): void {
    this.db.prepare("UPDATE mote_general_wake_state SET state='idle',lease_owner=NULL,lease_until=NULL WHERE state='processing' AND lease_until IS NOT NULL AND lease_until<=?").run(nowIso);
  }

  complete(input: { readonly ownerId: string; readonly wakeId: string; readonly nowIso: string; readonly nextWakeAt: string }): void {
    this.db.prepare("UPDATE mote_general_wake_state SET state='idle',next_wake_at=?,lease_owner=NULL,lease_until=NULL,last_error=NULL WHERE wake_id=? AND state='processing' AND lease_owner=?").run(input.nextWakeAt, input.wakeId, input.ownerId);
  }

  retry(input: { readonly ownerId: string; readonly wakeId: string; readonly retryAt: string; readonly error: string }): void {
    this.db.prepare("UPDATE mote_general_wake_state SET state='idle',next_wake_at=?,lease_owner=NULL,lease_until=NULL,last_error=? WHERE wake_id=? AND state='processing' AND lease_owner=?").run(input.retryAt, input.error.slice(0, 128), input.wakeId, input.ownerId);
  }

  status(): Record<string, unknown> | null {
    const row = this.db.prepare("SELECT * FROM mote_general_wake_state LIMIT 1").get() as Record<string, unknown> | undefined;
    return row ?? null;
  }

  close(): void {
    this.db.close();
  }
}

