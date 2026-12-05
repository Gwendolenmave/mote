import { createHash } from "node:crypto";

import type { AgentActivityScope, AgentActivityRecord } from "../domain/agent-activity.js";
import { buildDailyJournalEntry, type DailyJournalCoverage, type DailyJournalEntry, type DailyJournalSourceBinding, type DailyJournalTarget } from "../domain/daily-journal.js";
import type { MoteInteractionRecord } from "../domain/interaction-evidence.js";
import type { MoteReadingNote, MoteInterestEntry } from "../domain/interest.js";
import type { MoteEpisodeRecord } from "../domain/episode.js";
import type { MoteMemoryDecisionProvider } from "./memory-maintenance.js";

export interface MoteJournalActivityView { readonly record: AgentActivityRecord; }
export interface MoteJournalSources {
  readonly interactions: { readInteractions(): readonly MoteInteractionRecord[] };
  readonly activities: {
    readActivityViews(input?: { readonly limit?: number; readonly includeHidden?: boolean }): readonly MoteJournalActivityView[];
    readAllActivityViews?: (input?: { readonly includeHidden?: boolean }) => readonly MoteJournalActivityView[];
  };
  readonly interests: { readInterests(): readonly MoteInterestEntry[]; readNotes(): readonly MoteReadingNote[] };
  readonly episodes: { readAll(): readonly MoteEpisodeRecord[] };
  readonly current: { read(nowIso: string): readonly unknown[] };
}
export interface MoteJournalAuthority { appendJournal(entry: DailyJournalEntry): { readonly status: "appended" | "already_appended" | "rejected"; readonly reason?: string } }
export interface MoteJournalProductionControl { read(targetKey: string): { readonly state: string; readonly manifestFingerprint: string; readonly decisionId: string | null; readonly decisionJson: string | null; readonly bodySha256: string | null } | null; begin(jobId: string, targetKey: string, manifestFingerprint: string): unknown; recordDecision(targetKey: string, decisionId: string, decisionJson: string): unknown; settle(targetKey: string, state: "published" | "failed_retryable" | "failed_terminal", detail?: string, bodySha256?: string): unknown; close(): void }

export interface MoteJournalProductionOptions {
  readonly sources: MoteJournalSources;
  readonly authority: MoteJournalAuthority;
  readonly control: MoteJournalProductionControl;
  readonly provider?: MoteMemoryDecisionProvider;
  readonly modelIdentity: string;
  readonly promptSha256: string;
  readonly now?: () => Date;
}

export interface MoteJournalRunResult {
  readonly status: "published" | "already" | "declined" | "no_provider" | "refused" | "retry";
  readonly targetKey: string;
  readonly detail?: string;
}

const PROMPT = "Write one evidence-complete Daily Journal for the supplied target window. Return JSON {body:null} when the evidence is not worth a journal, otherwise {body}. Do not invent unavailable lanes, do not quote opaque media content, and do not double-count an Episode and its covered Interaction span.";

function hash(value: string): string { return createHash("sha256").update(value, "utf8").digest("hex"); }
function scopeKey(scope: AgentActivityScope | undefined): string { return JSON.stringify(scope ?? { kind: "global" }); }
function inWindow(value: string, target: DailyJournalTarget): boolean { const time = Date.parse(value); return time >= Date.parse(target.windowStart) && time < Date.parse(target.windowEnd); }
function lane(laneName: string, inventoryCount: number, includedCount: number, omittedCount: number): DailyJournalCoverage { return { lane: laneName, inventoryCount, includedCount, omittedCount }; }

interface Packet { readonly manifest: readonly DailyJournalSourceBinding[]; readonly coverage: readonly DailyJournalCoverage[]; readonly fingerprint: string; readonly data: unknown; }

export class MoteJournalProduction {
  private readonly now: () => Date;
  constructor(private readonly options: MoteJournalProductionOptions) { this.now = options.now ?? (() => new Date()); }

  private packet(target: DailyJournalTarget, scope: AgentActivityScope | undefined): Packet {
    const interactions = this.options.sources.interactions.readInteractions().filter((record) => record.lifecycle === "active" && inWindow(record.snapshot.userMessage.occurredAt, target));
    const episodes = this.options.sources.episodes.readAll().filter((record) => record.lifecycle === "active" && Date.parse(record.snapshot.endedAt) >= Date.parse(target.windowStart) && Date.parse(record.snapshot.startedAt) < Date.parse(target.windowEnd));
    const coveredMessages = new Set<string>();
    const episodeManifest: DailyJournalSourceBinding[] = [];
    for (const episode of episodes) {
      if (episode.snapshot.source.kind === "conversation_span") {
        for (const id of episode.snapshot.source.messageIds) coveredMessages.add(id);
      }
      episodeManifest.push({ kind: "context-ref", ref: { kind: "episode", id: episode.episodeId, versionHash: String(episode.snapshot.revision) }, versionHash: episode.snapshot.source.sourceHash });
    }
    const includedInteractions = interactions.filter((record) => !coveredMessages.has(record.snapshot.userMessage.messageId) && !coveredMessages.has(record.snapshot.assistantMessage.messageId));
    const interactionManifest: DailyJournalSourceBinding[] = includedInteractions.map((record) => ({ kind: "transcript-span", conversationId: record.snapshot.identity.conversationId, turnId: record.snapshot.identity.turnId, messageIds: [record.snapshot.userMessage.messageId, record.snapshot.assistantMessage.messageId], contentHash: record.snapshot.sourceDigest }));
    const allActivities = this.options.sources.activities.readAllActivityViews === undefined
      ? this.options.sources.activities.readActivityViews({ limit: 500, includeHidden: false })
      : this.options.sources.activities.readAllActivityViews({ includeHidden: false });
    const activities = allActivities.filter((view) => inWindow(view.record.occurredAt, target) && (scope === undefined || view.record.scope === undefined || scopeKey(view.record.scope) === scopeKey(scope)));
    const activityManifest: DailyJournalSourceBinding[] = activities.map((view) => ({ kind: "context-ref", ref: { kind: "activity", id: view.record.identity.activityId } }));
    const notes = this.options.sources.interests.readNotes().filter((note) => inWindow(note.committedAt, target));
    const noteManifest: DailyJournalSourceBinding[] = notes.map((note) => ({ kind: "context-ref", ref: { kind: "other", namespace: "interest-reading", id: note.id }, versionHash: note.sourceVersionId }));
    const current = this.options.sources.current.read(target.windowEnd);
    const currentManifest: DailyJournalSourceBinding[] = [{ kind: "state-snapshot", namespace: "current", observedAt: target.windowEnd, snapshotHash: hash(JSON.stringify(current)) }];
    const manifest = [...episodeManifest, ...interactionManifest, ...activityManifest, ...noteManifest, ...currentManifest];
    const coverage = [
      lane("interaction", interactions.length, includedInteractions.length, interactions.length - includedInteractions.length),
      lane("activity", activities.length, activities.length, 0),
      lane("interest-reading", notes.length, notes.length, 0),
      lane("episode", episodes.length, episodes.length, 0),
      lane("current", 1, 1, 0),
    ];
    const fingerprint = hash(JSON.stringify({ target, scope: scope ?? { kind: "global" }, manifest, coverage }));
    return {
      manifest,
      coverage,
      fingerprint,
      data: {
        target,
        scope: scope ?? { kind: "global" },
        episodes: episodes.map((entry) => ({ id: entry.episodeId, title: entry.snapshot.title, summary: entry.snapshot.summary, claims: entry.snapshot.claims })),
        interactions: includedInteractions.map((record) => ({ turnId: record.snapshot.identity.turnId, user: record.snapshot.userMessage, assistant: record.snapshot.assistantMessage })),
        activities: activities.map((view) => ({ id: view.record.identity.activityId, kind: view.record.kind, note: view.record.note, refs: view.record.contextRefs })),
        readings: notes.map((note) => ({ id: note.id, body: note.body, sourceVersionId: note.sourceVersionId })),
        current,
      },
    };
  }

  async run(input: { readonly target: DailyJournalTarget; readonly scope?: AgentActivityScope }): Promise<MoteJournalRunResult> {
    const targetKey = hash(JSON.stringify({ target: input.target, scope: input.scope ?? { kind: "global" } }));
    const packet = this.packet(input.target, input.scope);
    const jobId = "journal-job-" + targetKey.slice(0, 32);
    const prior = this.options.control.read(targetKey);
    if (prior?.state === "published" && prior.bodySha256 !== null && prior.manifestFingerprint === packet.fingerprint) return { status: "already", targetKey };
    this.options.control.begin(jobId, targetKey, packet.fingerprint);
    let decision: { readonly body: string | null };
    const sourceChanged = prior !== null && prior.manifestFingerprint !== packet.fingerprint;
    if (!sourceChanged && prior?.decisionJson !== null && prior?.decisionJson !== undefined) {
      decision = JSON.parse(prior.decisionJson) as { body: string | null };
    } else {
      if (this.options.provider === undefined) return { status: "no_provider", targetKey };
      try {
        const raw = await this.options.provider.ask(PROMPT, packet.data);
        if (raw["body"] !== null && typeof raw["body"] !== "string") throw new Error("mote_journal_decision_invalid");
        if (typeof raw["body"] === "string" && raw["body"].trim().length === 0) throw new Error("mote_journal_decision_invalid");
        decision = { body: raw["body"] as string | null };
      } catch (error) {
        this.options.control.settle(targetKey, "failed_retryable", error instanceof Error ? error.message : "journal_provider_failed");
        return { status: "retry", targetKey };
      }
      this.options.control.recordDecision(targetKey, "decision-" + hash(JSON.stringify(decision)).slice(0, 32), JSON.stringify(decision));
    }
    if (decision.body === null) {
      this.options.control.settle(targetKey, "published", "declined", hash("declined:" + packet.fingerprint));
      return { status: "declined", targetKey };
    }
    const entry = buildDailyJournalEntry({
      target: input.target,
      ...(input.scope === undefined ? {} : { scope: input.scope }),
      body: decision.body,
      sourceManifest: packet.manifest,
      coverage: packet.coverage,
      evidenceAudit: { inputFingerprint: packet.fingerprint, sourceReadsComplete: true, manifestFingerprint: packet.fingerprint },
      promptSha256: this.options.promptSha256,
      modelIdentity: this.options.modelIdentity,
    });
    const outcome = this.options.authority.appendJournal(entry);
    if (outcome.status === "rejected") {
      this.options.control.settle(targetKey, "failed_retryable", outcome.reason ?? "journal_authority_rejected");
      return { status: "retry", targetKey };
    }
    this.options.control.settle(targetKey, "published", outcome.status, entry.bodySha256);
    return { status: outcome.status === "already_appended" ? "already" : "published", targetKey };
  }
}
