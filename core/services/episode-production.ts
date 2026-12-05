import { createHash } from "node:crypto";

import {
  canonicalMoteEvidenceJson,
  type MoteEvidenceScope,
  type MoteInteractionRecord,
} from "../domain/interaction-evidence.js";
import type { MoteEpisodeClaim, MoteEpisodeScope } from "../domain/episode.js";
import type {
  MoteEpisodeProjectionInput,
  MoteEpisodeProjectionResult,
  MoteEpisodeProjectionStore,
  MoteEpisodeSourceQualifier,
} from "./episode-projection.js";
import { projectMoteEpisode } from "./episode-projection.js";
import type {
  MoteMemoryDecisionProvider,
} from "./memory-maintenance.js";

export const MOTE_EPISODE_PRODUCTION_GENERATION = "mote-episode-production-v1" as const;

export type MoteEpisodeProductionState =
  | "deferred"
  | "processing"
  | "declined"
  | "published"
  | "failed_retryable"
  | "failed_terminal"
  | "quarantined";

export type MoteEpisodeSegmentationDecision = "split" | "merge";

export interface MoteEpisodeSegmentationOverride {
  readonly overrideId: string;
  readonly source: string;
  readonly conversationId: string;
  readonly scope: MoteEvidenceScope;
  readonly leftTurnId: string;
  readonly rightTurnId: string;
  readonly decision: MoteEpisodeSegmentationDecision;
  readonly createdAt: string;
}

export interface MoteEpisodeProductionJob {
  readonly identity: string;
  readonly source: string;
  readonly conversationId: string;
  readonly firstTurnId: string;
  readonly lastTurnId: string;
  readonly messageIds: readonly string[];
  readonly scope: MoteEvidenceScope;
  readonly sourceHash: string;
  readonly sourceRevision: string;
  readonly qualificationDigest: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly generation: string;
  readonly state: MoteEpisodeProductionState;
  readonly attempts: number;
  readonly queuedAt: string;
  readonly nextAttemptAt: string | null;
  readonly decidedAt: string | null;
  readonly decisionId: string | null;
  readonly summaryJson: string | null;
  readonly episodeId: string | null;
  readonly detail: string | null;
}

export interface MoteEpisodeFrontierState {
  readonly key: string;
  readonly source: string;
  readonly conversationId: string;
  readonly scope: MoteEvidenceScope;
  readonly lastClosedFirstTurnId: string | null;
  readonly lastClosedLastTurnId: string | null;
  readonly openFirstTurnId: string | null;
  readonly openLastTurnId: string | null;
  readonly updatedAt: string;
}

export interface MoteEpisodeProductionEnqueueInput {
  readonly job: Omit<MoteEpisodeProductionJob, "identity" | "state" | "attempts" | "nextAttemptAt" | "decidedAt" | "decisionId" | "summaryJson" | "episodeId" | "detail">;
}

export interface MoteEpisodeProductionStore {
  readFrontier(key: string): MoteEpisodeFrontierState | null;
  writeFrontier(frontier: MoteEpisodeFrontierState): void;
  enqueue(input: MoteEpisodeProductionEnqueueInput): { readonly status: "enqueued" | "already_enqueued"; readonly job: MoteEpisodeProductionJob };
  readJob(identity: string): MoteEpisodeProductionJob | null;
  claimNext(nowIso: string, generation: string): MoteEpisodeProductionJob | null;
  recoverProcessing(generation: string, nowIso: string): number;
  recordSummary(identity: string, decisionId: string, summaryJson: string): MoteEpisodeProductionJob;
  settle(
    identity: string,
    state: Exclude<MoteEpisodeProductionState, "deferred" | "processing">,
    options?: { readonly detail?: string; readonly episodeId?: string; readonly nextAttemptAt?: string | null },
  ): MoteEpisodeProductionJob;
  reserveCall(identity: string, callId: string, reservedAt: string): void;
  settleCall(callId: string, outcome: string, settledAt: string): void;
  callsReservedSince(sinceIso: string): number;
  getMeta(key: string): string | null;
  setMeta(key: string, value: string): void;
  counters(generation: string): Readonly<Record<MoteEpisodeProductionState, number>>;
  readSegmentationOverrides(source: string, conversationId: string, scope: MoteEvidenceScope): readonly MoteEpisodeSegmentationOverride[];
  appendSegmentationOverride(override: MoteEpisodeSegmentationOverride): { readonly status: "appended" | "already_appended" };
  close(): void;
}

export interface MoteEpisodeProductionEvidenceReader {
  readInteractions(): readonly MoteInteractionRecord[];
}

export interface MoteEpisodeProductionOptions {
  readonly evidence: MoteEpisodeProductionEvidenceReader;
  readonly qualifier: MoteEpisodeSourceQualifier;
  readonly episodes: MoteEpisodeProjectionStore;
  readonly store: MoteEpisodeProductionStore;
  readonly modelIdentity: string;
  readonly provider?: MoteMemoryDecisionProvider;
  readonly generation?: string;
  readonly now?: () => Date;
  readonly hardGapMs?: number;
  readonly maxTurnsPerEpisode?: number;
  readonly maxEnqueuesPerReconcile?: number;
  readonly maxCallsPerHour?: number;
  readonly maxCallsPerDay?: number;
  readonly retryBaseMs?: number;
  readonly audit?: (event: Record<string, unknown>) => void;
}

export interface MoteEpisodeReconcileResult {
  readonly groups: number;
  readonly closedSegments: number;
  readonly enqueued: number;
  readonly incomplete: boolean;
}

export interface MoteEpisodeTickResult {
  readonly status: "idle" | "no_provider" | "deferred" | "completed" | "retry";
  readonly identity?: string;
  readonly outcome?: MoteEpisodeProductionState;
  readonly detail?: string;
}

export const MOTE_EPISODE_SUMMARY_INSTRUCTION = [
  "You are the isolated Mote Episode summary lane.",
  "Return exactly one JSON object and no markdown.",
  "Summarize one closed, exact conversation span as chronological experience, not durable factual Memory.",
  "Use decline when the span has no coherent reusable experience. For publish, return title, summary and claims.",
  "Every claim must cite one or more message IDs from the supplied span. Never cite an ID outside the span and never invent unseen media content.",
].join("\n");

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonical(value: unknown): string {
  return canonicalMoteEvidenceJson(value);
}

function instant(value: string): void {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) throw new Error("mote_episode_production_time_invalid");
}

function bounded(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new Error("mote_episode_summary_" + field + "_invalid");
  const result = value.trim();
  if (result.length === 0 || Array.from(result).length > max) throw new Error("mote_episode_summary_" + field + "_invalid");
  return result;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("mote_episode_summary_object_invalid");
  return value as Record<string, unknown>;
}

function scopeEqual(left: MoteEvidenceScope, right: MoteEvidenceScope): boolean {
  return canonical(left) === canonical(right);
}

function episodeScope(scope: MoteEvidenceScope): MoteEpisodeScope {
  return scope.kind === "global" ? { kind: "global" } : { kind: scope.kind, id: scope.id };
}

function frontierKey(source: string, conversationId: string, scope: MoteEvidenceScope): string {
  return hash(canonical({ schemaVersion: 1, source, conversationId, scope })).slice(0, 48);
}

export function deriveMoteEpisodeProductionJobIdentity(input: {
  readonly source: string;
  readonly conversationId: string;
  readonly firstTurnId: string;
  readonly lastTurnId: string;
  readonly sourceHash: string;
  readonly generation: string;
}): string {
  return "episode-job-" + hash(canonical({
    source: input.source,
    conversationId: input.conversationId,
    firstTurnId: input.firstTurnId,
    lastTurnId: input.lastTurnId,
    sourceHash: input.sourceHash,
    generation: input.generation,
  })).slice(0, 40);
}

export function deriveMoteEpisodeSegmentationOverrideId(input: Omit<MoteEpisodeSegmentationOverride, "overrideId">): string {
  return "episode-override-" + hash(canonical(input)).slice(0, 40);
}

interface Segment {
  readonly records: readonly MoteInteractionRecord[];
  readonly closed: boolean;
}

export function segmentMoteInteractions(input: {
  readonly records: readonly MoteInteractionRecord[];
  readonly nowMs: number;
  readonly hardGapMs: number;
  readonly maxTurns: number;
  readonly overrides?: readonly MoteEpisodeSegmentationOverride[];
}): readonly Segment[] {
  const records = [...input.records]
    .filter((record) => record.lifecycle === "active")
    .sort((left, right) =>
      left.snapshot.userMessage.occurredAt.localeCompare(right.snapshot.userMessage.occurredAt) ||
      left.snapshot.identity.turnId.localeCompare(right.snapshot.identity.turnId),
    );
  const segments: Segment[] = [];
  let current: MoteInteractionRecord[] = [];
  const close = (closed: boolean): void => {
    if (current.length > 0) segments.push({ records: current, closed });
    current = [];
  };
  for (const record of records) {
    const previous = current[current.length - 1];
    const gap = previous === undefined
      ? 0
      : Date.parse(record.snapshot.userMessage.occurredAt) - Date.parse(previous.snapshot.assistantMessage.occurredAt);
    if (previous !== undefined) {
      const boundary = decideMoteEpisodeBoundary({
        previous,
        current: record,
        gapMs: gap,
        hardGapMs: input.hardGapMs,
        currentTurnCount: current.length,
        maxTurns: input.maxTurns,
        overrides: input.overrides,
      });
      if (boundary.decision === "split") close(true);
    }
    current.push(record);
  }
  if (current.length > 0) {
    const last = current[current.length - 1]!;
    const idle = input.nowMs - Date.parse(last.snapshot.assistantMessage.occurredAt) >= input.hardGapMs;
    close(idle);
  }
  return segments;
}

export function decideMoteEpisodeBoundary(input: {
  readonly previous: MoteInteractionRecord;
  readonly current: MoteInteractionRecord;
  readonly gapMs: number;
  readonly hardGapMs: number;
  readonly currentTurnCount: number;
  readonly maxTurns: number;
  readonly overrides?: readonly MoteEpisodeSegmentationOverride[];
}): { readonly decision: MoteEpisodeSegmentationDecision; readonly reason: "max_turns" | "override" | "hard_gap" | "topic_shift" | "continuation" } {
  const override = input.overrides?.find((candidate) =>
    candidate.leftTurnId === input.previous.snapshot.identity.turnId &&
    candidate.rightTurnId === input.current.snapshot.identity.turnId,
  );
  if (input.currentTurnCount >= input.maxTurns) {
    if (override?.decision === "merge") {
      throw new Error(
        "mote_episode_override_conflicts_max_turns:" + override.overrideId,
      );
    }
    if (override?.decision === "split") {
      return { decision: "split", reason: "override" };
    }
    return { decision: "split", reason: "max_turns" };
  }
  if (override !== undefined) return { decision: override.decision, reason: "override" };
  if (input.gapMs > input.hardGapMs) return { decision: "split", reason: "hard_gap" };
  const previousTokens = normalizedTurnTokens(input.previous);
  const currentTokens = normalizedTurnTokens(input.current);
  if (previousTokens.size > 0 && currentTokens.size > 0) {
    const shared = [...previousTokens].some((token) => currentTokens.has(token));
    if (!shared) return { decision: "split", reason: "topic_shift" };
  }
  return { decision: "merge", reason: "continuation" };
}

function normalizedTurnTokens(record: MoteInteractionRecord): ReadonlySet<string> {
  const stopWords = new Set(["a", "an", "and", "are", "be", "but", "for", "in", "is", "it", "of", "on", "or", "should", "that", "the", "this", "to", "we", "will"]);
  const text = [record.snapshot.userMessage, record.snapshot.assistantMessage]
    .filter((message) => message.kind === "text")
    .map((message) => message.content)
    .join(" ")
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}]+/gu, " ");
  return new Set(text.split(/\s+/u).filter((token) => Array.from(token).length >= 2 && !stopWords.has(token)));
}

function parseSummary(value: Record<string, unknown>, messageIds: readonly string[]): {
  readonly decision: "decline" | "publish";
  readonly title?: string;
  readonly summary?: string;
  readonly claims?: readonly MoteEpisodeClaim[];
  readonly reason?: string;
} {
  const decision = value["decision"];
  if (decision === "decline") return { decision, ...(value["reason"] === undefined ? {} : { reason: bounded(value["reason"], "reason", 256) }) };
  if (decision !== "publish") throw new Error("mote_episode_summary_decision_invalid");
  const rawClaims = value["claims"];
  if (!Array.isArray(rawClaims) || rawClaims.length === 0 || rawClaims.length > 32) throw new Error("mote_episode_summary_claims_invalid");
  const allowed = new Set(messageIds);
  const claims = rawClaims.map((raw) => {
    const claim = record(raw);
    const refs = claim["evidenceRefs"];
    if (!Array.isArray(refs) || refs.length === 0 || refs.length > 32 || !refs.every((ref) => typeof ref === "string" && allowed.has(ref))) {
      throw new Error("mote_episode_summary_evidence_invalid");
    }
    return { text: bounded(claim["text"], "claim", 1_000), evidenceRefs: [...new Set(refs as string[])] };
  });
  return {
    decision,
    title: bounded(value["title"], "title", 256),
    summary: bounded(value["summary"], "summary", 3_000),
    claims,
  };
}

function sourceMessageData(records: readonly MoteInteractionRecord[]): readonly Record<string, unknown>[] {
  return records.flatMap((record) => [
    record.snapshot.userMessage,
    record.snapshot.assistantMessage,
  ]);
}

function nowIso(clock: () => Date): string {
  const value = clock();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error("mote_episode_production_clock_invalid");
  return value.toISOString();
}

function retryAt(clock: () => Date, baseMs: number, attempts: number): string {
  return new Date(clock().getTime() + Math.min(6 * 3600_000, baseMs * 2 ** Math.max(0, attempts - 1))).toISOString();
}

export class MoteEpisodeProduction {
  private readonly clock: () => Date;
  private readonly generation: string;
  private readonly hardGapMs: number;
  private readonly maxTurns: number;
  private readonly maxEnqueues: number;
  private readonly maxCallsPerHour: number;
  private readonly maxCallsPerDay: number;
  private readonly retryBaseMs: number;
  private readonly audit: (event: Record<string, unknown>) => void;
  private inFlight = false;

  constructor(private readonly options: MoteEpisodeProductionOptions) {
    this.clock = options.now ?? (() => new Date());
    this.generation = options.generation ?? MOTE_EPISODE_PRODUCTION_GENERATION;
    this.hardGapMs = options.hardGapMs ?? 30 * 60_000;
    this.maxTurns = options.maxTurnsPerEpisode ?? 16;
    this.maxEnqueues = options.maxEnqueuesPerReconcile ?? 25;
    this.maxCallsPerHour = options.maxCallsPerHour ?? 6;
    this.maxCallsPerDay = options.maxCallsPerDay ?? 48;
    this.retryBaseMs = options.retryBaseMs ?? 5 * 60_000;
    this.audit = options.audit ?? (() => undefined);
    if (!Number.isSafeInteger(this.hardGapMs) || this.hardGapMs < 1_000 || !Number.isSafeInteger(this.maxTurns) || this.maxTurns < 1) throw new Error("mote_episode_production_bounds_invalid");
  }

  reconcile(): MoteEpisodeReconcileResult {
    let records: readonly MoteInteractionRecord[];
    try {
      records = this.options.evidence.readInteractions();
    } catch {
      return { groups: 0, closedSegments: 0, enqueued: 0, incomplete: true };
    }
    const groups = new Map<string, MoteInteractionRecord[]>();
    for (const record of records) {
      if (record.lifecycle !== "active") continue;
      const key = frontierKey(record.snapshot.identity.source, record.snapshot.identity.conversationId, record.snapshot.scope);
      const group = groups.get(key) ?? [];
      group.push(record);
      groups.set(key, group);
    }
    let closedSegments = 0;
    let enqueued = 0;
    let incomplete = false;
    const now = this.clock().getTime();
    for (const [key, group] of groups) {
      const first = group[0]!;
      const overrides = this.options.store.readSegmentationOverrides(
        first.snapshot.identity.source,
        first.snapshot.identity.conversationId,
        first.snapshot.scope,
      );
      const segments = segmentMoteInteractions({ records: group, nowMs: now, hardGapMs: this.hardGapMs, maxTurns: this.maxTurns, overrides });
      const closed = segments.filter((segment) => segment.closed);
      closedSegments += closed.length;
      const lastClosed = closed[closed.length - 1];
      const open = segments.find((segment) => !segment.closed);
      const frontier: MoteEpisodeFrontierState = {
        key,
        source: first.snapshot.identity.source,
        conversationId: first.snapshot.identity.conversationId,
        scope: first.snapshot.scope,
        lastClosedFirstTurnId: lastClosed?.records[0]?.snapshot.identity.turnId ?? null,
        lastClosedLastTurnId: lastClosed?.records.at(-1)?.snapshot.identity.turnId ?? null,
        openFirstTurnId: open?.records[0]?.snapshot.identity.turnId ?? null,
        openLastTurnId: open?.records.at(-1)?.snapshot.identity.turnId ?? null,
        updatedAt: nowIso(this.clock),
      };
      this.options.store.writeFrontier(frontier);
      for (const segment of closed) {
        if (enqueued >= this.maxEnqueues) {
          incomplete = true;
          break;
        }
        const segmentRecords = segment.records;
        const firstRecord = segmentRecords[0]!;
        const lastRecord = segmentRecords.at(-1)!;
        const messageIds = segmentRecords.flatMap((record) => [record.snapshot.userMessage.messageId, record.snapshot.assistantMessage.messageId]);
        // The source adapter derives the runtime hash from its active
        // Interaction records. A model/caller-supplied hash is never used to
        // create a frontier job.
        const source = this.options.qualifier.deriveConversationSpan?.({
          conversationId: firstRecord.snapshot.identity.conversationId,
          firstTurnId: firstRecord.snapshot.identity.turnId,
          lastTurnId: lastRecord.snapshot.identity.turnId,
          messageIds,
          scope: firstRecord.snapshot.scope,
        });
        if (source === undefined || source === null) continue;
        const identity = deriveMoteEpisodeProductionJobIdentity({
          source: firstRecord.snapshot.identity.source,
          conversationId: firstRecord.snapshot.identity.conversationId,
          firstTurnId: firstRecord.snapshot.identity.turnId,
          lastTurnId: lastRecord.snapshot.identity.turnId,
          sourceHash: source.sourceHash,
          generation: this.generation,
        });
        const result = this.options.store.enqueue({
          job: {
            source: firstRecord.snapshot.identity.source,
            conversationId: firstRecord.snapshot.identity.conversationId,
            firstTurnId: firstRecord.snapshot.identity.turnId,
            lastTurnId: lastRecord.snapshot.identity.turnId,
            messageIds,
            scope: firstRecord.snapshot.scope,
            sourceHash: source.sourceHash,
            sourceRevision: source.sourceRevision,
            qualificationDigest: source.qualificationDigest,
            startedAt: firstRecord.snapshot.userMessage.occurredAt,
            endedAt: lastRecord.snapshot.assistantMessage.occurredAt,
            generation: this.generation,
            queuedAt: nowIso(this.clock),
          },
        });
        if (result.status === "enqueued") enqueued += 1;
      }
    }
    this.audit({ type: "mote_episode_reconcile", groups: groups.size, closed_segments: closedSegments, enqueued, incomplete });
    return { groups: groups.size, closedSegments, enqueued, incomplete };
  }

  async tick(): Promise<MoteEpisodeTickResult> {
    if (this.inFlight) return { status: "idle" };
    if (this.options.provider === undefined) return { status: "no_provider" };
    const now = nowIso(this.clock);
    if (
      this.options.store.callsReservedSince(new Date(Date.parse(now) - 3600_000).toISOString()) >= this.maxCallsPerHour ||
      this.options.store.callsReservedSince(new Date(Date.parse(now) - 86400_000).toISOString()) >= this.maxCallsPerDay
    ) return { status: "deferred", detail: "provider_budget" };
    const job = this.options.store.claimNext(now, this.generation);
    if (job === null) return { status: "idle" };
    this.inFlight = true;
    try {
      return await this.process(job);
    } finally {
      this.inFlight = false;
    }
  }

  private selectJobRecords(job: MoteEpisodeProductionJob): readonly MoteInteractionRecord[] {
    const records = this.options.evidence.readInteractions()
      .filter((record) => record.lifecycle === "active")
      .filter((record) => record.snapshot.identity.source === job.source)
      .filter((record) => record.snapshot.identity.conversationId === job.conversationId)
      .filter((record) => scopeEqual(record.snapshot.scope, job.scope))
      .sort((left, right) => left.snapshot.userMessage.occurredAt.localeCompare(right.snapshot.userMessage.occurredAt) || left.snapshot.identity.turnId.localeCompare(right.snapshot.identity.turnId));
    const first = records.findIndex((record) => record.snapshot.identity.turnId === job.firstTurnId);
    const last = records.findIndex((record) => record.snapshot.identity.turnId === job.lastTurnId);
    if (first < 0 || last < first) return [];
    const selected = records.slice(first, last + 1);
    const ids = selected.flatMap((record) => [record.snapshot.userMessage.messageId, record.snapshot.assistantMessage.messageId]);
    return canonical(ids) === canonical(job.messageIds) ? selected : [];
  }

  private async process(job: MoteEpisodeProductionJob): Promise<MoteEpisodeTickResult> {
    const records = this.selectJobRecords(job);
    if (records.length === 0) {
      this.options.store.settle(job.identity, "failed_terminal", { detail: "source_withdrawn_or_changed" });
      return { status: "completed", identity: job.identity, outcome: "failed_terminal", detail: "source_withdrawn_or_changed" };
    }
    const qualification = this.options.qualifier.qualify({
      conversationId: job.conversationId,
      firstTurnId: job.firstTurnId,
      lastTurnId: job.lastTurnId,
      messageIds: job.messageIds,
      sourceHash: job.sourceHash,
      scope: job.scope,
    });
    if (qualification === null || qualification.qualificationDigest !== job.qualificationDigest) {
      this.options.store.settle(job.identity, "failed_terminal", { detail: "source_withdrawn_or_changed" });
      return { status: "completed", identity: job.identity, outcome: "failed_terminal", detail: "source_withdrawn_or_changed" };
    }
    let summary: ReturnType<typeof parseSummary>;
    let decisionId = job.decisionId;
    if (job.summaryJson !== null && decisionId !== null) {
      summary = parseSummary(JSON.parse(job.summaryJson) as Record<string, unknown>, job.messageIds);
    } else {
      const callId = "call-" + hash(job.identity + "\u0000" + String(job.attempts)).slice(0, 32);
      this.options.store.reserveCall(job.identity, callId, nowIso(this.clock));
      let raw: Record<string, unknown>;
      try {
        raw = await this.options.provider!.ask(MOTE_EPISODE_SUMMARY_INSTRUCTION, {
          source: job.source,
          conversationId: job.conversationId,
          firstTurnId: job.firstTurnId,
          lastTurnId: job.lastTurnId,
          messageIds: job.messageIds,
          scope: job.scope,
          messages: sourceMessageData(records),
        });
        this.options.store.settleCall(callId, "ok", nowIso(this.clock));
      } catch (error) {
        this.options.store.settleCall(callId, "error", nowIso(this.clock));
        const detail = error instanceof Error ? error.message.slice(0, 120) : "provider_error";
        this.options.store.settle(job.identity, "failed_retryable", { detail, nextAttemptAt: retryAt(this.clock, this.retryBaseMs, job.attempts) });
        return { status: "retry", identity: job.identity, outcome: "failed_retryable", detail };
      }
      try {
        summary = parseSummary(raw, job.messageIds);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "summary_invalid";
        const terminal = job.attempts >= 3;
        this.options.store.settle(job.identity, terminal ? "failed_terminal" : "failed_retryable", { detail, ...(terminal ? {} : { nextAttemptAt: retryAt(this.clock, this.retryBaseMs, job.attempts) }) });
        return { status: terminal ? "completed" : "retry", identity: job.identity, outcome: terminal ? "failed_terminal" : "failed_retryable", detail };
      }
      decisionId = "decision-" + hash([job.identity, this.generation, canonical(summary)].join("\u0000")).slice(0, 32);
      this.options.store.recordSummary(job.identity, decisionId, JSON.stringify(summary));
    }
    const current = this.options.qualifier.qualify({
      conversationId: job.conversationId,
      firstTurnId: job.firstTurnId,
      lastTurnId: job.lastTurnId,
      messageIds: job.messageIds,
      sourceHash: job.sourceHash,
      scope: job.scope,
    });
    if (current === null || current.qualificationDigest !== job.qualificationDigest) {
      this.options.store.settle(job.identity, "failed_terminal", { detail: "source_withdrawn_or_changed" });
      return { status: "completed", identity: job.identity, outcome: "failed_terminal", detail: "source_withdrawn_or_changed" };
    }
    if (summary.decision === "decline") {
      this.options.store.settle(job.identity, "declined", { detail: summary.reason ?? "model_declined" });
      return { status: "completed", identity: job.identity, outcome: "declined" };
    }
    const now = nowIso(this.clock);
    const projection: MoteEpisodeProjectionInput = {
      modelIdentity: this.options.modelIdentity,
      promptSha256: hash(MOTE_EPISODE_SUMMARY_INSTRUCTION),
      occurredAt: now,
      conversationId: job.conversationId,
      firstTurnId: job.firstTurnId,
      lastTurnId: job.lastTurnId,
      messageIds: job.messageIds,
      sourceHash: job.sourceHash,
      title: summary.title!,
      summary: summary.summary!,
      claims: summary.claims!,
      startedAt: job.startedAt,
      endedAt: job.endedAt,
      scope: episodeScope(job.scope),
      sourceQualification: qualification,
      sourceQualifier: this.options.qualifier,
    };
    try {
      // The projection seam owns exact replay, owner precedence and the final
      // append.
      const projectionResult: MoteEpisodeProjectionResult = projectMoteEpisode(this.options.episodes, projection);
      this.options.store.settle(job.identity, "published", { episodeId: projectionResult.episodeId, detail: decisionId! });
      return { status: "completed", identity: job.identity, outcome: "published", detail: projectionResult.episodeId };
    } catch (error) {
      const detail = error instanceof Error ? error.message.slice(0, 160) : "episode_commit_failed";
      const quarantined = /owner_override_protected|inactive/u.test(detail);
      this.options.store.settle(job.identity, quarantined ? "quarantined" : "failed_retryable", { detail, ...(quarantined ? {} : { nextAttemptAt: retryAt(this.clock, this.retryBaseMs, job.attempts) }) });
      return { status: quarantined ? "completed" : "retry", identity: job.identity, outcome: quarantined ? "quarantined" : "failed_retryable", detail };
    }
  }

  status(): Record<string, unknown> {
    return { generation: this.generation, providerReady: this.options.provider !== undefined, ...this.options.store.counters(this.generation) };
  }

  close(): void {
    this.options.store.close();
  }
}
