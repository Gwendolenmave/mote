import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  canonicalMoteEvidenceJson,
  foldMoteInteractionEvents,
  moteContextReceiptDigest,
  validateMoteContextReceipt,
  validateMoteInteractionSnapshot,
  validateMoteInteractionStream,
  type MoteContextReceipt,
  type MoteInteractionEventEnvelope,
  type MoteInteractionRecord,
} from "../../../core/domain/interaction-evidence.js";
import type {
  MoteEpisodeSourceQualification,
  MoteEpisodeSourceSpanInput,
  MoteEpisodeSourceQualifier,
} from "../../../core/services/episode-projection.js";

export const MOTE_EVIDENCE_SQLITE_SCHEMA_VERSION = 1 as const;

export type MoteEvidenceAppendOutcome =
  | { readonly status: "appended"; readonly events: number }
  | { readonly status: "already_appended"; readonly events: number }
  | { readonly status: "rejected"; readonly issues: readonly { readonly path: string; readonly message: string }[] };

export type MoteEvidenceReceiptOutcome =
  | { readonly status: "appended"; readonly receipt: MoteContextReceipt }
  | { readonly status: "already_appended"; readonly receipt: MoteContextReceipt }
  | { readonly status: "rejected"; readonly issues: readonly { readonly path: string; readonly message: string }[] };

export interface MoteEvidenceBackupReport {
  readonly path: string;
  readonly integrity: "ok";
  readonly schemaVersion: number;
}

const MIGRATION_V1 = [
  "CREATE TABLE IF NOT EXISTS mote_context_receipts (",
  "  receipt_id TEXT PRIMARY KEY,",
  "  source TEXT NOT NULL,",
  "  conversation_id TEXT NOT NULL,",
  "  turn_id TEXT NOT NULL,",
  "  context_digest TEXT NOT NULL,",
  "  payload TEXT NOT NULL,",
  "  requested_at TEXT NOT NULL,",
  "  UNIQUE(source, conversation_id, turn_id)",
  ");",
  "CREATE TABLE IF NOT EXISTS mote_interaction_events (",
  "  seq INTEGER PRIMARY KEY AUTOINCREMENT,",
  "  event_id TEXT NOT NULL UNIQUE,",
  "  interaction_id TEXT NOT NULL,",
  "  type TEXT NOT NULL,",
  "  payload TEXT NOT NULL,",
  "  occurred_at TEXT NOT NULL",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_mote_interaction_events_identity",
  "  ON mote_interaction_events(interaction_id, seq);",
].join("\n");

function checksum(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonical(value: unknown): string {
  return canonicalMoteEvidenceJson(value);
}

export class SqliteMoteEvidenceStore implements MoteEpisodeSourceQualifier {
  private readonly db: DatabaseSync;
  readonly readOnly: boolean;

  constructor(path: string, options: { readonly readOnly?: boolean } = {}) {
    this.readOnly = options.readOnly === true;
    if (!this.readOnly && path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path, { readOnly: this.readOnly });
    if (this.readOnly) {
      this.validateExistingSchema();
      return;
    }
    if (path !== ":memory:") {
      this.db.exec("PRAGMA journal_mode=WAL");
      const integrity = this.db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") {
        this.db.close();
        throw new Error("mote evidence database failed integrity check:" + integrity.integrity_check);
      }
    }
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS mote_evidence_migration_ledger (" +
        "version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL, checksum TEXT NOT NULL)",
    );
    const row = this.db.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM mote_evidence_migration_ledger").get() as { version: number };
    if (row.version > MOTE_EVIDENCE_SQLITE_SCHEMA_VERSION) throw new Error("mote_evidence_schema_too_new");
    if (row.version === MOTE_EVIDENCE_SQLITE_SCHEMA_VERSION) {
      this.validateExistingSchema();
      return;
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(MIGRATION_V1);
      this.db.prepare(
        "INSERT INTO mote_evidence_migration_ledger(version,description,applied_at,checksum) VALUES(?,?,?,?)",
      ).run(1, "trusted interaction evidence and turn-bound context receipts", new Date().toISOString(), checksum(MIGRATION_V1));
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private validateExistingSchema(): void {
    const version = this.db.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM mote_evidence_migration_ledger").get() as { version: number };
    if (version.version !== MOTE_EVIDENCE_SQLITE_SCHEMA_VERSION) throw new Error("mote_evidence_schema_invalid");
    const receipts = this.db.prepare("PRAGMA table_info(mote_context_receipts)").all() as Array<{ name: string }>;
    const events = this.db.prepare("PRAGMA table_info(mote_interaction_events)").all() as Array<{ name: string }>;
    if (receipts.map((entry) => entry.name).join(",") !== "receipt_id,source,conversation_id,turn_id,context_digest,payload,requested_at") {
      throw new Error("mote_evidence_schema_invalid");
    }
    if (events.map((entry) => entry.name).join(",") !== "seq,event_id,interaction_id,type,payload,occurred_at") {
      throw new Error("mote_evidence_schema_invalid");
    }
  }

  get schemaVersion(): number {
    return (this.db.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM mote_evidence_migration_ledger").get() as { version: number }).version;
  }

  private receipts(): MoteContextReceipt[] {
    return (this.db.prepare("SELECT payload FROM mote_context_receipts ORDER BY requested_at, receipt_id").all() as Array<{ payload: string }>)
      .map((row) => validateMoteContextReceipt(JSON.parse(row.payload)));
  }

  private events(): MoteInteractionEventEnvelope[] {
    return (this.db.prepare("SELECT payload FROM mote_interaction_events ORDER BY seq").all() as Array<{ payload: string }>)
      .map((row) => JSON.parse(row.payload) as MoteInteractionEventEnvelope);
  }

  readContextReceipts(): readonly MoteContextReceipt[] {
    return this.receipts().map((receipt) => structuredClone(receipt));
  }

  readInteractions(): readonly MoteInteractionRecord[] {
    return foldMoteInteractionEvents(this.events()).records;
  }

  readInteraction(interactionId: string): MoteInteractionRecord | null {
    return this.readInteractions().find((record) => record.interactionId === interactionId) ?? null;
  }

  deriveConversationSpan(input: MoteEpisodeSourceSpanInput): MoteEpisodeSourceQualification | null {
    const records = this.readInteractions()
      .filter((record) => record.lifecycle === "active")
      .filter((record) => record.snapshot.identity.conversationId === input.conversationId)
      .filter((record) => canonicalMoteEvidenceJson(record.snapshot.scope) === canonicalMoteEvidenceJson(input.scope))
      .sort((left, right) =>
        left.snapshot.userMessage.occurredAt.localeCompare(right.snapshot.userMessage.occurredAt) ||
        left.snapshot.identity.turnId.localeCompare(right.snapshot.identity.turnId),
      );
    const first = records.findIndex((record) => record.snapshot.identity.turnId === input.firstTurnId);
    const last = records.findIndex((record) => record.snapshot.identity.turnId === input.lastTurnId);
    if (first < 0 || last < first) return null;
    const selected = records.slice(first, last + 1);
    const expectedMessageIds = selected.flatMap((record) => [
      record.snapshot.userMessage.messageId,
      record.snapshot.assistantMessage.messageId,
    ]);
    if (
      expectedMessageIds.length !== input.messageIds.length ||
      expectedMessageIds.some((id, index) => id !== input.messageIds[index])
    ) return null;
    const sourceHash = createHash("sha256")
      .update(canonicalMoteEvidenceJson({
        schemaVersion: 1,
        conversationId: input.conversationId,
        firstTurnId: input.firstTurnId,
        lastTurnId: input.lastTurnId,
        messageIds: expectedMessageIds,
        interactions: selected.map((record) => record.snapshot),
      }), "utf8")
      .digest("hex");
    const sourceRevision = createHash("sha256")
      .update(selected.map((record) => record.snapshot.sourceRevision).join("\u0000"), "utf8")
      .digest("hex");
    const qualificationDigest = createHash("sha256")
      .update(canonicalMoteEvidenceJson({ sourceHash, sourceRevision, interactions: selected.map((record) => record.interactionId) }), "utf8")
      .digest("hex");
    return {
      sourceHash,
      sourceRevision,
      qualificationDigest,
      messageIds: expectedMessageIds,
      scope: structuredClone(input.scope),
    };
  }

  qualify(input: MoteEpisodeSourceSpanInput & { readonly sourceHash: string }): MoteEpisodeSourceQualification | null {
    const qualified = this.deriveConversationSpan(input);
    return qualified?.sourceHash === input.sourceHash ? qualified : null;
  }

  appendContextReceipt(receipt: MoteContextReceipt): MoteEvidenceReceiptOutcome {
    if (this.readOnly) throw new Error("mote_evidence_store_read_only");
    const normalized = validateMoteContextReceipt(receipt);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db.prepare("SELECT payload FROM mote_context_receipts WHERE receipt_id=?").get(normalized.receiptId) as { payload: string } | undefined;
      if (existing !== undefined) {
        const prior = validateMoteContextReceipt(JSON.parse(existing.payload));
        if (canonical(prior) === canonical(normalized)) {
          this.db.exec("COMMIT");
          return { status: "already_appended", receipt: structuredClone(prior) };
        }
        this.db.exec("ROLLBACK");
        return { status: "rejected", issues: [{ path: "receiptId", message: "mote_context_receipt_payload_conflict" }] };
      }
      const conflict = this.db.prepare(
        "SELECT receipt_id FROM mote_context_receipts WHERE source=? AND conversation_id=? AND turn_id=?",
      ).get(normalized.source, normalized.conversationId, normalized.turnId) as { receipt_id: string } | undefined;
      if (conflict !== undefined) {
        this.db.exec("ROLLBACK");
        return { status: "rejected", issues: [{ path: "identity", message: "mote_context_receipt_identity_conflict" }] };
      }
      this.db.prepare(
        "INSERT INTO mote_context_receipts(receipt_id,source,conversation_id,turn_id,context_digest,payload,requested_at) VALUES(?,?,?,?,?,?,?)",
      ).run(normalized.receiptId, normalized.source, normalized.conversationId, normalized.turnId, normalized.contextDigest, JSON.stringify(normalized), normalized.requestedAt);
      this.db.exec("COMMIT");
      return { status: "appended", receipt: structuredClone(normalized) };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private validateReceiptBindings(events: readonly MoteInteractionEventEnvelope[]): void {
    const receipts = new Map(this.receipts().map((receipt) => [receipt.receiptId, receipt]));
    for (const envelope of events) {
      if (envelope.event.type !== "interaction_created" && envelope.event.type !== "interaction_revised") continue;
      const snapshot = validateMoteInteractionSnapshot(envelope.event.snapshot);
      const receipt = receipts.get(snapshot.contextReceiptId);
      if (receipt === undefined) throw new Error("mote_interaction_context_receipt_missing");
      if (moteContextReceiptDigest(receipt) !== snapshot.contextReceiptDigest) throw new Error("mote_interaction_context_receipt_digest_mismatch");
      if (receipt.source !== snapshot.identity.source || receipt.conversationId !== snapshot.identity.conversationId || receipt.turnId !== snapshot.identity.turnId) {
        throw new Error("mote_interaction_context_receipt_identity_mismatch");
      }
      if (canonical(receipt.scope) !== canonical(snapshot.scope)) throw new Error("mote_interaction_context_receipt_scope_mismatch");
    }
  }

  appendInteraction(events: readonly MoteInteractionEventEnvelope[]): MoteEvidenceAppendOutcome {
    if (this.readOnly) throw new Error("mote_evidence_store_read_only");
    if (events.length === 0) return { status: "appended", events: 0 };
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existingRows = this.db.prepare("SELECT event_id,payload FROM mote_interaction_events").all() as Array<{ event_id: string; payload: string }>;
      const existing = new Map(existingRows.map((row) => [row.event_id, row.payload]));
      let matching = 0;
      const issues: Array<{ path: string; message: string }> = [];
      for (const event of events) {
        const prior = existing.get(event.eventId);
        if (prior === undefined) continue;
        matching += 1;
        if (canonical(JSON.parse(prior)) !== canonical(event)) issues.push({ path: "eventId", message: "mote_interaction_event_id_payload_conflict:" + event.eventId });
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
        return { status: "rejected", issues: [{ path: "eventId", message: "mote_interaction_partial_idempotency_set" }] };
      }
      const combined = [...this.events(), ...events];
      const validation = validateMoteInteractionStream(combined);
      if (!validation.ok) {
        this.db.exec("ROLLBACK");
        return { status: "rejected", issues: validation.issues };
      }
      this.validateReceiptBindings(events);
      const insert = this.db.prepare("INSERT INTO mote_interaction_events(event_id,interaction_id,type,payload,occurred_at) VALUES(?,?,?,?,?)");
      for (const envelope of events) {
        const event = envelope.event;
        const interactionId = event.type === "interaction_created" || event.type === "interaction_revised"
          ? event.snapshot.identity.interactionId : event.interactionId;
        insert.run(envelope.eventId, interactionId, event.type, JSON.stringify(envelope), envelope.occurredAt);
      }
      this.db.exec("COMMIT");
      return { status: "appended", events: events.length };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  authorityDigest(): string {
    const receipts = this.db.prepare("SELECT receipt_id,source,conversation_id,turn_id,context_digest,payload,requested_at FROM mote_context_receipts ORDER BY receipt_id").all();
    const events = this.db.prepare("SELECT seq,event_id,interaction_id,type,payload,occurred_at FROM mote_interaction_events ORDER BY seq").all();
    return createHash("sha256").update(JSON.stringify({ receipts, events }), "utf8").digest("hex");
  }

  backupTo(destinationPath: string): MoteEvidenceBackupReport {
    if (this.readOnly) throw new Error("mote_evidence_store_read_only");
    if (existsSync(destinationPath)) throw new Error("refusing to overwrite existing Mote evidence backup");
    this.db.prepare("VACUUM INTO ?").run(destinationPath);
    const copy = new DatabaseSync(destinationPath, { readOnly: true });
    try {
      const integrity = copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
      if (integrity.integrity_check !== "ok") throw new Error("Mote evidence backup failed integrity check");
      const schemaVersion = (copy.prepare("SELECT COALESCE(MAX(version),0) AS version FROM mote_evidence_migration_ledger").get() as { version: number }).version;
      if (schemaVersion !== this.schemaVersion) throw new Error("Mote evidence backup schema mismatch");
      return { path: destinationPath, integrity: "ok", schemaVersion };
    } finally {
      copy.close();
    }
  }

  close(): void {
    this.db.close();
  }
}
