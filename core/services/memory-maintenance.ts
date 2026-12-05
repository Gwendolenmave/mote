import { createHash } from "node:crypto";

import {
  canonicalMoteEvidenceJson,
  type MoteEvidenceMessage,
  type MoteEvidenceScope,
  type MoteInteractionRecord,
} from "../domain/interaction-evidence.js";
import {
  foldMoteMemoryEvents,
  type MoteMemoryEvidence,
  type MoteMemoryEventEnvelope,
  type MoteMemoryScope,
  type MoteMemorySourceRef,
} from "../domain/memory-ledger.js";
import {
  foldMoteMemoryGovernance,
  type MoteMemoryGovernanceEnvelope,
  type MoteOwnerPolicyCurrent,
} from "../domain/memory-governance.js";
import type { MoteMemoryStateSnapshot } from "../ports/memory-state.js";

export const MOTE_MEMORY_DECISION_GENERATION = "mote-memory-d0-v1" as const;

export type MoteMemoryMaintenanceState =
  | "deferred"
  | "processing"
  | "declined"
  | "candidate"
  | "policy_activated"
  | "duplicate"
  | "quarantined"
  | "failed_retryable"
  | "failed_terminal";

export interface MoteMemoryMaintenanceItem {
  readonly identity: string;
  readonly interactionId: string;
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly sourceDigest: string;
  readonly sourceRevision: string;
  readonly scope: MoteEvidenceScope;
  readonly generation: string;
  readonly state: MoteMemoryMaintenanceState;
  readonly attempts: number;
  readonly queuedAt: string;
  readonly nextAttemptAt: string | null;
  readonly decidedAt: string | null;
  readonly memoryId: string | null;
  readonly decisionId: string | null;
  readonly decisionJson: string | null;
  readonly detail: string | null;
}

export interface MoteMemoryMaintenanceEnqueueInput {
  readonly interaction: MoteInteractionRecord;
  readonly generation: string;
  readonly queuedAt: string;
}

export interface MoteMemoryMaintenanceStore {
  enqueue(input: MoteMemoryMaintenanceEnqueueInput):
    | { readonly status: "enqueued" | "already_enqueued"; readonly item: MoteMemoryMaintenanceItem };
  read(identity: string): MoteMemoryMaintenanceItem | null;
  readByInteraction(interactionId: string): readonly MoteMemoryMaintenanceItem[];
  claimNext(nowIso: string, generation: string): MoteMemoryMaintenanceItem | null;
  recoverProcessing(generation: string, nowIso: string): number;
  recordDecision(
    identity: string,
    decisionId: string,
    decisionJson: string,
  ): MoteMemoryMaintenanceItem;
  settle(
    identity: string,
    state: Exclude<MoteMemoryMaintenanceState, "deferred" | "processing">,
    options?: {
      readonly detail?: string;
      readonly memoryId?: string;
      readonly nextAttemptAt?: string | null;
    },
  ): MoteMemoryMaintenanceItem;
  reserveCall(identity: string, callId: string, reservedAt: string): void;
  settleCall(callId: string, outcome: string, settledAt: string): void;
  callsReservedSince(sinceIso: string): number;
  getMeta(key: string): string | null;
  setMeta(key: string, value: string): void;
  counters(generation: string): Readonly<Record<MoteMemoryMaintenanceState, number>>;
  close(): void;
}

export interface MoteMemoryEvidenceReader {
  readInteraction(interactionId: string): MoteInteractionRecord | null;
  readInteractions(): readonly MoteInteractionRecord[];
}

export interface MoteMemoryAuthority {
  read(): MoteMemoryStateSnapshot;
  appendNewMemoryGuarded(
    creation: MoteMemoryEventEnvelope,
    governanceEvents: readonly MoteMemoryGovernanceEnvelope[],
    nowIso: string,
  ): MoteMemoryGuardedCreationOutcome;
}

export type MoteMemoryGuardedCreationOutcome =
  | { readonly status: "appended" | "already_appended"; readonly memoryEvents: number; readonly governanceEvents: number }
  | { readonly status: "duplicate"; readonly memoryId: string }
  | { readonly status: "owner_review"; readonly memoryIds: readonly string[]; readonly reason: string }
  | { readonly status: "rejected"; readonly issues: readonly { readonly path: string; readonly message: string }[] };

export interface MoteMemoryDecisionProvider {
  ask(instruction: string, data: unknown): Promise<Record<string, unknown>>;
}

export interface MoteMemoryDecisionClaim {
  readonly claimText: string;
  readonly evidenceSide: "user" | "assistant";
  readonly evidenceExcerpt: string;
}

export interface MoteMemoryDecision {
  readonly decision: "decline" | "propose";
  readonly body?: string;
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly basis?: "explicit" | "observed" | "inferred";
  readonly claims?: readonly MoteMemoryDecisionClaim[];
  readonly expiresAt?: string;
  readonly reason?: string;
}

export interface MoteMemoryMaintenanceOptions {
  readonly evidence: MoteMemoryEvidenceReader;
  readonly memory: MoteMemoryAuthority;
  readonly store: MoteMemoryMaintenanceStore;
  readonly agentId: string;
  readonly policyId?: string;
  readonly generation?: string;
  readonly provider?: MoteMemoryDecisionProvider;
  readonly now?: () => Date;
  readonly maxEnqueuesPerReconcile?: number;
  readonly maxCallsPerHour?: number;
  readonly maxCallsPerDay?: number;
  readonly breakerAfterFailures?: number;
  readonly breakerMs?: number;
  readonly retryBaseMs?: number;
  readonly audit?: (event: Record<string, unknown>) => void;
}

export interface MoteMemoryReconcileResult {
  readonly scanned: number;
  readonly enqueued: number;
  readonly alreadyCovered: number;
  readonly incomplete: boolean;
}

export interface MoteMemoryTickResult {
  readonly status: "idle" | "no_provider" | "deferred" | "completed" | "retry";
  readonly identity?: string;
  readonly outcome?: MoteMemoryMaintenanceState;
  readonly detail?: string;
}

export const MOTE_MEMORY_DECISION_INSTRUCTION = [
  "You are the isolated Mote Memory decision lane.",
  "Return exactly one JSON object and no markdown.",
  "Decide whether this single completed user interaction contains a durable, reusable fact, preference, decision, or directly observed state.",
  "Use decline when the turn is casual, temporary without a stated duration, unsupported, contradictory, or not worth durable Memory.",
  "For propose, body must be a concise standalone statement. Every non-punctuation assertion in body must be covered by a non-overlapping claim_text copied exactly from body.",
  "Each claim must cite one unique contiguous evidence_excerpt copied exactly from the user or assistant message.",
  "basis explicit means every claim is directly stated by the user; observed means every claim is directly visible in the assistant-side interaction; inferred means the claim requires interpretation.",
  "Never invent content for opaque media. Do not choose a scope different from the supplied host scope.",
].join("\n");

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonical(value: unknown): string {
  return canonicalMoteEvidenceJson(value);
}

function bounded(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new Error("mote_memory_decision_" + field + "_invalid");
  const result = value.trim();
  if (result.length === 0 || Array.from(result).length > max) {
    throw new Error("mote_memory_decision_" + field + "_invalid");
  }
  return result;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("mote_memory_decision_object_invalid");
  }
  return value as Record<string, unknown>;
}

function validInstant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) {
    throw new Error("mote_memory_decision_time_invalid");
  }
  return value;
}

function messageText(message: MoteEvidenceMessage): string | null {
  return message.kind === "text" ? message.content : null;
}

function uniqueSpan(haystack: string, needle: string): boolean {
  const first = haystack.indexOf(needle);
  return first >= 0 && haystack.indexOf(needle, first + needle.length) < 0;
}

function compactEvidence(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Deterministic claim-support gate: a claim's normalized assertion must be
 * present in the exact source excerpt it cites. This is intentionally a
 * conservative provider-free gate; it cannot upgrade a paraphrase into
 * support merely because a model sounded confident.
 */
export function verifyMoteMemoryClaimSupport(
  decision: MoteMemoryDecision,
): boolean {
  return (decision.claims ?? []).every((claim) =>
    compactEvidence(claim.evidenceExcerpt).includes(compactEvidence(claim.claimText))
  );
}

function bodyCoverage(body: string, claims: readonly MoteMemoryDecisionClaim[]): boolean {
  const spans: Array<{ start: number; end: number }> = [];
  for (const claim of claims) {
    const start = body.indexOf(claim.claimText);
    if (start < 0 || body.indexOf(claim.claimText, start + claim.claimText.length) >= 0) return false;
    spans.push({ start, end: start + claim.claimText.length });
  }
  spans.sort((left, right) => left.start - right.start);
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) return false;
    const gap = body.slice(cursor, span.start);
    if (/[\p{L}\p{N}]/u.test(gap)) return false;
    cursor = span.end;
  }
  return !/[\p{L}\p{N}]/u.test(body.slice(cursor));
}

function sourceNamespace(source: string, conversationId: string): string {
  const value = source + ":" + conversationId;
  if (value.length > 512) return "source:" + hash(value);
  return value;
}

function scopeEquals(left: MoteEvidenceScope, right: MoteEvidenceScope): boolean {
  return canonical(left) === canonical(right);
}

function parseDecision(value: Record<string, unknown>, interaction: MoteInteractionRecord): MoteMemoryDecision {
  const decision = value["decision"];
  if (decision === "decline") {
    return {
      decision,
      ...(value["reason"] === undefined ? {} : { reason: bounded(value["reason"], "reason", 256) }),
    };
  }
  if (decision !== "propose") throw new Error("mote_memory_decision_kind_invalid");
  const body = bounded(value["body"], "body", 2_000);
  const basis = value["basis"];
  if (basis !== "explicit" && basis !== "observed" && basis !== "inferred") {
    throw new Error("mote_memory_decision_basis_invalid");
  }
  const rawClaims = value["claims"];
  if (!Array.isArray(rawClaims) || rawClaims.length === 0 || rawClaims.length > 32) {
    throw new Error("mote_memory_decision_claims_invalid");
  }
  const claims = rawClaims.map((raw) => {
    const item = record(raw);
    const evidenceSide = item["evidenceSide"];
    if (evidenceSide !== "user" && evidenceSide !== "assistant") {
      throw new Error("mote_memory_decision_evidence_side_invalid");
    }
    return {
      claimText: bounded(item["claimText"], "claim_text", 1_000),
      evidenceSide,
      evidenceExcerpt: bounded(item["evidenceExcerpt"], "evidence_excerpt", 4_000),
    } satisfies MoteMemoryDecisionClaim;
  });
  if (basis === "explicit" && claims.some((claim) => claim.evidenceSide !== "user")) {
    throw new Error("mote_memory_decision_explicit_source_invalid");
  }
  if (basis === "observed" && claims.some((claim) => claim.evidenceSide !== "assistant")) {
    throw new Error("mote_memory_decision_observed_source_invalid");
  }
  const userText = messageText(interaction.snapshot.userMessage);
  const assistantText = messageText(interaction.snapshot.assistantMessage);
  for (const claim of claims) {
    const sourceText = claim.evidenceSide === "user" ? userText : assistantText;
    if (sourceText === null || !uniqueSpan(sourceText, claim.evidenceExcerpt)) {
      throw new Error("mote_memory_decision_evidence_unresolved");
    }
  }
  if (!bodyCoverage(body, claims)) throw new Error("mote_memory_decision_body_uncovered");
  const normalizedDecision: MoteMemoryDecision = {
    decision,
    body,
    ...(value["title"] === undefined ? {} : { title: bounded(value["title"], "title", 256) }),
    ...(value["tags"] === undefined ? {} : { tags: [] }),
    basis,
    claims,
    ...(value["expiresAt"] === undefined ? {} : { expiresAt: validInstant(bounded(value["expiresAt"], "expires_at", 64)) }),
  };
  if (!verifyMoteMemoryClaimSupport(normalizedDecision)) throw new Error("mote_memory_decision_claim_unsupported");
  if (value["scope"] !== undefined && !scopeEquals(value["scope"] as MoteEvidenceScope, interaction.snapshot.scope)) {
    throw new Error("mote_memory_decision_scope_mismatch");
  }
  const rawTags = value["tags"];
  let tags: readonly string[] | undefined;
  if (rawTags !== undefined) {
    if (!Array.isArray(rawTags) || rawTags.length > 16) throw new Error("mote_memory_decision_tags_invalid");
    tags = rawTags.map((tag) => bounded(tag, "tag", 64));
    if (new Set(tags).size !== tags.length) throw new Error("mote_memory_decision_tags_duplicate");
  }
  const expiresAt = value["expiresAt"] === undefined ? undefined : validInstant(bounded(value["expiresAt"], "expires_at", 64));
  return {
    ...normalizedDecision,
    ...(value["title"] === undefined ? {} : { title: bounded(value["title"], "title", 256) }),
    ...(tags === undefined ? {} : { tags }),
    basis,
    claims,
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}

function sourceRef(
  interaction: MoteInteractionRecord,
  message: MoteEvidenceMessage,
  role: "owner" | "agent",
  agentId?: string,
): Extract<MoteMemorySourceRef, { readonly kind: "conversation_message" }> {
  return {
    kind: "conversation_message",
    conversationId: sourceNamespace(interaction.snapshot.identity.source, interaction.snapshot.identity.conversationId),
    messageId: message.messageId,
    role,
    ...(agentId === undefined ? {} : { agentId }),
  };
}

function sourceRefsForDecision(
  interaction: MoteInteractionRecord,
  decision: MoteMemoryDecision,
  agentId: string,
): readonly Extract<MoteMemorySourceRef, { readonly kind: "conversation_message" }>[] {
  const seen = new Set<string>();
  const refs: Array<Extract<MoteMemorySourceRef, { readonly kind: "conversation_message" }>> = [];
  for (const claim of decision.claims ?? []) {
    const message = claim.evidenceSide === "user"
      ? interaction.snapshot.userMessage
      : interaction.snapshot.assistantMessage;
    const ref = claim.evidenceSide === "user"
      ? sourceRef(interaction, message, "owner")
      : sourceRef(interaction, message, "agent", agentId);
    const key = ref.kind + ":" + ref.conversationId + ":" + ref.messageId;
    if (!seen.has(key)) {
      seen.add(key);
      refs.push(ref);
    }
  }
  return refs;
}

function memoryEvidence(
  interaction: MoteInteractionRecord,
  decision: MoteMemoryDecision,
  agentId: string,
): { readonly evidence: Exclude<MoteMemoryEvidence, { readonly kind: "owner_confirmation" }>; readonly sourceBasis: "explicit" | "observed" | "inferred" } {
  const basis = decision.basis!;
  const refs = sourceRefsForDecision(interaction, decision, agentId);
  if (basis === "explicit") {
    return { evidence: { kind: "owner_statement", source: refs[0]! }, sourceBasis: basis };
  }
  if (basis === "observed") {
    return { evidence: { kind: "agent_dialogue", agentId, source: refs[0]! }, sourceBasis: basis };
  }
  return { evidence: { kind: "agent_inference", agentId, derivedFrom: refs }, sourceBasis: basis };
}

function sourceRefMatches(ref: MoteMemorySourceRef, interaction: MoteInteractionRecord): boolean {
  if (ref.kind !== "conversation_message") return false;
  const conversationId = sourceNamespace(interaction.snapshot.identity.source, interaction.snapshot.identity.conversationId);
  return ref.conversationId === conversationId &&
    (ref.messageId === interaction.snapshot.userMessage.messageId || ref.messageId === interaction.snapshot.assistantMessage.messageId);
}

function evidenceMatchesInteraction(evidence: MoteMemoryEvidence, interaction: MoteInteractionRecord): boolean {
  if (evidence.kind === "owner_statement" || evidence.kind === "owner_confirmation" || evidence.kind === "agent_dialogue" || evidence.kind === "imported") {
    return sourceRefMatches(evidence.source, interaction);
  }
  return evidence.derivedFrom?.some((ref) => sourceRefMatches(ref, interaction)) ?? false;
}

function existingMemoryForInteraction(
  memory: MoteMemoryStateSnapshot,
  interaction: MoteInteractionRecord,
): string | null {
  for (const record of foldMoteMemoryEvents(memory.memoryEvents).records) {
    for (const envelope of record.history) {
      if ((envelope.event.type === "memory_created" || envelope.event.type === "memory_revised") &&
          evidenceMatchesInteraction(envelope.event.evidence, interaction)) {
        return record.memoryId;
      }
    }
  }
  return null;
}

function activePolicy(
  memory: MoteMemoryStateSnapshot,
  policyId: string | undefined,
  nowIso: string,
): MoteOwnerPolicyCurrent | null {
  if (policyId === undefined) return null;
  const policy = foldMoteMemoryGovernance(memory.governanceEvents).policies.get(policyId);
  if (policy === undefined || Date.parse(policy.effectiveFrom) > Date.parse(nowIso)) return null;
  return policy;
}

function memoryScope(scope: MoteEvidenceScope): MoteMemoryScope {
  return scope.kind === "global" ? { kind: "global" } : { kind: scope.kind, id: scope.id };
}

function eventId(identity: string, decisionId: string, suffix: string): string {
  return "d0-" + hash([identity, decisionId, suffix].join("\u0000")).slice(0, 40);
}

function memoryId(identity: string, decisionId: string): string {
  return "memory-d0-" + hash([identity, decisionId].join("\u0000")).slice(0, 32);
}

function nowIso(clock: () => Date): string {
  const value = clock();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error("mote_memory_maintenance_clock_invalid");
  return value.toISOString();
}

function retryAt(clock: () => Date, baseMs: number, attempts: number): string {
  return new Date(clock().getTime() + Math.min(6 * 3600_000, baseMs * 2 ** Math.max(0, attempts - 1))).toISOString();
}

export class MoteMemoryMaintenance {
  private readonly clock: () => Date;
  private readonly generation: string;
  private readonly policyId: string | undefined;
  private readonly maxEnqueuesPerReconcile: number;
  private readonly maxCallsPerHour: number;
  private readonly maxCallsPerDay: number;
  private readonly breakerAfterFailures: number;
  private readonly breakerMs: number;
  private readonly retryBaseMs: number;
  private readonly audit: (event: Record<string, unknown>) => void;
  private inFlight = false;

  constructor(private readonly options: MoteMemoryMaintenanceOptions) {
    this.clock = options.now ?? (() => new Date());
    this.generation = options.generation ?? MOTE_MEMORY_DECISION_GENERATION;
    this.policyId = options.policyId;
    this.maxEnqueuesPerReconcile = options.maxEnqueuesPerReconcile ?? 25;
    this.maxCallsPerHour = options.maxCallsPerHour ?? 6;
    this.maxCallsPerDay = options.maxCallsPerDay ?? 48;
    this.breakerAfterFailures = options.breakerAfterFailures ?? 3;
    this.breakerMs = options.breakerMs ?? 30 * 60_000;
    this.retryBaseMs = options.retryBaseMs ?? 5 * 60_000;
    this.audit = options.audit ?? (() => undefined);
    if (!Number.isSafeInteger(this.maxEnqueuesPerReconcile) || this.maxEnqueuesPerReconcile < 1) throw new Error("mote_memory_maintenance_reconcile_bound_invalid");
  }

  enqueueInteraction(interaction: MoteInteractionRecord): MoteMemoryMaintenanceItem | null {
    if (interaction.lifecycle !== "active") return null;
    const queuedAt = nowIso(this.clock);
    const outcome = this.options.store.enqueue({ interaction, generation: this.generation, queuedAt });
    if (outcome.status === "enqueued") {
      this.audit({ type: "mote_memory_ingress", outcome: "deferred", interaction_id: interaction.interactionId, generation: this.generation });
    }
    return outcome.item;
  }

  reconcile(maxEnqueues = this.maxEnqueuesPerReconcile): MoteMemoryReconcileResult {
    let records: readonly MoteInteractionRecord[];
    try {
      records = this.options.evidence.readInteractions();
    } catch {
      return { scanned: 0, enqueued: 0, alreadyCovered: 0, incomplete: true };
    }
    const active = records
      .filter((record) => record.lifecycle === "active")
      .sort((left, right) => left.snapshot.userMessage.occurredAt.localeCompare(right.snapshot.userMessage.occurredAt));
    let scanned = 0;
    let enqueued = 0;
    let alreadyCovered = 0;
    let incomplete = false;
    for (const interaction of active) {
      if (enqueued >= maxEnqueues) {
        incomplete = true;
        break;
      }
      scanned += 1;
      const covered = this.options.store.readByInteraction(interaction.interactionId)
        .some((item) => item.generation === this.generation && item.sourceDigest === interaction.snapshot.sourceDigest);
      if (covered) {
        alreadyCovered += 1;
        continue;
      }
      this.enqueueInteraction(interaction);
      enqueued += 1;
    }
    this.audit({ type: "mote_memory_reconcile", scanned, enqueued, already_covered: alreadyCovered, incomplete });
    return { scanned, enqueued, alreadyCovered, incomplete };
  }

  async tick(): Promise<MoteMemoryTickResult> {
    if (this.inFlight) return { status: "idle" };
    if (this.options.provider === undefined) return { status: "no_provider" };
    const now = nowIso(this.clock);
    const blocked = this.options.store.getMeta("provider_breaker_until");
    if (blocked !== null && blocked !== "" && Date.parse(blocked) > Date.parse(now)) return { status: "deferred", detail: "provider_breaker" };
    if (
      this.options.store.callsReservedSince(new Date(Date.parse(now) - 3600_000).toISOString()) >= this.maxCallsPerHour ||
      this.options.store.callsReservedSince(new Date(Date.parse(now) - 86400_000).toISOString()) >= this.maxCallsPerDay
    ) return { status: "deferred", detail: "provider_budget" };
    const item = this.options.store.claimNext(now, this.generation);
    if (item === null) return { status: "idle" };
    this.inFlight = true;
    try {
      const result = await this.process(item);
      return result;
    } finally {
      this.inFlight = false;
    }
  }

  private async process(item: MoteMemoryMaintenanceItem): Promise<MoteMemoryTickResult> {
    const interaction = this.options.evidence.readInteraction(item.interactionId);
    if (interaction === null || interaction.lifecycle !== "active" || interaction.snapshot.sourceDigest !== item.sourceDigest || interaction.snapshot.sourceRevision !== item.sourceRevision) {
      this.options.store.settle(item.identity, "failed_terminal", { detail: "source_withdrawn_or_changed" });
      this.audit({ type: "mote_memory_decision", outcome: "failed_terminal", identity: item.identity.slice(0, 16), detail: "source_withdrawn_or_changed" });
      return { status: "completed", identity: item.identity, outcome: "failed_terminal", detail: "source_withdrawn_or_changed" };
    }
    const existing = existingMemoryForInteraction(this.options.memory.read(), interaction);
    if (existing !== null) {
      this.options.store.settle(item.identity, "duplicate", { memoryId: existing, detail: "existing_memory_for_interaction" });
      return { status: "completed", identity: item.identity, outcome: "duplicate", detail: existing };
    }

    let decision: MoteMemoryDecision;
    let decisionId = item.decisionId;
    if (item.decisionJson !== null && decisionId !== null) {
      decision = parseDecision(JSON.parse(item.decisionJson) as Record<string, unknown>, interaction);
    } else {
      const callId = "call-" + hash(item.identity + "\u0000" + String(item.attempts)).slice(0, 32);
      this.options.store.reserveCall(item.identity, callId, nowIso(this.clock));
      let raw: Record<string, unknown>;
      try {
        raw = await this.options.provider!.ask(MOTE_MEMORY_DECISION_INSTRUCTION, {
          source: interaction.snapshot.identity.source,
          conversationId: interaction.snapshot.identity.conversationId,
          turnId: interaction.snapshot.identity.turnId,
          sourceRevision: interaction.snapshot.sourceRevision,
          sourceDigest: interaction.snapshot.sourceDigest,
          scope: interaction.snapshot.scope,
          user: interaction.snapshot.userMessage,
          assistant: interaction.snapshot.assistantMessage,
        });
        this.options.store.settleCall(callId, "ok", nowIso(this.clock));
        this.options.store.setMeta("provider_consecutive_failures", "0");
        this.options.store.setMeta("provider_breaker_until", "");
      } catch (error) {
        this.options.store.settleCall(callId, "error", nowIso(this.clock));
        const rawCount = Number.parseInt(this.options.store.getMeta("provider_consecutive_failures") ?? "0", 10);
        const failures = (Number.isFinite(rawCount) ? rawCount : 0) + 1;
        this.options.store.setMeta("provider_consecutive_failures", String(failures));
        if (failures >= this.breakerAfterFailures) this.options.store.setMeta("provider_breaker_until", new Date(this.clock().getTime() + this.breakerMs).toISOString());
        const detail = error instanceof Error ? error.message.slice(0, 120) : "provider_error";
        this.options.store.settle(item.identity, "failed_retryable", { detail, nextAttemptAt: retryAt(this.clock, this.retryBaseMs, item.attempts) });
        return { status: "retry", identity: item.identity, outcome: "failed_retryable", detail };
      }
      try {
        decision = parseDecision(raw, interaction);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "decision_invalid";
        const terminal = item.attempts >= 3;
        this.options.store.settle(item.identity, terminal ? "failed_terminal" : "failed_retryable", {
          detail,
          ...(terminal ? {} : { nextAttemptAt: retryAt(this.clock, this.retryBaseMs, item.attempts) }),
        });
        return { status: terminal ? "completed" : "retry", identity: item.identity, outcome: terminal ? "failed_terminal" : "failed_retryable", detail };
      }
      decisionId = "decision-" + hash([item.identity, this.generation, canonical(decision)].join("\u0000")).slice(0, 32);
      this.options.store.recordDecision(item.identity, decisionId, JSON.stringify(decision));
    }

    const current = this.options.evidence.readInteraction(item.interactionId);
    if (current === null || current.lifecycle !== "active" || current.snapshot.sourceDigest !== item.sourceDigest || current.snapshot.sourceRevision !== item.sourceRevision) {
      this.options.store.settle(item.identity, "failed_terminal", { detail: "source_withdrawn_or_changed" });
      return { status: "completed", identity: item.identity, outcome: "failed_terminal", detail: "source_withdrawn_or_changed" };
    }
    if (decision.decision === "decline") {
      this.options.store.settle(item.identity, "declined", { detail: decision.reason ?? "model_declined" });
      return { status: "completed", identity: item.identity, outcome: "declined" };
    }

    const decisionNow = nowIso(this.clock);
    if (decision.expiresAt !== undefined && Date.parse(decision.expiresAt) <= Date.parse(decisionNow)) {
      this.options.store.settle(item.identity, "quarantined", { detail: "temporal_invalid" });
      return { status: "completed", identity: item.identity, outcome: "quarantined", detail: "temporal_invalid" };
    }
    const evidence = memoryEvidence(current, decision, this.options.agentId);
    const now = decisionNow;
    const policy = activePolicy(this.options.memory.read(), this.policyId, now);
    const canActivate = policy !== null && !policy.manualPerMemoryApprovalRequired && decision.basis !== "inferred";
    const id = memoryId(item.identity, decisionId!);
    const creation: MoteMemoryEventEnvelope = {
      schemaVersion: 1,
      eventId: eventId(item.identity, decisionId!, "memory-created"),
      occurredAt: now,
      event: {
        type: "memory_created",
        memoryId: id,
        content: decision.body!,
        evidence: evidence.evidence,
        scope: memoryScope(current.snapshot.scope),
        visibility: { kind: "shared" },
      },
    };
    const governance: MoteMemoryGovernanceEnvelope[] = [
      {
        eventId: eventId(item.identity, decisionId!, "attributes"),
        occurredAt: now,
        actor: { kind: "system" },
        event: {
          type: "attributes_set",
          memoryId: id,
          title: decision.title ?? "Automatic Memory",
          tags: [...(decision.tags ?? [])],
          importance: 2,
          contentClass: "standard",
          scope: memoryScope(current.snapshot.scope),
          sourceBasis: evidence.sourceBasis,
        },
      },
      {
        eventId: eventId(item.identity, decisionId!, "provenance"),
        occurredAt: now,
        actor: { kind: "system" },
        event: {
          type: "provenance_set",
          memoryId: id,
          roles: {
            sourceBasis: evidence.sourceBasis,
            discoveredBy: "trusted_interaction",
            proposedBy: this.options.agentId,
            authoredBy: this.options.agentId,
            proposalOrigin: "signal",
          },
        },
      },
      ...(decision.expiresAt === undefined ? [] : [{
        eventId: eventId(item.identity, decisionId!, "expiry"),
        occurredAt: now,
        actor: { kind: "system" as const },
        event: { type: "expiry_set" as const, memoryId: id, expiresAt: decision.expiresAt },
      }]),
      ...(canActivate ? [{
        eventId: eventId(item.identity, decisionId!, "activation"),
        occurredAt: now,
        actor: { kind: "system" as const },
        event: {
          type: "policy_activated" as const,
          memoryId: id,
          policyId: policy!.policyId,
          activationBasis: "owner_policy" as const,
          sourceBasis: decision.basis === "explicit" || decision.basis === "observed" ? decision.basis : "observed",
          generator: this.options.agentId,
        },
      }] : []),
    ];
    try {
      const outcome = this.options.memory.appendNewMemoryGuarded(creation, governance, now);
      if (outcome.status === "duplicate") {
        this.options.store.settle(item.identity, "duplicate", { memoryId: outcome.memoryId, detail: "exact_duplicate" });
        return { status: "completed", identity: item.identity, outcome: "duplicate", detail: outcome.memoryId };
      }
      if (outcome.status === "owner_review") {
        this.options.store.settle(item.identity, "quarantined", { detail: "owner_review:" + outcome.reason, memoryId: outcome.memoryIds[0] });
        return { status: "completed", identity: item.identity, outcome: "quarantined", detail: outcome.reason };
      }
      if (outcome.status === "rejected") {
        throw new Error(outcome.issues.map((issue) => issue.message).join(";"));
      }
      const state = canActivate ? "policy_activated" : "candidate";
      this.options.store.settle(item.identity, state, { memoryId: id, detail: decisionId! });
      this.audit({ type: "mote_memory_decision", outcome: state, identity: item.identity.slice(0, 16), memory_id: id });
      return { status: "completed", identity: item.identity, outcome: state, detail: id };
    } catch (error) {
      const detail = error instanceof Error ? error.message.slice(0, 160) : "memory_commit_failed";
      this.options.store.settle(item.identity, "failed_retryable", { detail, nextAttemptAt: retryAt(this.clock, this.retryBaseMs, item.attempts) });
      return { status: "retry", identity: item.identity, outcome: "failed_retryable", detail };
    }
  }

  status(): Record<string, unknown> {
    return {
      generation: this.generation,
      policyId: this.policyId ?? null,
      providerReady: this.options.provider !== undefined,
      ...this.options.store.counters(this.generation),
    };
  }

  close(): void {
    this.options.store.close();
  }
}
