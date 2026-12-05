import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type MoteDeliveryState = "accepted" | "attempted" | "delivered" | "receipt_committed" | "failed" | "superseded";

export interface MoteDeliveryRow {
  readonly deliveryId: string;
  readonly activityId: string;
  readonly contentSha256: string;
  readonly state: MoteDeliveryState;
  readonly attemptedAt: string | null;
  readonly deliveredAt: string | null;
  readonly receiptCommittedAt: string | null;
  readonly providerReceipt: string | null;
  readonly error: string | null;
}

const STATES: readonly MoteDeliveryState[] = ["accepted", "attempted", "delivered", "receipt_committed", "failed", "superseded"];

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function instant(value: string): void {
  if (!Number.isFinite(Date.parse(value))) throw new Error("mote_delivery_time_invalid");
}

function state(value: string): MoteDeliveryState {
  if ((STATES as readonly string[]).includes(value)) return value as MoteDeliveryState;
  throw new Error("mote_delivery_state_invalid");
}

type Row = {
  delivery_id: string;
  activity_id: string;
  content_sha256: string;
  state: string;
  attempted_at: string | null;
  delivered_at: string | null;
  receipt_committed_at: string | null;
  provider_receipt: string | null;
  error: string | null;
};

function normalize(row: Row): MoteDeliveryRow {
  for (const value of [row.attempted_at, row.delivered_at, row.receipt_committed_at]) if (value !== null) instant(value);
  return {
    deliveryId: row.delivery_id,
    activityId: row.activity_id,
    contentSha256: row.content_sha256,
    state: state(row.state),
    attemptedAt: row.attempted_at,
    deliveredAt: row.delivered_at,
    receiptCommittedAt: row.receipt_committed_at,
    providerReceipt: row.provider_receipt,
    error: row.error,
  };
}

export function deriveMoteDeliveryId(activityId: string, contentSha256: string): string {
  return "delivery-" + hash(["mote-delivery/v1", activityId, contentSha256].join("\u0000")).slice(0, 40);
}

export class SqliteMoteDeliveryStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") this.db.exec("PRAGMA journal_mode=WAL");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS mote_delivery_items (" +
        "delivery_id TEXT PRIMARY KEY, activity_id TEXT NOT NULL, content_sha256 TEXT NOT NULL," +
        "state TEXT NOT NULL, attempted_at TEXT, delivered_at TEXT, receipt_committed_at TEXT," +
        "provider_receipt TEXT, error TEXT);" +
      "CREATE INDEX IF NOT EXISTS idx_mote_delivery_pending ON mote_delivery_items(state, delivery_id);",
    );
  }

  private row(deliveryId: string): Row | undefined {
    return this.db.prepare("SELECT * FROM mote_delivery_items WHERE delivery_id=?").get(deliveryId) as Row | undefined;
  }

  accept(input: { readonly activityId: string; readonly contentSha256: string; readonly acceptedAt: string }): MoteDeliveryRow {
    instant(input.acceptedAt);
    const deliveryId = deriveMoteDeliveryId(input.activityId, input.contentSha256);
    this.db.prepare("INSERT INTO mote_delivery_items(delivery_id,activity_id,content_sha256,state,attempted_at,delivered_at,receipt_committed_at,provider_receipt,error) VALUES(?,?,?,'accepted',NULL,NULL,NULL,NULL,NULL) ON CONFLICT(delivery_id) DO NOTHING")
      .run(deliveryId, input.activityId, input.contentSha256);
    const row = this.row(deliveryId);
    if (row === undefined) throw new Error("mote_delivery_accept_missing");
    return normalize(row);
  }

  read(deliveryId: string): MoteDeliveryRow | null {
    const row = this.row(deliveryId);
    return row === undefined ? null : normalize(row);
  }

  listPending(): readonly MoteDeliveryRow[] {
    return (this.db.prepare("SELECT * FROM mote_delivery_items WHERE state IN ('accepted','attempted','delivered') ORDER BY delivery_id").all() as Row[]).map(normalize);
  }

  markAttempted(deliveryId: string, attemptedAt: string): MoteDeliveryRow {
    instant(attemptedAt);
    this.db.prepare("UPDATE mote_delivery_items SET state=CASE WHEN state='accepted' THEN 'attempted' ELSE state END,attempted_at=COALESCE(attempted_at,?) WHERE delivery_id=?").run(attemptedAt, deliveryId);
    const row = this.row(deliveryId);
    if (row === undefined) throw new Error("mote_delivery_missing");
    return normalize(row);
  }

  markDelivered(deliveryId: string, deliveredAt: string, providerReceipt?: string): MoteDeliveryRow {
    instant(deliveredAt);
    this.db.prepare("UPDATE mote_delivery_items SET state=CASE WHEN state IN ('attempted','accepted') THEN 'delivered' ELSE state END,delivered_at=COALESCE(delivered_at,?),provider_receipt=COALESCE(provider_receipt,?) WHERE delivery_id=?").run(deliveredAt, providerReceipt ?? null, deliveryId);
    const row = this.row(deliveryId);
    if (row === undefined) throw new Error("mote_delivery_missing");
    return normalize(row);
  }

  markReceiptCommitted(deliveryId: string, committedAt: string): MoteDeliveryRow {
    instant(committedAt);
    this.db.prepare("UPDATE mote_delivery_items SET state=CASE WHEN state='delivered' THEN 'receipt_committed' ELSE state END,receipt_committed_at=COALESCE(receipt_committed_at,?) WHERE delivery_id=?").run(committedAt, deliveryId);
    const row = this.row(deliveryId);
    if (row === undefined) throw new Error("mote_delivery_missing");
    return normalize(row);
  }

  markFailed(deliveryId: string, error: string): MoteDeliveryRow {
    this.db.prepare("UPDATE mote_delivery_items SET state='failed',error=? WHERE delivery_id=? AND state IN ('accepted','attempted')").run(error.slice(0, 256), deliveryId);
    const row = this.row(deliveryId);
    if (row === undefined) throw new Error("mote_delivery_missing");
    return normalize(row);
  }

  supersede(deliveryId: string, reason: string): MoteDeliveryRow {
    this.db.prepare("UPDATE mote_delivery_items SET state='superseded',error=? WHERE delivery_id=? AND state IN ('accepted','attempted')").run(reason.slice(0, 256), deliveryId);
    const row = this.row(deliveryId);
    if (row === undefined) throw new Error("mote_delivery_missing");
    return normalize(row);
  }

  close(): void {
    this.db.close();
  }
}

