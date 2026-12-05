import { createHash } from "node:crypto";

export const MOTE_INTERACTION_SCHEMA_VERSION = 1 as const;
export const MOTE_CONTEXT_RECEIPT_SCHEMA_VERSION = 1 as const;

export type MoteEvidenceScope =
  | { readonly kind: "global" }
  | { readonly kind: "project"; readonly id: string }
  | { readonly kind: "domain"; readonly id: string };

export type MoteEvidenceMessage =
  | {
      readonly messageId: string;
      readonly role: "user" | "assistant";
      readonly kind: "text";
      readonly content: string;
      readonly occurredAt: string;
      readonly contentSha256: string;
    }
  | {
      readonly messageId: string;
      readonly role: "user" | "assistant";
      readonly kind: "opaque_media";
      readonly mediaType: string;
      readonly occurredAt: string;
      readonly contentSha256: string | null;
    };

export interface MoteInteractionIdentity {
  readonly interactionId: string;
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
}

export interface MoteContextReference {
  readonly kind: "memory" | "episode" | "current" | "interest" | "activity";
  readonly id: string;
  readonly versionHash: string | null;
  readonly sourceHash: string | null;
  readonly scope: MoteEvidenceScope;
}

export interface MoteContextReceipt {
  readonly schemaVersion: typeof MOTE_CONTEXT_RECEIPT_SCHEMA_VERSION;
  readonly receiptId: string;
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly requestedAt: string;
  readonly querySha256: string;
  readonly scope: MoteEvidenceScope;
  readonly references: readonly MoteContextReference[];
  readonly contextDigest: string;
}

export interface MoteInteractionSnapshot {
  readonly schemaVersion: typeof MOTE_INTERACTION_SCHEMA_VERSION;
  readonly identity: MoteInteractionIdentity;
  readonly userMessage: MoteEvidenceMessage;
  readonly assistantMessage: MoteEvidenceMessage;
  readonly scope: MoteEvidenceScope;
  readonly sourceRevision: string;
  readonly sourceDigest: string;
  readonly contextReceiptId: string;
  readonly contextReceiptDigest: string;
}

export type MoteInteractionEvent =
  | { readonly type: "interaction_created"; readonly snapshot: MoteInteractionSnapshot }
  | {
      readonly type: "interaction_revised";
      readonly snapshot: MoteInteractionSnapshot;
      readonly reason: "source_correction" | "owner_correction";
    }
  | { readonly type: "interaction_withdrawn"; readonly interactionId: string; readonly reason: string }
  | { readonly type: "interaction_restored"; readonly interactionId: string; readonly reason: string };

export interface MoteInteractionEventEnvelope {
  readonly schemaVersion: typeof MOTE_INTERACTION_SCHEMA_VERSION;
  readonly eventId: string;
  readonly occurredAt: string;
  readonly event: MoteInteractionEvent;
}

export type MoteInteractionLifecycle = "active" | "withdrawn";

export interface MoteInteractionRecord {
  readonly interactionId: string;
  readonly snapshot: MoteInteractionSnapshot;
  readonly lifecycle: MoteInteractionLifecycle;
  readonly history: readonly MoteInteractionEventEnvelope[];
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;

function plain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function id(value: unknown, code: string, max = 512): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max || !ID.test(value)) {
    throw new Error(code);
  }
  return value.trim();
}

function bounded(value: unknown, code: string, max: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || Array.from(value).length > max) {
    throw new Error(code);
  }
  return value.trim();
}

function instant(value: unknown, code: string): string {
  if (typeof value !== "string") throw new Error(code);
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) throw new Error(code);
  return value;
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (plain(value)) {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, stable(value[key])]),
    );
  }
  return value;
}

export function canonicalMoteEvidenceJson(value: unknown): string {
  return JSON.stringify(stable(value));
}

function scope(value: unknown): MoteEvidenceScope {
  if (!plain(value) || typeof value["kind"] !== "string") throw new Error("mote_evidence_scope_invalid");
  if (value["kind"] === "global") return { kind: "global" };
  if (value["kind"] === "project" || value["kind"] === "domain") {
    return { kind: value["kind"], id: id(value["id"], "mote_evidence_scope_id_invalid", 256) };
  }
  throw new Error("mote_evidence_scope_invalid");
}

function message(value: unknown, role: "user" | "assistant"): MoteEvidenceMessage {
  if (!plain(value) || value["role"] !== role) throw new Error("mote_evidence_message_invalid");
  const kind = value["kind"];
  const messageId = id(value["messageId"], "mote_evidence_message_id_invalid");
  const occurredAt = instant(value["occurredAt"], "mote_evidence_message_time_invalid");
  if (kind === "text") {
    const content = bounded(value["content"], "mote_evidence_message_content_invalid", 100_000);
    const contentSha256 = bounded(value["contentSha256"], "mote_evidence_message_hash_invalid", 64);
    if (!SHA256.test(contentSha256) || contentSha256 !== hash(content)) {
      throw new Error("mote_evidence_message_hash_mismatch");
    }
    return { messageId, role, kind, content, occurredAt, contentSha256 };
  }
  if (kind === "opaque_media") {
    const mediaType = bounded(value["mediaType"], "mote_evidence_media_type_invalid", 256);
    const contentSha256 = value["contentSha256"] === null || value["contentSha256"] === undefined
      ? null
      : bounded(value["contentSha256"], "mote_evidence_message_hash_invalid", 64);
    if (contentSha256 !== null && !SHA256.test(contentSha256)) throw new Error("mote_evidence_message_hash_invalid");
    return { messageId, role, kind, mediaType, occurredAt, contentSha256 };
  }
  throw new Error("mote_evidence_message_kind_invalid");
}

export function deriveMoteInteractionId(input: {
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
}): string {
  const source = id(input.source, "mote_evidence_source_invalid");
  const conversationId = id(input.conversationId, "mote_evidence_conversation_invalid");
  const turnId = id(input.turnId, "mote_evidence_turn_invalid");
  return "ix-" + hash(["mote-interaction/v1", source, conversationId, turnId].join("\u0000")).slice(0, 32);
}

export function deriveMoteContextReceiptId(input: {
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
}): string {
  const source = id(input.source, "mote_evidence_source_invalid");
  const conversationId = id(input.conversationId, "mote_evidence_conversation_invalid");
  const turnId = id(input.turnId, "mote_evidence_turn_invalid");
  return "cr-" + hash(["mote-context-receipt/v1", source, conversationId, turnId].join("\u0000")).slice(0, 32);
}

function reference(value: unknown): MoteContextReference {
  if (!plain(value)) throw new Error("mote_context_reference_invalid");
  const kind = value["kind"];
  if (kind !== "memory" && kind !== "episode" && kind !== "current" && kind !== "interest" && kind !== "activity") {
    throw new Error("mote_context_reference_kind_invalid");
  }
  const versionHash = value["versionHash"] === null || value["versionHash"] === undefined
    ? null : bounded(value["versionHash"], "mote_context_reference_version_invalid", 512);
  const sourceHash = value["sourceHash"] === null || value["sourceHash"] === undefined
    ? null : bounded(value["sourceHash"], "mote_context_reference_source_invalid", 512);
  return {
    kind,
    id: id(value["id"], "mote_context_reference_id_invalid"),
    versionHash,
    sourceHash,
    scope: scope(value["scope"]),
  };
}

export function validateMoteContextReceipt(value: unknown): MoteContextReceipt {
  if (!plain(value) || value["schemaVersion"] !== MOTE_CONTEXT_RECEIPT_SCHEMA_VERSION) {
    throw new Error("mote_context_receipt_invalid");
  }
  const source = id(value["source"], "mote_evidence_source_invalid");
  const conversationId = id(value["conversationId"], "mote_evidence_conversation_invalid");
  const turnId = id(value["turnId"], "mote_evidence_turn_invalid");
  const receiptId = deriveMoteContextReceiptId({ source, conversationId, turnId });
  if (value["receiptId"] !== receiptId) throw new Error("mote_context_receipt_identity_mismatch");
  const requestedAt = instant(value["requestedAt"], "mote_context_receipt_time_invalid");
  const querySha256 = bounded(value["querySha256"], "mote_context_receipt_query_hash_invalid", 64);
  if (!SHA256.test(querySha256)) throw new Error("mote_context_receipt_query_hash_invalid");
  if (!Array.isArray(value["references"]) || value["references"].length > 256) throw new Error("mote_context_receipt_references_invalid");
  const references = value["references"].map(reference);
  const refKeys = references.map((entry) => `${entry.kind}:${entry.id}:${entry.versionHash ?? ""}:${entry.sourceHash ?? ""}`);
  if (new Set(refKeys).size !== refKeys.length) throw new Error("mote_context_receipt_reference_duplicate");
  const current = {
    schemaVersion: MOTE_CONTEXT_RECEIPT_SCHEMA_VERSION,
    receiptId,
    source,
    conversationId,
    turnId,
    requestedAt,
    querySha256,
    scope: scope(value["scope"]),
    references,
  };
  const contextDigest = hash(canonicalMoteEvidenceJson(current));
  if (value["contextDigest"] !== contextDigest) throw new Error("mote_context_receipt_digest_mismatch");
  return { ...current, contextDigest };
}

export function moteContextReceiptDigest(receipt: MoteContextReceipt): string {
  return hash(canonicalMoteEvidenceJson(validateMoteContextReceipt(receipt)));
}

export function buildMoteContextReceipt(input: {
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly requestedAt: string;
  readonly query: string;
  readonly scope: MoteEvidenceScope;
  readonly references: readonly MoteContextReference[];
}): MoteContextReceipt {
  const source = id(input.source, "mote_evidence_source_invalid");
  const conversationId = id(input.conversationId, "mote_evidence_conversation_invalid");
  const turnId = id(input.turnId, "mote_evidence_turn_invalid");
  const current = {
    schemaVersion: MOTE_CONTEXT_RECEIPT_SCHEMA_VERSION,
    receiptId: deriveMoteContextReceiptId({ source, conversationId, turnId }),
    source,
    conversationId,
    turnId,
    requestedAt: instant(input.requestedAt, "mote_context_receipt_time_invalid"),
    querySha256: hash(bounded(input.query, "mote_context_receipt_query_invalid", 4000)),
    scope: scope(input.scope),
    references: input.references.map(reference),
  };
  return validateMoteContextReceipt({
    ...current,
    contextDigest: hash(canonicalMoteEvidenceJson(current)),
  });
}

export function validateMoteInteractionSnapshot(value: unknown): MoteInteractionSnapshot {
  if (!plain(value) || value["schemaVersion"] !== MOTE_INTERACTION_SCHEMA_VERSION) {
    throw new Error("mote_interaction_snapshot_invalid");
  }
  const source = id(value["identity"] && plain(value["identity"]) ? value["identity"]["source"] : undefined, "mote_evidence_source_invalid");
  const conversationId = id(value["identity"] && plain(value["identity"]) ? value["identity"]["conversationId"] : undefined, "mote_evidence_conversation_invalid");
  const turnId = id(value["identity"] && plain(value["identity"]) ? value["identity"]["turnId"] : undefined, "mote_evidence_turn_invalid");
  const interactionId = deriveMoteInteractionId({ source, conversationId, turnId });
  if (!plain(value["identity"]) || value["identity"]["interactionId"] !== interactionId) throw new Error("mote_interaction_identity_mismatch");
  const userMessage = message(value["userMessage"], "user");
  const assistantMessage = message(value["assistantMessage"], "assistant");
  const interactionScope = scope(value["scope"]);
  const sourceRevision = bounded(value["sourceRevision"], "mote_interaction_source_revision_invalid", 512);
  const sourceDigest = bounded(value["sourceDigest"], "mote_interaction_source_digest_invalid", 64);
  if (!SHA256.test(sourceDigest)) throw new Error("mote_interaction_source_digest_invalid");
  const contextReceiptId = id(value["contextReceiptId"], "mote_context_receipt_id_invalid");
  const contextReceiptDigest = bounded(value["contextReceiptDigest"], "mote_context_receipt_digest_invalid", 64);
  if (!SHA256.test(contextReceiptDigest)) throw new Error("mote_context_receipt_digest_invalid");
  const current = {
    schemaVersion: MOTE_INTERACTION_SCHEMA_VERSION,
    identity: { interactionId, source, conversationId, turnId },
    userMessage,
    assistantMessage,
    scope: interactionScope,
    sourceRevision,
    contextReceiptId,
    contextReceiptDigest,
  };
  const expectedSourceDigest = hash(canonicalMoteEvidenceJson(current));
  if (sourceDigest !== expectedSourceDigest) throw new Error("mote_interaction_source_digest_mismatch");
  return { ...current, sourceDigest };
}

export function buildMoteInteractionSnapshot(input: {
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly userMessage: MoteEvidenceMessage;
  readonly assistantMessage: MoteEvidenceMessage;
  readonly scope: MoteEvidenceScope;
  readonly sourceRevision: string;
  readonly contextReceipt: MoteContextReceipt;
}): MoteInteractionSnapshot {
  const interactionId = deriveMoteInteractionId(input);
  const contextReceipt = validateMoteContextReceipt(input.contextReceipt);
  if (
    contextReceipt.source !== input.source ||
    contextReceipt.conversationId !== input.conversationId ||
    contextReceipt.turnId !== input.turnId
  ) throw new Error("mote_interaction_receipt_identity_mismatch");
  const current = {
    schemaVersion: MOTE_INTERACTION_SCHEMA_VERSION,
    identity: {
      interactionId,
      source: id(input.source, "mote_evidence_source_invalid"),
      conversationId: id(input.conversationId, "mote_evidence_conversation_invalid"),
      turnId: id(input.turnId, "mote_evidence_turn_invalid"),
    },
    userMessage: message(input.userMessage, "user"),
    assistantMessage: message(input.assistantMessage, "assistant"),
    scope: scope(input.scope),
    sourceRevision: bounded(input.sourceRevision, "mote_interaction_source_revision_invalid", 512),
    contextReceiptId: contextReceipt.receiptId,
    contextReceiptDigest: moteContextReceiptDigest(contextReceipt),
  };
  return validateMoteInteractionSnapshot({
    ...current,
    sourceDigest: hash(canonicalMoteEvidenceJson(current)),
  });
}

export function validateMoteInteractionStream(
  stream: readonly MoteInteractionEventEnvelope[],
): { readonly ok: true } | { readonly ok: false; readonly issues: readonly { readonly path: string; readonly message: string }[] } {
  const issues: Array<{ path: string; message: string }> = [];
  const eventIds = new Set<string>();
  const state = new Map<string, MoteInteractionLifecycle>();
  stream.forEach((envelope, index) => {
    const path = `$[${index}]`;
    try {
      if (!plain(envelope) || envelope.schemaVersion !== MOTE_INTERACTION_SCHEMA_VERSION) throw new Error("mote_interaction_schema_invalid");
      const eventId = id(envelope.eventId, "mote_interaction_event_id_invalid");
      if (eventIds.has(eventId)) throw new Error("mote_interaction_duplicate_event_id");
      eventIds.add(eventId);
      instant(envelope.occurredAt, "mote_interaction_event_time_invalid");
      const event = envelope.event;
      if (!plain(event) || typeof event.type !== "string") throw new Error("mote_interaction_event_invalid");
      if (event.type === "interaction_created" || event.type === "interaction_revised") {
        const snapshot = validateMoteInteractionSnapshot(event.snapshot);
        const previous = state.get(snapshot.identity.interactionId);
        if (event.type === "interaction_created") {
          if (previous !== undefined) throw new Error("mote_interaction_already_created");
          state.set(snapshot.identity.interactionId, "active");
        } else {
          if (previous === undefined) throw new Error("mote_interaction_revision_missing");
          if (previous === "withdrawn") throw new Error("mote_interaction_revision_withdrawn");
        }
        return;
      }
      const interactionId = id(event.interactionId, "mote_interaction_id_invalid");
      const previous = state.get(interactionId);
      if (previous === undefined) throw new Error("mote_interaction_missing");
      if (event.type === "interaction_withdrawn") {
        if (previous === "withdrawn") throw new Error("mote_interaction_already_withdrawn");
        state.set(interactionId, "withdrawn");
        bounded(event.reason, "mote_interaction_reason_invalid", 512);
      } else if (event.type === "interaction_restored") {
        if (previous !== "withdrawn") throw new Error("mote_interaction_not_withdrawn");
        state.set(interactionId, "active");
        bounded(event.reason, "mote_interaction_reason_invalid", 512);
      } else {
        throw new Error("mote_interaction_event_type_invalid");
      }
    } catch (error) {
      issues.push({ path, message: error instanceof Error ? error.message : "mote_interaction_invalid" });
    }
  });
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

export function foldMoteInteractionEvents(
  stream: readonly MoteInteractionEventEnvelope[],
): { readonly records: readonly MoteInteractionRecord[] } {
  const validation = validateMoteInteractionStream(stream);
  if (!validation.ok) throw new Error("mote_interaction_stream_invalid:" + validation.issues[0]?.message);
  const records = new Map<string, MoteInteractionRecord>();
  for (const envelope of stream) {
    const event = envelope.event;
    if (event.type === "interaction_created" || event.type === "interaction_revised") {
      const id = event.snapshot.identity.interactionId;
      const prior = records.get(id);
      records.set(id, {
        interactionId: id,
        snapshot: structuredClone(event.snapshot),
        lifecycle: prior?.lifecycle ?? "active",
        history: [...(prior?.history ?? []), structuredClone(envelope)],
      });
    } else {
      const prior = records.get(event.interactionId)!;
      records.set(event.interactionId, {
        ...prior,
        lifecycle: event.type === "interaction_withdrawn" ? "withdrawn" : "active",
        history: [...prior.history, structuredClone(envelope)],
      });
    }
  }
  return { records: [...records.values()].map((record) => structuredClone(record)) };
}
