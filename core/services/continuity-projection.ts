import { createHash } from "node:crypto";

import type { MoteContinuityProjectionEntry, MoteContinuityProjectionSource } from "../domain/continuity-projection.js";
import type { DailyJournalEntry } from "../domain/daily-journal.js";
import type { AgentActivityRecord } from "../domain/agent-activity.js";
import type { MoteEpisodeRecord } from "../domain/episode.js";
import type { MoteMemoryDecisionProvider } from "./memory-maintenance.js";

export interface MoteContinuityProjectionSources {
  readonly journals: { readLatestJournals(limit?: number): readonly DailyJournalEntry[] };
  readonly activities: {
    readActivityViews(input?: { readonly limit?: number; readonly includeHidden?: boolean }): readonly { readonly record: AgentActivityRecord }[];
    readAllActivityViews?: (input?: { readonly includeHidden?: boolean }) => readonly { readonly record: AgentActivityRecord }[];
  };
  readonly episodes: { readAll(): readonly MoteEpisodeRecord[] };
  readonly current?: { read(nowIso: string): readonly unknown[] };
}

export interface MoteContinuityProjectionAuthority {
  readContinuityProjections(limit?: number): readonly MoteContinuityProjectionEntry[];
  appendContinuityProjection(entry: MoteContinuityProjectionEntry, expectedRevision: number | null): { readonly status: "appended" | "already_appended" | "rejected"; readonly reason?: string };
}

export interface MoteContinuityProjectionOptions {
  readonly sources: MoteContinuityProjectionSources;
  readonly authority: MoteContinuityProjectionAuthority;
  readonly provider?: MoteMemoryDecisionProvider;
  readonly modelIdentity: string;
  readonly promptSha256: string;
  readonly now?: () => Date;
}

export interface MoteContinuityProjectionTarget {
  readonly key: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly scope?: string;
}

export type MoteContinuityProjectionRunResult =
  | { readonly status: "published" | "already" | "no_provider" | "refused" | "retry"; readonly key: string; readonly detail?: string };

const PROMPT = "Write a bounded provider-neutral continuity projection for the supplied recent/week/month evidence. Return JSON {body}. It is derived Continuity, never Memory. Use only supplied sources, disclose omissions, and do not invent missing lanes.";

function hash(value: string): string { return createHash("sha256").update(value, "utf8").digest("hex"); }
function inWindow(value: string, target: MoteContinuityProjectionTarget): boolean { return Date.parse(value) >= Date.parse(target.windowStart) && Date.parse(value) < Date.parse(target.windowEnd); }

function census(options: MoteContinuityProjectionOptions, target: MoteContinuityProjectionTarget): { manifest: readonly MoteContinuityProjectionSource[]; fingerprint: string; data: unknown } {
  const journals = options.sources.journals.readLatestJournals(365).filter((entry) => Date.parse(entry.target.windowEnd) > Date.parse(target.windowStart) && Date.parse(entry.target.windowStart) < Date.parse(target.windowEnd));
  const allActivities = options.sources.activities.readAllActivityViews === undefined
    ? options.sources.activities.readActivityViews({ limit: 500, includeHidden: false })
    : options.sources.activities.readAllActivityViews({ includeHidden: false });
  const activities = allActivities.filter((view) => inWindow(view.record.occurredAt, target));
  const episodes = options.sources.episodes.readAll().filter((record) => record.lifecycle === "active" && Date.parse(record.snapshot.endedAt) >= Date.parse(target.windowStart) && Date.parse(record.snapshot.startedAt) < Date.parse(target.windowEnd));
  const current = options.sources.current?.read(target.windowEnd) ?? [];
  const manifest: MoteContinuityProjectionSource[] = [
    ...journals.map((entry) => ({ lane: "journal", sourceId: entry.target.date + ":" + entry.target.timezone, versionHash: entry.bodySha256 })),
    ...activities.map((view) => ({ lane: "activity", sourceId: view.record.identity.activityId, versionHash: hash(JSON.stringify(view.record.contextRefs)) })),
    ...episodes.map((record) => ({ lane: "episode", sourceId: record.episodeId, versionHash: record.snapshot.source.sourceHash + ":" + String(record.snapshot.revision) })),
    { lane: "current", sourceId: "current@" + target.windowEnd, versionHash: hash(JSON.stringify(current)) },
  ];
  const fingerprint = hash(JSON.stringify({ schema: "mote-continuity-census-v1", target, manifest }));
  return {
    manifest,
    fingerprint,
    data: {
      target,
      scope: target.scope ?? "global",
      journals: journals.map((entry) => ({ date: entry.target.date, body: entry.body, bodySha256: entry.bodySha256 })),
      activities: activities.map((view) => ({ id: view.record.identity.activityId, kind: view.record.kind, note: view.record.note, refs: view.record.contextRefs })),
      episodes: episodes.map((record) => ({ id: record.episodeId, title: record.snapshot.title, summary: record.snapshot.summary, revision: record.snapshot.revision })),
      current,
    },
  };
}

export class MoteContinuityProjection {
  constructor(private readonly options: MoteContinuityProjectionOptions) {}

  async run(target: MoteContinuityProjectionTarget): Promise<MoteContinuityProjectionRunResult> {
    const packet = census(this.options, target);
    const prior = this.options.authority.readContinuityProjections(365).find((entry) => entry.key === target.key);
    if (prior?.sourceFingerprint === packet.fingerprint) return { status: "already", key: target.key };
    if (this.options.provider === undefined) return { status: "no_provider", key: target.key };
    let raw: Record<string, unknown>;
    try {
      raw = await this.options.provider.ask(PROMPT, packet.data);
    } catch (error) {
      return { status: "retry", key: target.key, detail: error instanceof Error ? error.message : "provider_failed" };
    }
    if (typeof raw["body"] !== "string" || raw["body"].trim().length === 0) return { status: "refused", key: target.key, detail: "projection_body_invalid" };
    const after = census(this.options, target);
    if (after.fingerprint !== packet.fingerprint) return { status: "refused", key: target.key, detail: "source_changed_during_generation" };
    const entry: MoteContinuityProjectionEntry = {
      schemaVersion: 1,
      key: target.key,
      revision: (prior?.revision ?? -1) + 1,
      windowStart: target.windowStart,
      windowEnd: target.windowEnd,
      scope: target.scope ?? "global",
      body: raw["body"].trim(),
      bodySha256: hash(raw["body"].trim()),
      sourceManifest: packet.manifest,
      sourceFingerprint: packet.fingerprint,
      promptSha256: this.options.promptSha256,
      modelIdentity: this.options.modelIdentity,
    };
    const outcome = this.options.authority.appendContinuityProjection(entry, prior?.revision ?? null);
    if (outcome.status === "rejected") return { status: "refused", key: target.key, detail: outcome.reason };
    return { status: outcome.status === "already_appended" ? "already" : "published", key: target.key };
  }
}
