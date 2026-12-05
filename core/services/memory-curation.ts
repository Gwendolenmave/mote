import { createHash } from "node:crypto";

import {
  foldMoteMemoryEvents,
  type MoteMemoryEvidence,
  type MoteMemoryEventEnvelope,
  type MoteMemoryScope,
  type MoteMemoryVisibility,
} from "../domain/memory-ledger.js";
import {
  foldMoteMemoryGovernance,
  type MoteMemoryGovernanceEnvelope,
  type MoteCurationAction,
} from "../domain/memory-governance.js";
import type { MoteActor } from "../domain/mote-actor.js";
import {
  buildMoteFrozenMemoryState,
  canonicalMoteMemoryStateDigest,
} from "./memory-state-digest.js";
import type { MoteMemoryStateSnapshot } from "../ports/memory-state.js";

export interface MoteCurationDecision {
  readonly decisionId: string;
  readonly memoryId: string;
  readonly action: Exclude<MoteCurationAction, "MERGE" | "SUPERSEDE"> | "MERGE" | "SUPERSEDE";
  readonly actor: MoteActor;
  readonly sourceSha256: string;
  readonly targetDigest: string;
  readonly preconditionDigest: string;
  readonly preconditionDigests?: Readonly<Record<string, string>>;
  readonly survivorMemoryId?: string;
  readonly targetMemoryIds?: readonly string[];
  readonly content?: string;
  readonly evidence?: Exclude<MoteMemoryEvidence, { readonly kind: "owner_confirmation" }>;
  readonly scope?: MoteMemoryScope;
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly reason?: string;
}

export interface MoteCurationDecisionSet {
  readonly decisionSetId: string;
  readonly decisionSetSha256: string;
  readonly decisions: readonly MoteCurationDecision[];
}

export interface MoteCurationDecisionReceipt {
  readonly memoryId: string;
  readonly decisionId: string;
  readonly decisionSetId: string;
  readonly action: MoteCurationDecision["action"];
  readonly targetDigest: string;
  readonly preconditionDigest: string;
}

export interface MoteCurationBatchReceipt {
  readonly decisionSetId: string;
  readonly decisionSetSha256: string;
  readonly decisionIds: readonly string[];
}

export interface MoteCurationMemoryAuthority {
  read(): MoteMemoryStateSnapshot;
  appendInterleaved(events: readonly MoteInterleavedCurationEvent[]): {
    readonly status: "appended" | "already_appended";
    readonly memoryEvents: number;
    readonly governanceEvents: number;
  } | { readonly status: "rejected"; readonly issues: readonly { readonly path: string; readonly message: string }[] };
}

export type MoteInterleavedCurationEvent =
  | { readonly stream: "memory"; readonly envelope: MoteMemoryEventEnvelope }
  | { readonly stream: "governance"; readonly envelope: MoteMemoryGovernanceEnvelope };

export interface MoteCurationIssue {
  readonly path: string;
  readonly message: string;
}

export interface MoteCurationPlan {
  readonly decisionSetId: string;
  readonly decisionSetSha256: string;
  readonly prepared: readonly MotePreparedCurationDecision[];
  readonly batchAlready: boolean;
}

export interface MotePreparedCurationDecision {
  readonly decision: MoteCurationDecision;
  readonly priorReceipt: MoteCurationDecisionReceipt | undefined;
  readonly preconditionDigests: Readonly<Record<string, string>>;
}

export type MoteCurationPlanOutcome =
  | { readonly ok: true; readonly plan: MoteCurationPlan }
  | { readonly ok: false; readonly issues: readonly MoteCurationIssue[] };

export type MoteCurationApplyOutcome =
  | { readonly status: "ok" | "already"; readonly decisionSetId: string; readonly applied: number; readonly already: number }
  | { readonly status: "refused"; readonly issues: readonly MoteCurationIssue[] };

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => JSON.stringify(key) + ":" + canonical(record[key])).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: string): boolean {
  return /^[a-f0-9]{64}$/u.test(value);
}

function validId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u.test(value);
}

function currentState(snapshot: MoteMemoryStateSnapshot, memoryId: string) {
  const folded = foldMoteMemoryEvents(snapshot.memoryEvents);
  const record = folded.records.find((candidate) => candidate.memoryId === memoryId);
  if (record === undefined) return null;
  const governance = foldMoteMemoryGovernance(snapshot.governanceEvents);
  return {
    record,
    overlay: governance.overlays.get(memoryId),
    frozen: buildMoteFrozenMemoryState(record, governance.overlays.get(memoryId)),
  };
}

function receiptMap(snapshot: MoteMemoryStateSnapshot): Map<string, MoteCurationDecisionReceipt> {
  const receipts = new Map<string, MoteCurationDecisionReceipt>();
  for (const envelope of snapshot.governanceEvents) {
    if (envelope.event.type !== "curation_decision_recorded") continue;
    const event = envelope.event;
    const receipt: MoteCurationDecisionReceipt = {
      memoryId: event.memoryId,
      decisionId: event.decisionId,
      decisionSetId: event.decisionSetId,
      action: event.action,
      targetDigest: event.targetDigest,
      preconditionDigest: event.preconditionDigest,
    };
    if (receipts.has(event.decisionId) && canonical(receipts.get(event.decisionId)) !== canonical(receipt)) {
      receipts.set(event.decisionId, { ...receipt, decisionSetId: "conflicting-duplicate-receipt" });
    } else {
      receipts.set(event.decisionId, receipt);
    }
  }
  return receipts;
}

function batchReceipts(snapshot: MoteMemoryStateSnapshot): Map<string, MoteCurationBatchReceipt> {
  const batches = new Map<string, MoteCurationBatchReceipt>();
  for (const envelope of snapshot.governanceEvents) {
    if (envelope.event.type !== "curation_batch_recorded") continue;
    const event = envelope.event;
    const receipt = { decisionSetId: event.decisionSetId, decisionSetSha256: event.decisionSetSha256, decisionIds: [...event.decisionIds] };
    if (batches.has(event.decisionSetId) && canonical(batches.get(event.decisionSetId)) !== canonical(receipt)) {
      batches.set(event.decisionSetId, { ...receipt, decisionSetSha256: "conflicting-duplicate-batch" });
    } else {
      batches.set(event.decisionSetId, receipt);
    }
  }
  return batches;
}

export function moteCurationDecisionSetDigest(input: {
  readonly decisionSetId: string;
  readonly decisions: readonly MoteCurationDecision[];
}): string {
  return hash(canonical({ schema: "mote.curation.decision-set.v1", decisionSetId: input.decisionSetId, decisions: [...input.decisions].sort((left, right) => left.decisionId.localeCompare(right.decisionId)) }));
}

export function moteCurationTargetDigest(decision: MoteCurationDecision, decisionSetId: string): string {
  return hash(canonical({
    schema: "mote.curation.target.v1",
    decisionSetId,
    decisionId: decision.decisionId,
    memoryId: decision.memoryId,
    action: decision.action,
    survivorMemoryId: decision.survivorMemoryId ?? null,
    targetMemoryIds: decision.targetMemoryIds ?? null,
    content: decision.content ?? null,
    evidence: decision.evidence ?? null,
    scope: decision.scope ?? null,
    title: decision.title ?? null,
    tags: decision.tags ?? null,
    reason: decision.reason ?? null,
  }));
}

function targetIds(decision: MoteCurationDecision): readonly string[] {
  if (decision.action === "MERGE" || decision.action === "SUPERSEDE") {
    return [...new Set(decision.targetMemoryIds ?? [decision.memoryId])];
  }
  return [decision.memoryId];
}

function actorCanMutateOwner(actor: MoteActor): boolean {
  return actor.kind === "owner";
}

function receiptMatches(receipt: MoteCurationDecisionReceipt, decision: MoteCurationDecision, decisionSetId: string): boolean {
  return receipt.memoryId === decision.memoryId &&
    receipt.decisionId === decision.decisionId &&
    receipt.decisionSetId === decisionSetId &&
    receipt.action === decision.action &&
    receipt.targetDigest === decision.targetDigest &&
    receipt.preconditionDigest === decision.preconditionDigest;
}

export function planMoteCurationSet(
  memory: MoteMemoryStateSnapshot,
  bundle: MoteCurationDecisionSet,
): MoteCurationPlanOutcome {
  const issues: MoteCurationIssue[] = [];
  if (!validId(bundle.decisionSetId) || !sha256(bundle.decisionSetSha256)) {
    issues.push({ path: "decisionSet", message: "decision set identity/digest invalid" });
  }
  const expectedSetDigest = moteCurationDecisionSetDigest({ decisionSetId: bundle.decisionSetId, decisions: bundle.decisions });
  if (expectedSetDigest !== bundle.decisionSetSha256) issues.push({ path: "decisionSetSha256", message: "decision set digest mismatch" });
  const ids = new Set<string>();
  for (const decision of bundle.decisions) {
    if (!validId(decision.decisionId) || ids.has(decision.decisionId)) issues.push({ path: "decisions", message: "duplicate/invalid decision id" });
    ids.add(decision.decisionId);
    if (!validId(decision.memoryId) || !sha256(decision.sourceSha256) || !sha256(decision.preconditionDigest)) issues.push({ path: `decisions.${decision.decisionId}`, message: "decision identity/source/precondition invalid" });
    if (moteCurationTargetDigest(decision, bundle.decisionSetId) !== decision.targetDigest) issues.push({ path: `decisions.${decision.decisionId}.targetDigest`, message: "target digest mismatch" });
  }
  const snapshotReceipts = receiptMap(memory);
  const batches = batchReceipts(memory);
  const batch = batches.get(bundle.decisionSetId);
  const sortedIds = [...ids].sort();
  let batchAlready = false;
  if (batch !== undefined) {
    if (batch.decisionSetSha256 !== bundle.decisionSetSha256 || canonical([...batch.decisionIds].sort()) !== canonical(sortedIds)) {
      issues.push({ path: "batchReceipt", message: "decision set already has a conflicting durable batch receipt" });
    } else {
      batchAlready = true;
    }
  }
  const participantOwners = new Map<string, string>();
  const prepared: MotePreparedCurationDecision[] = [];
  for (const decision of bundle.decisions) {
    const prior = snapshotReceipts.get(decision.decisionId);
    if (prior !== undefined) {
      if (!receiptMatches(prior, decision, bundle.decisionSetId)) issues.push({ path: `decisions.${decision.decisionId}.receipt`, message: "decision id already has a conflicting durable receipt" });
      prepared.push({ decision, priorReceipt: prior, preconditionDigests: decision.preconditionDigests ?? { [decision.memoryId]: decision.preconditionDigest } });
      continue;
    }
    const participants = [...targetIds(decision), ...(decision.survivorMemoryId === undefined ? [] : [decision.survivorMemoryId])];
    for (const participant of participants) {
      const owner = participantOwners.get(participant);
      if (owner !== undefined && owner !== decision.decisionId) issues.push({ path: `decisions.${decision.decisionId}`, message: `memory ${participant} participates in conflicting decisions` });
      participantOwners.set(participant, decision.decisionId);
    }
    const preconditions = decision.preconditionDigests ?? { [decision.memoryId]: decision.preconditionDigest };
    for (const participant of participants) {
      const current = currentState(memory, participant);
      if (current === null || current.record.lifecycle !== "active") {
        issues.push({ path: `decisions.${decision.decisionId}.${participant}`, message: "memory must be active" });
        continue;
      }
      if (current.overlay?.approvalState === "owner_confirmed" && !actorCanMutateOwner(decision.actor)) {
        issues.push({ path: `decisions.${decision.decisionId}.${participant}`, message: "owner-protected memory cannot be mutated by this actor" });
      }
      if (preconditions[participant] !== canonicalMoteMemoryStateDigest(current.frozen)) {
        issues.push({ path: `decisions.${decision.decisionId}.${participant}.preconditionDigest`, message: "memory changed since curation planning" });
      }
    }
    if ((decision.action === "SUPERSEDE" || decision.action === "MERGE") && (decision.survivorMemoryId === undefined || participants.includes(decision.survivorMemoryId) && targetIds(decision).includes(decision.survivorMemoryId))) {
      issues.push({ path: `decisions.${decision.decisionId}.survivorMemoryId`, message: "explicit survivor must be distinct from target memories" });
    }
    if (decision.action === "REVISE" && (decision.content === undefined || decision.evidence === undefined)) issues.push({ path: `decisions.${decision.decisionId}`, message: "REVISE requires content and evidence" });
    if (decision.action === "RECLASSIFY_SCOPE" && decision.scope === undefined) issues.push({ path: `decisions.${decision.decisionId}.scope`, message: "RECLASSIFY_SCOPE requires scope" });
    if (decision.action === "EPISODIC_ONLY" && decision.actor.kind !== "owner") issues.push({ path: `decisions.${decision.decisionId}.actor`, message: "EPISODIC_ONLY requires owner actor" });
    prepared.push({ decision, priorReceipt: undefined, preconditionDigests: preconditions });
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, plan: { decisionSetId: bundle.decisionSetId, decisionSetSha256: bundle.decisionSetSha256, prepared, batchAlready } };
}

function eventId(decisionId: string, suffix: string): string {
  return "curation-" + hash(decisionId + "\u0000" + suffix).slice(0, 40);
}

function cloneVisibility(value: MoteMemoryVisibility): MoteMemoryVisibility {
  return structuredClone(value);
}

export function applyMoteCurationSet(
  memory: MoteCurationMemoryAuthority,
  bundle: MoteCurationDecisionSet,
  occurredAt = new Date().toISOString(),
): MoteCurationApplyOutcome {
  const before = memory.read();
  const planned = planMoteCurationSet(before, bundle);
  if (!planned.ok) return { status: "refused", issues: planned.issues };
  if (planned.plan.batchAlready) return { status: "already", decisionSetId: bundle.decisionSetId, applied: 0, already: planned.plan.prepared.length };
  const events: MoteInterleavedCurationEvent[] = [];
  let applied = 0;
  let already = 0;
  for (const prepared of planned.plan.prepared) {
    const decision = prepared.decision;
    if (prepared.priorReceipt !== undefined) {
      already += 1;
      continue;
    }
    const primary = currentState(before, decision.memoryId);
    if (primary === null) return { status: "refused", issues: [{ path: `decisions.${decision.decisionId}`, message: "primary memory disappeared after planning" }] };
    const targets = targetIds(decision);
    if (decision.action === "REVISE") {
      events.push({ stream: "memory", envelope: {
        schemaVersion: 1,
        eventId: eventId(decision.decisionId, "revision"),
        occurredAt,
        event: { type: "memory_revised", memoryId: decision.memoryId, revisionId: eventId(decision.decisionId, "revision-id"), revisionKind: "amendment", content: decision.content!, evidence: decision.evidence!, scope: decision.scope ?? primary.frozen.scope, visibility: cloneVisibility(primary.frozen.visibility) },
      } });
    } else if (decision.action === "SUPERSEDE" || decision.action === "MERGE") {
      for (const target of targets) {
        events.push({ stream: "memory", envelope: { schemaVersion: 1, eventId: eventId(decision.decisionId, "supersede:" + target), occurredAt, event: { type: "memory_superseded", memoryId: target, supersededByMemoryId: decision.survivorMemoryId!, reason: decision.reason } } });
      }
    } else if (decision.action === "REVOKE") {
      events.push({ stream: "memory", envelope: { schemaVersion: 1, eventId: eventId(decision.decisionId, "deactivate"), occurredAt, event: { type: "memory_deactivated", memoryId: decision.memoryId, reason: decision.reason } } });
    } else if (decision.action === "EPISODIC_ONLY") {
      events.push({ stream: "governance", envelope: { eventId: eventId(decision.decisionId, "episodic-only"), occurredAt, actor: decision.actor, event: { type: "retrieval_set", memoryId: decision.memoryId, enabled: false } } });
    } else if (decision.action === "RECLASSIFY_SCOPE") {
      const overlay = primary.overlay;
      events.push({ stream: "governance", envelope: { eventId: eventId(decision.decisionId, "reclassify"), occurredAt, actor: decision.actor, event: { type: "attributes_set", memoryId: decision.memoryId, title: decision.title ?? overlay?.title ?? decision.memoryId, tags: [...(decision.tags ?? overlay?.tags ?? [])], importance: overlay?.importance ?? 1, contentClass: overlay?.contentClass ?? "standard", ...(overlay?.sourceBasis === null || overlay?.sourceBasis === undefined ? {} : { sourceBasis: overlay.sourceBasis }), scope: decision.scope } } });
    } else if (decision.action !== "KEEP") {
      return { status: "refused", issues: [{ path: `decisions.${decision.decisionId}.action`, message: "unsupported curation action" }] };
    }
    events.push({ stream: "governance", envelope: { eventId: eventId(decision.decisionId, "receipt"), occurredAt, actor: decision.actor, event: { type: "curation_decision_recorded", memoryId: decision.memoryId, decisionId: decision.decisionId, decisionSetId: bundle.decisionSetId, action: decision.action, targetDigest: decision.targetDigest, preconditionDigest: decision.preconditionDigest } } });
    if (decision.action === "REVISE") {
      events.push({ stream: "governance", envelope: { eventId: eventId(decision.decisionId, "policy-revision"), occurredAt, actor: decision.actor, event: { type: "policy_revision_recorded", memoryId: decision.memoryId, decisionId: decision.decisionId, targetDigest: decision.targetDigest, sourceSha256: decision.sourceSha256, preconditionDigest: decision.preconditionDigest } } });
    }
    applied += 1;
  }
  events.push({ stream: "governance", envelope: { eventId: eventId(bundle.decisionSetId, "batch"), occurredAt, actor: { kind: "system" }, event: { type: "curation_batch_recorded", decisionSetId: bundle.decisionSetId, decisionSetSha256: bundle.decisionSetSha256, decisionIds: [...bundle.decisions].map((decision) => decision.decisionId).sort() } } });
  const outcome = memory.appendInterleaved(events);
  if (outcome.status === "rejected") return { status: "refused", issues: outcome.issues };
  return { status: applied === 0 ? "already" : "ok", decisionSetId: bundle.decisionSetId, applied, already };
}
