import { createHash } from "node:crypto";

import type {
  MoteMemoryEventEnvelope,
  MoteMemoryEvidence,
  MoteMemoryScope,
  MoteMemorySourceRef,
  MoteMemoryVisibility,
} from "../../core/domain/memory-ledger.js";
import type {
  MoteMemoryGovernanceEnvelope,
  MoteProvenanceRoles,
  MoteSourceBasis,
} from "../../core/domain/memory-governance.js";
import type {
  MoteInterleavedMemoryEvent,
  SqliteMoteMemoryStore,
} from "../memory/sqlite/mote-memory-store.js";
import {
  normalizeDelosMigrationAudit,
  type DelosMigrationAuditMetadata,
} from "./migration-audit.js";

export interface DelosMemoryMigrationOptions {
  readonly legacyOwnerActor: string;
  readonly legacyAgentActor: string;
  readonly legacyAgentId: string;
  readonly legacySignalActor?: string;
  readonly legacyOwnerProposalOrigin?: string;
  readonly legacyAgentProposalOrigin?: string;
  readonly legacySignalProposalOrigin?: string;
}

export interface DelosMemoryMigrationSkipped {
  readonly stream: "memory" | "governance";
  readonly eventId: string;
  readonly type: string;
  readonly reason: string;
}

export interface DelosMemoryMigrationReceipt extends DelosMigrationAuditMetadata {
  readonly sourceSha256: string;
  readonly ordering: "stream_separated" | "global_seq";
  readonly sourceRows: number;
  readonly projectedMemoryEvents: number;
  readonly projectedGovernanceEvents: number;
  readonly skipped: readonly DelosMemoryMigrationSkipped[];
}

export interface ProjectedDelosMemoryMigration {
  readonly memoryEvents: readonly MoteMemoryEventEnvelope[];
  readonly governanceEvents: readonly MoteMemoryGovernanceEnvelope[];
  readonly receipt: DelosMemoryMigrationReceipt;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("delos_migration_object_required");
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("delos_migration_invalid_" + field);
  }
  return value;
}

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  return text(value, field);
}

function numberValue(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("delos_migration_invalid_" + field);
  }
  return value;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return "[" + value.map(canonical).join(",") + "]";
  }
  if (value !== null && typeof value === "object") {
    const item = value as Record<string, unknown>;
    return "{" + Object.keys(item)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + canonical(item[key]))
      .join(",") + "}";
  }
  return JSON.stringify(value);
}

function sha256(value: unknown): string {
  return createHash("sha256").update(canonical(value), "utf8").digest("hex");
}

function safeAgentId(raw: string): string {
  const candidate = raw.trim().toLowerCase();
  if (/^[a-z0-9][a-z0-9._:@/-]{0,511}$/u.test(candidate)) return candidate;
  return "legacy-agent:sha256-" +
    createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 24);
}

function sourceRef(
  value: unknown,
  options: DelosMemoryMigrationOptions,
  assistantAgentId = options.legacyAgentId,
): MoteMemorySourceRef {
  const source = record(value);
  const kind = text(source["kind"], "source_kind");

  if (kind === "conversation_message") {
    const role = text(source["role"], "source_role");
    const conversationId = text(source["conversationId"], "conversation_id");
    const messageId = text(source["messageId"], "message_id");
    if (role === "user") {
      return {
        kind: "conversation_message",
        conversationId,
        messageId,
        role: "owner",
      };
    }
    if (role === "assistant") {
      return {
        kind: "conversation_message",
        conversationId,
        messageId,
        role: "agent",
        agentId: safeAgentId(assistantAgentId),
      };
    }
    throw new Error("delos_migration_invalid_conversation_role");
  }

  if (kind === "manual_entry") {
    return {
      kind: "manual_entry",
      entryId: text(source["manualEntryId"], "manual_entry_id"),
    };
  }

  if (kind === "imported_record") {
    const author = text(source["author"], "import_author");
    const mappedAuthor =
      author === "user"
        ? "owner"
        : author === "assistant"
          ? "agent"
          : "unknown";
    return {
      kind: "imported_record",
      source: "legacy-import:" + text(source["importId"], "import_id"),
      recordId: text(source["recordLocator"], "record_locator"),
      author: mappedAuthor,
      ...(mappedAuthor === "agent"
        ? { agentId: safeAgentId(assistantAgentId) }
        : {}),
    };
  }

  throw new Error("delos_migration_unknown_source_kind");
}

function originAgentId(
  value: unknown,
  fallback: string,
): string {
  const origin = record(value);
  const family = text(origin["modelFamily"], "origin_model_family");
  const instance = optionalText(origin["instanceId"], "origin_instance");
  return safeAgentId(instance === undefined ? family : family + ":" + instance) ||
    safeAgentId(fallback);
}

function evidence(
  value: unknown,
  options: DelosMemoryMigrationOptions,
): MoteMemoryEvidence {
  const item = record(value);
  const kind = text(item["kind"], "evidence_kind");

  switch (kind) {
    case "user_statement":
      return {
        kind: "owner_statement",
        source: sourceRef(item["source"], options),
      };
    case "user_confirmation":
      return {
        kind: "owner_confirmation",
        source: sourceRef(item["source"], options),
      };
    case "model_inference": {
      const agentId = originAgentId(item["origin"], options.legacyAgentId);
      const confidence =
        item["confidence"] === undefined
          ? undefined
          : numberValue(item["confidence"], "confidence");
      const derived = item["derivedFrom"];
      return {
        kind: "agent_inference",
        agentId,
        ...(confidence === undefined ? {} : { confidence }),
        ...(derived === undefined
          ? {}
          : {
              derivedFrom: (Array.isArray(derived) ? derived : [])
                .map((ref) => sourceRef(ref, options, agentId)),
            }),
      };
    }
    case "assistant_dialogue": {
      const agentId = originAgentId(item["origin"], options.legacyAgentId);
      return {
        kind: "agent_dialogue",
        agentId,
        source: sourceRef(item["source"], options, agentId),
      };
    }
    case "imported": {
      const imported = sourceRef(item["source"], options);
      if (imported.kind !== "imported_record") {
        throw new Error("delos_migration_import_source_invalid");
      }
      const confidence =
        item["confidence"] === undefined
          ? undefined
          : numberValue(item["confidence"], "confidence");
      return {
        kind: "imported",
        source: imported,
        ...(confidence === undefined ? {} : { confidence }),
      };
    }
    default:
      throw new Error("delos_migration_unknown_evidence_kind");
  }
}

function visibility(
  value: unknown,
  options: DelosMemoryMigrationOptions,
): MoteMemoryVisibility {
  const scope = record(value);
  const kind = text(scope["kind"], "memory_visibility_kind");
  if (kind === "shared") return { kind: "shared" };
  if (kind === "model_private") {
    return {
      kind: "agent_private",
      agentId: safeAgentId(
        String(scope["modelFamily"] ?? options.legacyAgentId),
      ),
    };
  }
  throw new Error("delos_migration_unknown_memory_visibility");
}

interface LegacyAttributes {
  readonly scope?: string;
  readonly altId?: string | null;
}

function legacyAttributesByMemory(
  governance: readonly unknown[],
): ReadonlyMap<string, LegacyAttributes> {
  const result = new Map<string, LegacyAttributes>();
  for (const raw of governance) {
    const envelope = record(raw);
    const event = record(envelope["event"]);
    if (event["type"] !== "attributes_set") continue;
    const memoryId = text(event["memoryId"], "attributes_memory_id");
    result.set(memoryId, {
      ...(typeof event["scope"] === "string"
        ? { scope: event["scope"] }
        : {}),
      ...(event["auId"] === undefined
        ? {}
        : { altId: event["auId"] === null ? null : String(event["auId"]) }),
    });
  }
  return result;
}

function semanticScope(
  attributes: LegacyAttributes | undefined,
): MoteMemoryScope {
  switch (attributes?.scope) {
    case "project":
      return { kind: "project" };
    case "session":
      return { kind: "session" };
    case "relationship":
      return { kind: "domain", id: "relationship" };
    case "au":
      return {
        kind: "domain",
        id: "legacy-alt:" + (attributes.altId ?? "unknown"),
      };
    case "global":
    case undefined:
      return { kind: "global" };
    default:
      return {
        kind: "domain",
        id: "legacy-scope:" + String(attributes?.scope ?? "unknown"),
      };
  }
}

function mapActor(
  raw: unknown,
  options: DelosMemoryMigrationOptions,
): { kind: "owner" } | { kind: "agent"; id: string } | { kind: "system" } {
  const actor = text(raw, "governance_actor");
  if (actor === options.legacyOwnerActor) return { kind: "owner" };
  if (actor === options.legacyAgentActor) {
    return { kind: "agent", id: safeAgentId(options.legacyAgentId) };
  }
  if (actor === "system") return { kind: "system" };
  return {
    kind: "agent",
    id: safeAgentId("legacy-actor:" + actor),
  };
}

function role(
  value: unknown,
  options: DelosMemoryMigrationOptions,
): string | undefined {
  if (value === undefined) return undefined;
  const raw = String(value);
  if (raw === options.legacyOwnerActor) return "owner";
  if (raw === options.legacyAgentActor) return safeAgentId(options.legacyAgentId);
  if (options.legacySignalActor !== undefined && raw === options.legacySignalActor) {
    return "legacy-signal";
  }
  return "legacy:" + raw;
}

function sourceBasis(value: unknown): MoteSourceBasis | undefined {
  return value === "explicit" ||
    value === "observed" ||
    value === "inferred" ||
    value === "imported"
    ? value
    : value === "user_stated"
      ? "explicit"
      : undefined;
}

function provenance(
  value: unknown,
  options: DelosMemoryMigrationOptions,
): MoteProvenanceRoles {
  const item = record(value);
  const basis = sourceBasis(item["source_basis"]);
  const rawProposalOrigin = item["proposal_origin"];
  const proposalOrigin =
    rawProposalOrigin === "owner_request" ||
    (
      options.legacyOwnerProposalOrigin !== undefined &&
      rawProposalOrigin === options.legacyOwnerProposalOrigin
    )
      ? "owner_request"
      : rawProposalOrigin === "backfill"
        ? "backfill"
        : (
            options.legacySignalProposalOrigin !== undefined &&
            rawProposalOrigin === options.legacySignalProposalOrigin
          )
          ? "signal"
          : (
              options.legacyAgentProposalOrigin !== undefined &&
              rawProposalOrigin === options.legacyAgentProposalOrigin
            )
            ? "agent_proposal"
            : undefined;

  const mapped = (field: string): string | undefined =>
    role(item[field], options);

  return {
    ...(basis === undefined ? {} : { sourceBasis: basis }),
    ...(mapped("discovered_by") === undefined
      ? {}
      : { discoveredBy: mapped("discovered_by")! }),
    ...(mapped("requested_by") === undefined
      ? {}
      : { requestedBy: mapped("requested_by")! }),
    ...(mapped("proposed_by") === undefined
      ? {}
      : { proposedBy: mapped("proposed_by")! }),
    ...(mapped("authored_by") === undefined
      ? {}
      : { authoredBy: mapped("authored_by")! }),
    ...(mapped("reviewed_by") === undefined
      ? {}
      : { reviewedBy: mapped("reviewed_by")! }),
    ...(mapped("edited_by") === undefined
      ? {}
      : { editedBy: mapped("edited_by")! }),
    ...(proposalOrigin === undefined ? {} : { proposalOrigin }),
  };
}

function mapMemoryEvents(
  input: readonly unknown[],
  options: DelosMemoryMigrationOptions,
  skipped: DelosMemoryMigrationSkipped[],
): MoteMemoryEventEnvelope[] {
  const result: MoteMemoryEventEnvelope[] = [];

  for (const raw of input) {
    try {
      const envelope = record(raw);
      const event = record(envelope["event"]);
      const eventId = text(envelope["eventId"], "memory_event_id");
      const occurredAt = text(envelope["occurredAt"], "memory_occurred_at");
      const type = text(event["type"], "memory_event_type");
      const memoryId = text(event["memoryId"], "memory_id");

      if (type === "memory_created") {
        const mappedEvidence = evidence(event["evidence"], options);
        if (mappedEvidence.kind === "owner_confirmation") {
          throw new Error("creation_cannot_use_owner_confirmation");
        }
        result.push({
          schemaVersion: 1,
          eventId,
          occurredAt,
          event: {
            type: "memory_created",
            memoryId,
            content: text(event["content"], "memory_content"),
            evidence: mappedEvidence,
            scope: { kind: "global" },
            visibility: visibility(event["scope"], options),
          },
        });
        continue;
      }

      if (type === "memory_revised") {
        result.push({
          schemaVersion: 1,
          eventId,
          occurredAt,
          event: {
            type: "memory_revised",
            memoryId,
            revisionId: text(event["revisionId"], "revision_id"),
            revisionKind:
              event["revisionKind"] === "correction"
                ? "correction"
                : "amendment",
            content: text(event["content"], "memory_content"),
            evidence: evidence(event["evidence"], options),
            scope: { kind: "global" },
            visibility: visibility(event["scope"], options),
          },
        });
        continue;
      }

      if (type === "memory_superseded") {
        result.push({
          schemaVersion: 1,
          eventId,
          occurredAt,
          event: {
            type: "memory_superseded",
            memoryId,
            supersededByMemoryId: text(
              event["supersededByMemoryId"],
              "superseded_by",
            ),
            ...(typeof event["reason"] === "string"
              ? { reason: event["reason"] }
              : {}),
          },
        });
        continue;
      }

      if (type === "memory_deactivated") {
        result.push({
          schemaVersion: 1,
          eventId,
          occurredAt,
          event: {
            type: "memory_deactivated",
            memoryId,
            ...(typeof event["reason"] === "string"
              ? { reason: event["reason"] }
              : {}),
          },
        });
        continue;
      }

      throw new Error("unsupported_memory_event");
    } catch (error) {
      let eventId = "unknown";
      let type = "unknown";
      try {
        const envelope = record(raw);
        eventId = String(envelope["eventId"] ?? "unknown");
        type = String(record(envelope["event"])["type"] ?? "unknown");
      } catch {}
      skipped.push({
        stream: "memory",
        eventId,
        type,
        reason: error instanceof Error ? error.message : "migration_failed",
      });
    }
  }

  return result;
}

function mapGovernance(
  input: readonly unknown[],
  options: DelosMemoryMigrationOptions,
  skipped: DelosMemoryMigrationSkipped[],
): MoteMemoryGovernanceEnvelope[] {
  const result: MoteMemoryGovernanceEnvelope[] = [];

  for (const raw of input) {
    let eventId = "unknown";
    let type = "unknown";
    try {
      const envelope = record(raw);
      eventId = text(envelope["eventId"], "governance_event_id");
      const occurredAt = text(
        envelope["occurredAt"],
        "governance_occurred_at",
      );
      const actor = mapActor(envelope["actor"], options);
      const event = record(envelope["event"]);
      type = text(event["type"], "governance_event_type");
      const base = { eventId, occurredAt, actor };

      switch (type) {
        case "attributes_set": {
          const basis = sourceBasis(event["sourceBasis"]);
          const legacyScope: LegacyAttributes = {
            ...(typeof event["scope"] === "string"
              ? { scope: event["scope"] }
              : {}),
            ...(event["auId"] === undefined
              ? {}
              : {
                  altId:
                    event["auId"] === null
                      ? null
                      : String(event["auId"]),
                }),
          };

          let entityIdentity:
            | { aliases: readonly string[]; sourceEventId: string }
            | undefined;
          if (event["entityIdentity"] !== undefined) {
            if (actor.kind !== "owner") {
              throw new Error(
                "legacy automatic entity identity requires verifier-bound review",
              );
            }
            const identity = record(event["entityIdentity"]);
            if (!Array.isArray(identity["aliases"])) {
              throw new Error("legacy entity identity aliases invalid");
            }
            entityIdentity = {
              aliases: identity["aliases"].map((alias) => String(alias)),
              sourceEventId: text(
                identity["sourceEventId"],
                "entity_identity_source_event",
              ),
            };
          }

          result.push({
            ...base,
            event: {
              type: "attributes_set",
              memoryId: text(event["memoryId"], "memory_id"),
              title: text(event["title"], "title"),
              tags: Array.isArray(event["tags"])
                ? event["tags"].map((tag) => String(tag))
                : [],
              importance:
                event["importance"] === 3
                  ? 3
                  : event["importance"] === 2
                    ? 2
                    : 1,
              contentClass:
                event["sensitivity"] === "normal"
                  ? "standard"
                  : "restricted",
              scope: semanticScope(legacyScope),
              ...(basis === undefined ? {} : { sourceBasis: basis }),
              ...(entityIdentity === undefined
                ? {}
                : { entityIdentity }),
            },
          });
          break;
        }

        case "confirmed": {
          const by = String(event["by"] ?? "");
          if (
            by !== options.legacyOwnerActor &&
            by !== "both"
          ) {
            throw new Error("legacy confirmation lacks owner authority");
          }
          result.push({
            eventId,
            occurredAt,
            actor: { kind: "owner" },
            event: {
              type: "owner_confirmed",
              memoryId: text(event["memoryId"], "memory_id"),
            },
          });
          break;
        }

        case "provenance_set":
          result.push({
            ...base,
            event: {
              type: "provenance_set",
              memoryId: text(event["memoryId"], "memory_id"),
              roles: provenance(event["roles"], options),
            },
          });
          break;

        case "sealed":
        case "unsealed":
        case "retrieval_set": {
          if (actor.kind !== "owner") {
            throw new Error("legacy " + type + " lacks owner authority");
          }
          result.push({
            ...base,
            event:
              type === "retrieval_set"
                ? {
                    type: "retrieval_set",
                    memoryId: text(event["memoryId"], "memory_id"),
                    enabled: event["enabled"] === true,
                  }
                : {
                    type,
                    memoryId: text(event["memoryId"], "memory_id"),
                  },
          });
          break;
        }

        case "expiry_set":
          result.push({
            ...base,
            event: {
              type: "expiry_set",
              memoryId: text(event["memoryId"], "memory_id"),
              expiresAt:
                event["expiresAt"] === null
                  ? null
                  : text(event["expiresAt"], "expires_at"),
            },
          });
          break;

        case "policy_activated":
          result.push({
            eventId,
            occurredAt,
            actor: { kind: "system" },
            event: {
              type: "policy_activated",
              memoryId: text(event["memoryId"], "memory_id"),
              policyId: text(event["policyId"], "policy_id"),
              activationBasis: "owner_policy",
              sourceBasis:
                event["sourceBasis"] === "observed"
                  ? "observed"
                  : "explicit",
              generator: safeAgentId(
                String(event["generator"] ?? options.legacyAgentId),
              ),
            },
          });
          break;

        case "policy_revision_recorded":
          result.push({
            ...base,
            event: {
              type: "policy_revision_recorded",
              memoryId: text(event["memoryId"], "memory_id"),
              decisionId: text(event["decisionId"], "decision_id"),
              targetDigest: text(event["targetDigest"], "target_digest"),
              sourceSha256: text(event["sourceSha256"], "source_sha256"),
              preconditionDigest: text(
                event["preconditionDigest"],
                "precondition_digest",
              ),
            },
          });
          break;

        case "curation_decision_recorded":
          result.push({
            ...base,
            event: {
              type: "curation_decision_recorded",
              memoryId: text(event["memoryId"], "memory_id"),
              decisionId: text(event["decisionId"], "decision_id"),
              decisionSetId: text(event["decisionSetId"], "decision_set_id"),
              action:
                event["action"] === "RECLASSIFY_AU"
                  ? "RECLASSIFY_SCOPE"
                  : String(event["action"]) as
                      | "KEEP"
                      | "REVISE"
                      | "RECLASSIFY_SCOPE"
                      | "SUPERSEDE"
                      | "MERGE"
                      | "REVOKE"
                      | "EPISODIC_ONLY",
              targetDigest: text(event["targetDigest"], "target_digest"),
              preconditionDigest: text(
                event["preconditionDigest"],
                "precondition_digest",
              ),
            },
          });
          break;

        case "curation_batch_recorded":
          result.push({
            ...base,
            event: {
              type: "curation_batch_recorded",
              decisionSetId: text(
                event["decisionSetId"],
                "decision_set_id",
              ),
              decisionSetSha256: text(
                event["decisionSetSha256"],
                "decision_set_sha256",
              ),
              decisionIds: Array.isArray(event["decisionIds"])
                ? event["decisionIds"].map((id) => String(id))
                : [],
            },
          });
          break;

        case "owner_policy_set":
          if (actor.kind === "agent") {
            throw new Error("legacy agent cannot author owner policy");
          }
          result.push({
            ...base,
            actor: actor.kind === "owner"
              ? { kind: "owner" }
              : { kind: "system" },
            event: {
              type: "owner_policy_set",
              policyId: text(event["policyId"], "policy_id"),
              authority: "owner_global_policy",
              effectiveFrom: text(
                event["effectiveFrom"],
                "effective_from",
              ),
              manualPerMemoryApprovalRequired:
                event["manualPerCardApprovalRequired"] === true,
              ownerCanViewEditRevoke:
                event["ownerCanViewEditRevoke"] === true,
              authorityRef: text(event["authorityRef"], "authority_ref"),
            },
          });
          break;

        case "prior_proposed":
          result.push({
            ...base,
            event: {
              type: "prior_proposed",
              key: text(event["key"], "prior_key"),
              body: text(event["body"], "prior_body"),
              tokenEst: numberValue(event["tokenEst"], "prior_tokens"),
              changelog: text(event["changelog"], "prior_changelog"),
              ...(event["expiresAt"] === undefined
                ? {}
                : {
                    expiresAt:
                      event["expiresAt"] === null
                        ? null
                        : text(event["expiresAt"], "prior_expiry"),
                  }),
            },
          });
          break;

        case "prior_approved": {
          const by = String(event["by"] ?? "");
          if (
            by !== options.legacyOwnerActor &&
            by !== "both"
          ) {
            throw new Error("legacy prior approval lacks owner authority");
          }
          result.push({
            eventId,
            occurredAt,
            actor: { kind: "owner" },
            event: {
              type: "prior_approved",
              key: text(event["key"], "prior_key"),
            },
          });
          break;
        }

        default:
          throw new Error("unsupported_governance_event");
      }
    } catch (error) {
      skipped.push({
        stream: "governance",
        eventId,
        type,
        reason: error instanceof Error ? error.message : "migration_failed",
      });
    }
  }

  return result;
}

export function projectDelosMemoryMigration(input: {
  readonly memoryEvents: readonly unknown[];
  readonly governanceEvents: readonly unknown[];
  readonly options: DelosMemoryMigrationOptions;
  readonly audit: DelosMigrationAuditMetadata;
}): ProjectedDelosMemoryMigration {
  const audit = normalizeDelosMigrationAudit(input.audit);
  const skipped: DelosMemoryMigrationSkipped[] = [];
  const memoryEvents = mapMemoryEvents(
    input.memoryEvents,
    input.options,
    skipped,
  );
  const governanceEvents = mapGovernance(
    input.governanceEvents,
    input.options,
    skipped,
  );
  return {
    memoryEvents,
    governanceEvents,
    receipt: {
      ...audit,
      sourceSha256: sha256({
        memoryEvents: input.memoryEvents,
        governanceEvents: input.governanceEvents,
      }),
      ordering: "stream_separated",
      sourceRows: input.memoryEvents.length + input.governanceEvents.length,
      projectedMemoryEvents: memoryEvents.length,
      projectedGovernanceEvents: governanceEvents.length,
      skipped,
    },
  };
}

export function importDelosMemoryMigration(input: {
  readonly store: Pick<SqliteMoteMemoryStore, "appendJoint">;
  readonly memoryEvents: readonly unknown[];
  readonly governanceEvents: readonly unknown[];
  readonly options: DelosMemoryMigrationOptions;
  readonly audit: DelosMigrationAuditMetadata;
}) {
  const projected = projectDelosMemoryMigration(input);
  const outcome = input.store.appendJoint(
    projected.memoryEvents,
    projected.governanceEvents,
  );
  return {
    outcome,
    receipt: projected.receipt,
  };
}


export interface DelosMemoryLogRow {
  readonly seq: number;
  readonly subjectKind: string;
  readonly payload: unknown;
}

export interface ProjectedDelosMemoryLogMigration {
  readonly events: readonly MoteInterleavedMemoryEvent[];
  readonly receipt: DelosMemoryMigrationReceipt;
}

/**
 * Preferred full-fidelity migration input: the unified Delos memory_events
 * ledger in its authoritative global seq order. Stream-separated exports are
 * still supported above for compatibility, but they cannot prove cross-stream
 * historical prefixes.
 */
export function projectDelosMemoryLogMigration(input: {
  readonly rows: readonly DelosMemoryLogRow[];
  readonly options: DelosMemoryMigrationOptions;
  readonly audit: DelosMigrationAuditMetadata;
}): ProjectedDelosMemoryLogMigration {
  const audit = normalizeDelosMigrationAudit(input.audit);
  const rows = [...input.rows].sort((left, right) => left.seq - right.seq);
  const seenSeq = new Set<number>();
  const skipped: DelosMemoryMigrationSkipped[] = [];
  const events: MoteInterleavedMemoryEvent[] = [];

  for (const row of rows) {
    if (!Number.isSafeInteger(row.seq) || row.seq < 1 || seenSeq.has(row.seq)) {
      throw new Error("delos_migration_invalid_global_seq");
    }
    seenSeq.add(row.seq);

    if (row.subjectKind === "memory") {
      const projected = mapMemoryEvents(
        [row.payload],
        input.options,
        skipped,
      );
      if (projected.length === 1) {
        events.push({
          stream: "memory",
          envelope: projected[0]!,
        });
      }
      continue;
    }

    if (row.subjectKind === "governance" || row.subjectKind === "prior") {
      const projected = mapGovernance(
        [row.payload],
        input.options,
        skipped,
      );
      if (projected.length === 1) {
        events.push({
          stream: "governance",
          envelope: projected[0]!,
        });
      }
      continue;
    }

    skipped.push({
      stream: "governance",
      eventId: "seq:" + row.seq,
      type: "unknown_subject_kind",
      reason: "unsupported legacy subject kind: " + row.subjectKind,
    });
  }

  return {
    events,
    receipt: {
      ...audit,
      sourceSha256: sha256(rows),
      ordering: "global_seq",
      sourceRows: rows.length,
      projectedMemoryEvents: events.filter(
        (event) => event.stream === "memory",
      ).length,
      projectedGovernanceEvents: events.filter(
        (event) => event.stream === "governance",
      ).length,
      skipped,
    },
  };
}

export function importDelosMemoryLogMigration(input: {
  readonly store: Pick<SqliteMoteMemoryStore, "appendInterleaved">;
  readonly rows: readonly DelosMemoryLogRow[];
  readonly options: DelosMemoryMigrationOptions;
  readonly audit: DelosMigrationAuditMetadata;
}) {
  const projected = projectDelosMemoryLogMigration(input);
  const outcome = input.store.appendInterleaved(projected.events);
  return {
    outcome,
    receipt: projected.receipt,
  };
}
