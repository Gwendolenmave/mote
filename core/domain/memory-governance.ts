import {
  validMoteEntityIdentity,
  type MoteEntityIdentity,
} from "./memory-entity-identity.js";
import type { MoteMemoryScope } from "./memory-ledger.js";
import { moteActorKey, type MoteActor } from "./mote-actor.js";

export type MoteSourceBasis = "explicit" | "observed" | "inferred" | "imported";
export type MoteProposalOrigin =
  | "owner_request"
  | "agent_proposal"
  | "signal"
  | "backfill";

export interface MoteProvenanceRoles {
  readonly sourceBasis?: MoteSourceBasis;
  readonly discoveredBy?: string;
  readonly requestedBy?: string;
  readonly proposedBy?: string;
  readonly authoredBy?: string;
  readonly reviewedBy?: string;
  readonly editedBy?: string;
  readonly proposalOrigin?: MoteProposalOrigin;
}

export interface MoteMemoryAttributesSetEvent {
  readonly type: "attributes_set";
  readonly memoryId: string;
  readonly title: string;
  readonly tags: readonly string[];
  readonly importance: 1 | 2 | 3;
  readonly contentClass: "standard" | "restricted";
  readonly scope?: MoteMemoryScope;
  readonly sourceBasis?: MoteSourceBasis;
  readonly entityIdentity?: MoteEntityIdentity;
}

export interface MoteMemoryOwnerConfirmedEvent {
  readonly type: "owner_confirmed";
  readonly memoryId: string;
}

export interface MoteMemoryProvenanceSetEvent {
  readonly type: "provenance_set";
  readonly memoryId: string;
  readonly roles: MoteProvenanceRoles;
}

export interface MoteMemorySealedEvent {
  readonly type: "sealed";
  readonly memoryId: string;
}

export interface MoteMemoryUnsealedEvent {
  readonly type: "unsealed";
  readonly memoryId: string;
}

export interface MoteMemoryExpirySetEvent {
  readonly type: "expiry_set";
  readonly memoryId: string;
  readonly expiresAt: string | null;
}

export interface MoteMemoryRetrievalSetEvent {
  readonly type: "retrieval_set";
  readonly memoryId: string;
  readonly enabled: boolean;
}

export interface MoteMemoryPolicyActivatedEvent {
  readonly type: "policy_activated";
  readonly memoryId: string;
  readonly policyId: string;
  readonly activationBasis: "owner_policy";
  readonly sourceBasis: "explicit" | "observed";
  readonly generator: string;
}

export interface MotePolicyRevisionRecordedEvent {
  readonly type: "policy_revision_recorded";
  readonly memoryId: string;
  readonly decisionId: string;
  readonly targetDigest: string;
  readonly sourceSha256: string;
  readonly preconditionDigest: string;
}

export type MoteCurationAction =
  | "KEEP"
  | "REVISE"
  | "RECLASSIFY_SCOPE"
  | "SUPERSEDE"
  | "MERGE"
  | "REVOKE"
  | "EPISODIC_ONLY";

export interface MoteCurationDecisionRecordedEvent {
  readonly type: "curation_decision_recorded";
  readonly memoryId: string;
  readonly decisionId: string;
  readonly decisionSetId: string;
  readonly action: MoteCurationAction;
  readonly targetDigest: string;
  readonly preconditionDigest: string;
}

export interface MoteCurationBatchRecordedEvent {
  readonly type: "curation_batch_recorded";
  readonly decisionSetId: string;
  readonly decisionSetSha256: string;
  readonly decisionIds: readonly string[];
}

export interface MoteOwnerPolicySetEvent {
  readonly type: "owner_policy_set";
  readonly policyId: string;
  readonly authority: "owner_global_policy";
  readonly effectiveFrom: string;
  readonly manualPerMemoryApprovalRequired: boolean;
  readonly ownerCanViewEditRevoke: boolean;
  readonly authorityRef: string;
}

export interface MotePriorProposedEvent {
  readonly type: "prior_proposed";
  readonly key: string;
  readonly body: string;
  readonly tokenEst: number;
  readonly changelog: string;
  readonly expiresAt?: string | null;
}

export interface MotePriorApprovedEvent {
  readonly type: "prior_approved";
  readonly key: string;
}

export type MoteMemoryGovernanceEvent =
  | MoteMemoryAttributesSetEvent
  | MoteMemoryOwnerConfirmedEvent
  | MoteMemoryProvenanceSetEvent
  | MoteMemorySealedEvent
  | MoteMemoryUnsealedEvent
  | MoteMemoryExpirySetEvent
  | MoteMemoryRetrievalSetEvent
  | MoteMemoryPolicyActivatedEvent
  | MotePolicyRevisionRecordedEvent
  | MoteCurationDecisionRecordedEvent
  | MoteCurationBatchRecordedEvent
  | MoteOwnerPolicySetEvent
  | MotePriorProposedEvent
  | MotePriorApprovedEvent;

export interface MoteMemoryGovernanceEnvelope {
  readonly eventId: string;
  readonly occurredAt: string;
  readonly actor: MoteActor;
  readonly event: MoteMemoryGovernanceEvent;
}

export interface MoteMemoryGovernanceOverlay {
  readonly title: string | null;
  readonly tags: readonly string[];
  readonly importance: 1 | 2 | 3;
  readonly contentClass: "standard" | "restricted";
  readonly sourceBasis: MoteSourceBasis | null;
  readonly approvalState: "candidate" | "owner_confirmed" | "policy_activated";
  readonly sealState: "unsealed" | "sealed";
  readonly expiresAt: string | null;
  readonly retrievalOverride: boolean | null;
  readonly provenance: MoteProvenanceRoles | null;
  readonly scopeOverride: MoteMemoryScope | null;
  readonly entityIdentity: MoteEntityIdentity | null;
  readonly activation: {
    readonly policyId: string;
    readonly sourceBasis: "explicit" | "observed";
    readonly generator: string;
  } | null;
}

export interface MoteOwnerPolicyCurrent {
  readonly policyId: string;
  readonly authority: "owner_global_policy";
  readonly effectiveFrom: string;
  readonly manualPerMemoryApprovalRequired: boolean;
  readonly ownerCanViewEditRevoke: boolean;
  readonly authorityRef: string;
}

export interface MotePriorCurrent {
  readonly key: string;
  readonly version: number;
  readonly body: string;
  readonly tokenEst: number;
  readonly changelog: string;
  readonly expiresAt: string | null;
}

export interface FoldedMoteMemoryGovernance {
  readonly overlays: ReadonlyMap<string, MoteMemoryGovernanceOverlay>;
  readonly priors: ReadonlyMap<string, MotePriorCurrent>;
  readonly policies: ReadonlyMap<string, MoteOwnerPolicyCurrent>;
}

export interface MoteGovernanceValidationIssue {
  readonly path: string;
  readonly message: string;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u;
const SHA256 = /^[0-9a-f]{64}$/u;

function validId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

function validInstant(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value;
}

function validMemoryScope(value: unknown): value is MoteMemoryScope {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const scope = value as Partial<MoteMemoryScope>;
  switch (scope.kind) {
    case "global":
      return true;
    case "project":
    case "session":
      return scope.id === undefined || validId(scope.id);
    case "domain":
      return validId(scope.id);
    default:
      return false;
  }
}

function ownerOnly(event: MoteMemoryGovernanceEvent): boolean {
  return event.type === "owner_confirmed" ||
    event.type === "sealed" ||
    event.type === "unsealed" ||
    event.type === "retrieval_set" ||
    event.type === "prior_approved";
}

function targetMemoryId(event: MoteMemoryGovernanceEvent): string | null {
  switch (event.type) {
    case "attributes_set":
    case "owner_confirmed":
    case "provenance_set":
    case "sealed":
    case "unsealed":
    case "expiry_set":
    case "retrieval_set":
    case "policy_activated":
    case "policy_revision_recorded":
    case "curation_decision_recorded":
      return event.memoryId;
    case "curation_batch_recorded":
    case "owner_policy_set":
    case "prior_proposed":
    case "prior_approved":
      return null;
  }
}

export function validateMoteMemoryGovernanceStream(
  stream: readonly MoteMemoryGovernanceEnvelope[],
): { readonly ok: true } | {
  readonly ok: false;
  readonly issues: readonly MoteGovernanceValidationIssue[];
} {
  const issues: MoteGovernanceValidationIssue[] = [];
  const eventIds = new Set<string>();
  const policies = new Set<string>();
  const pendingPriors = new Set<string>();

  stream.forEach((envelope, index) => {
    const path = `$[${index}]`;
    if (!validId(envelope.eventId)) {
      issues.push({ path: `${path}.eventId`, message: "invalid event id" });
    } else if (eventIds.has(envelope.eventId)) {
      issues.push({ path: `${path}.eventId`, message: "duplicate event id" });
    } else {
      eventIds.add(envelope.eventId);
    }
    if (!validInstant(envelope.occurredAt)) {
      issues.push({ path: `${path}.occurredAt`, message: "invalid UTC timestamp" });
    }
    let actor: string;
    try {
      actor = moteActorKey(envelope.actor);
    } catch {
      actor = "invalid";
      issues.push({ path: `${path}.actor`, message: "invalid actor" });
    }
    const event = envelope.event;

    if (ownerOnly(event) && actor !== "owner") {
      issues.push({
        path: `${path}.actor`,
        message: `${event.type} requires the owner actor`,
      });
    }

    const memoryId = targetMemoryId(event);
    if (memoryId !== null && !validId(memoryId)) {
      issues.push({ path: `${path}.event.memoryId`, message: "invalid memory id" });
    }

    switch (event.type) {
      case "attributes_set":
        if (event.title.trim().length === 0) {
          issues.push({ path: `${path}.event.title`, message: "title is required" });
        }
        if (event.tags.some((tag) => tag.trim().length === 0)) {
          issues.push({ path: `${path}.event.tags`, message: "tags must be non-empty" });
        }
        if (event.scope !== undefined && !validMemoryScope(event.scope)) {
          issues.push({
            path: `${path}.event.scope`,
            message: "invalid semantic scope",
          });
        }
        if (event.entityIdentity !== undefined) {
          if (actor !== "owner") {
            issues.push({
              path: `${path}.event.entityIdentity`,
              message: "entity identity requires owner authority",
            });
          }
          if (!validMoteEntityIdentity(event.entityIdentity)) {
            issues.push({
              path: `${path}.event.entityIdentity`,
              message: "invalid source-bound entity identity",
            });
          }
        }
        break;

      case "provenance_set":
        if (
          event.roles.sourceBasis !== undefined &&
          !["explicit", "observed", "inferred", "imported"].includes(event.roles.sourceBasis)
        ) {
          issues.push({ path: `${path}.event.roles.sourceBasis`, message: "invalid source basis" });
        }
        break;

      case "expiry_set":
        if (event.expiresAt !== null && !validInstant(event.expiresAt)) {
          issues.push({ path: `${path}.event.expiresAt`, message: "invalid expiry" });
        }
        break;

      case "policy_activated":
        if (actor !== "system") {
          issues.push({ path: `${path}.actor`, message: "policy activation requires system actor" });
        }
        if (!policies.has(event.policyId)) {
          issues.push({ path: `${path}.event.policyId`, message: "policy must already exist" });
        }
        if (!validId(event.generator)) {
          issues.push({ path: `${path}.event.generator`, message: "invalid generator id" });
        }
        break;

      case "policy_revision_recorded":
        if (!validId(event.decisionId) ||
            !SHA256.test(event.targetDigest) ||
            !SHA256.test(event.sourceSha256) ||
            !SHA256.test(event.preconditionDigest)) {
          issues.push({ path: `${path}.event`, message: "invalid policy revision receipt" });
        }
        break;

      case "curation_decision_recorded":
        if (!validId(event.decisionId) || !validId(event.decisionSetId)) {
          issues.push({ path: `${path}.event`, message: "invalid curation decision id" });
        }
        if (!SHA256.test(event.targetDigest) || !SHA256.test(event.preconditionDigest)) {
          issues.push({ path: `${path}.event`, message: "invalid curation digest" });
        }
        break;

      case "curation_batch_recorded":
        if (!validId(event.decisionSetId) || !SHA256.test(event.decisionSetSha256)) {
          issues.push({ path: `${path}.event`, message: "invalid curation batch" });
        }
        break;

      case "owner_policy_set":
        if (actor !== "owner" && actor !== "system") {
          issues.push({ path: `${path}.actor`, message: "owner policy requires owner or system actor" });
        }
        if (!validId(event.policyId) || !validInstant(event.effectiveFrom) ||
            event.authorityRef.trim().length === 0) {
          issues.push({ path: `${path}.event`, message: "invalid owner policy" });
        } else {
          policies.add(event.policyId);
        }
        break;

      case "prior_proposed":
        if (!validId(event.key) || event.body.trim().length === 0 ||
            !Number.isSafeInteger(event.tokenEst) || event.tokenEst < 0) {
          issues.push({ path: `${path}.event`, message: "invalid prior proposal" });
        } else {
          pendingPriors.add(event.key);
        }
        if (event.expiresAt !== undefined && event.expiresAt !== null &&
            !validInstant(event.expiresAt)) {
          issues.push({ path: `${path}.event.expiresAt`, message: "invalid prior expiry" });
        }
        break;

      case "prior_approved":
        if (!pendingPriors.has(event.key)) {
          issues.push({ path: `${path}.event.key`, message: "prior approval requires a prior proposal" });
        }
        break;

      case "owner_confirmed":
      case "sealed":
      case "unsealed":
      case "retrieval_set":
        break;
    }
  });

  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

interface MutableOverlay {
  title: string | null;
  tags: string[];
  importance: 1 | 2 | 3;
  contentClass: "standard" | "restricted";
  sourceBasis: MoteSourceBasis | null;
  approvalState: "candidate" | "owner_confirmed" | "policy_activated";
  sealState: "unsealed" | "sealed";
  expiresAt: string | null;
  retrievalOverride: boolean | null;
  provenance: MoteProvenanceRoles | null;
  scopeOverride: MoteMemoryScope | null;
  entityIdentity: MoteEntityIdentity | null;
  activation: {
    policyId: string;
    sourceBasis: "explicit" | "observed";
    generator: string;
  } | null;
}

function defaultOverlay(): MutableOverlay {
  return {
    title: null,
    tags: [],
    importance: 1,
    contentClass: "standard",
    sourceBasis: null,
    approvalState: "candidate",
    sealState: "unsealed",
    expiresAt: null,
    retrievalOverride: null,
    provenance: null,
    scopeOverride: null,
    entityIdentity: null,
    activation: null,
  };
}

function readonlyOverlay(value: MutableOverlay): MoteMemoryGovernanceOverlay {
  return {
    ...value,
    tags: [...value.tags],
    provenance: value.provenance === null ? null : { ...value.provenance },
    scopeOverride:
      value.scopeOverride === null ? null : structuredClone(value.scopeOverride),
    entityIdentity:
      value.entityIdentity === null
        ? null
        : {
            aliases: [...value.entityIdentity.aliases],
            sourceEventId: value.entityIdentity.sourceEventId,
          },
    activation: value.activation === null ? null : { ...value.activation },
  };
}

export function foldMoteMemoryGovernance(
  stream: readonly MoteMemoryGovernanceEnvelope[],
): FoldedMoteMemoryGovernance {
  const validation = validateMoteMemoryGovernanceStream(stream);
  if (!validation.ok) {
    const first = validation.issues[0];
    throw new Error(
      `mote_memory_governance_invalid:${first?.path ?? "$"}:${first?.message ?? "unknown"}`,
    );
  }

  const overlays = new Map<string, MutableOverlay>();
  const policies = new Map<string, MoteOwnerPolicyCurrent>();
  const priors = new Map<string, MotePriorCurrent>();
  const pendingPriors = new Map<string, MotePriorProposedEvent>();
  const priorVersions = new Map<string, number>();

  const overlay = (memoryId: string): MutableOverlay => {
    const existing = overlays.get(memoryId);
    if (existing !== undefined) return existing;
    const created = defaultOverlay();
    overlays.set(memoryId, created);
    return created;
  };

  for (const envelope of stream) {
    const event = envelope.event;
    switch (event.type) {
      case "attributes_set": {
        const item = overlay(event.memoryId);
        item.title = event.title;
        item.tags = [...event.tags];
        item.importance = event.importance;
        item.contentClass = event.contentClass;
        item.sourceBasis = event.sourceBasis ?? item.sourceBasis;
        if (event.scope !== undefined) {
          item.scopeOverride = structuredClone(event.scope);
        }
        item.entityIdentity =
          event.entityIdentity === undefined
            ? null
            : {
                aliases: [...event.entityIdentity.aliases],
                sourceEventId: event.entityIdentity.sourceEventId,
              };
        break;
      }
      case "owner_confirmed": {
        overlay(event.memoryId).approvalState = "owner_confirmed";
        break;
      }
      case "provenance_set": {
        const item = overlay(event.memoryId);
        item.provenance = { ...(item.provenance ?? {}), ...event.roles };
        break;
      }
      case "sealed":
        overlay(event.memoryId).sealState = "sealed";
        break;
      case "unsealed":
        overlay(event.memoryId).sealState = "unsealed";
        break;
      case "expiry_set":
        overlay(event.memoryId).expiresAt = event.expiresAt;
        break;
      case "retrieval_set":
        overlay(event.memoryId).retrievalOverride = event.enabled;
        break;
      case "policy_activated": {
        const item = overlay(event.memoryId);
        if (item.approvalState === "candidate") {
          item.approvalState = "policy_activated";
        }
        item.sourceBasis = event.sourceBasis;
        item.activation = {
          policyId: event.policyId,
          sourceBasis: event.sourceBasis,
          generator: event.generator,
        };
        break;
      }
      case "owner_policy_set":
        policies.set(event.policyId, {
          policyId: event.policyId,
          authority: event.authority,
          effectiveFrom: event.effectiveFrom,
          manualPerMemoryApprovalRequired: event.manualPerMemoryApprovalRequired,
          ownerCanViewEditRevoke: event.ownerCanViewEditRevoke,
          authorityRef: event.authorityRef,
        });
        break;
      case "prior_proposed":
        pendingPriors.set(event.key, event);
        break;
      case "prior_approved": {
        const proposal = pendingPriors.get(event.key);
        if (proposal !== undefined) {
          const version = (priorVersions.get(event.key) ?? 0) + 1;
          priorVersions.set(event.key, version);
          priors.set(event.key, {
            key: event.key,
            version,
            body: proposal.body,
            tokenEst: proposal.tokenEst,
            changelog: proposal.changelog,
            expiresAt: proposal.expiresAt ?? null,
          });
        }
        break;
      }
      case "policy_revision_recorded":
      case "curation_decision_recorded":
      case "curation_batch_recorded":
        break;
    }
  }

  return {
    overlays: new Map(
      [...overlays.entries()].map(([id, value]) => [id, readonlyOverlay(value)]),
    ),
    priors: new Map(priors),
    policies: new Map(policies),
  };
}
