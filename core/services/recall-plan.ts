import type { MoteMemoryActiveScope } from "../domain/memory-ledger.js";
import type { MoteContextScope, MoteContextSnapshot } from "./mote-context-snapshot.js";
import type { MoteEpisodeContext } from "./episode-context.js";
import type { MoteContinuityContext } from "./continuity-context.js";

export interface MoteRecallExposureRef {
  readonly kind: "memory" | "episode";
  readonly id: string;
  readonly versionHash?: string;
}

export interface MoteRecallTemporalRange {
  readonly start: string;
  readonly end: string;
}

export interface MoteRecallLaneBudget {
  readonly maxItems: number;
  readonly maxChars: number;
}

export interface MoteRecallPlan {
  readonly query: string;
  readonly activeScopes: readonly MoteMemoryActiveScope[];
  readonly exactEpisodeId: string | null;
  readonly temporalRange: MoteRecallTemporalRange | null;
  readonly correctionHint: string | null;
  readonly recentExposureRefs: readonly MoteRecallExposureRef[];
  readonly memoryBudget: MoteRecallLaneBudget;
  readonly episodeBudget: MoteRecallLaneBudget;
  readonly globalMaxChars: number;
  readonly explicitRecall: boolean;
}

export interface MoteRecallPlanInput {
  readonly query: string;
  readonly activeScopes?: readonly MoteMemoryActiveScope[];
  readonly exactEpisodeId?: string | null;
  readonly temporalRange?: MoteRecallTemporalRange | null;
  readonly correctionHint?: string | null;
  readonly recentExposureRefs?: readonly MoteRecallExposureRef[];
  readonly memoryBudget?: Partial<MoteRecallLaneBudget>;
  readonly episodeBudget?: Partial<MoteRecallLaneBudget>;
  readonly globalMaxChars?: number;
  readonly explicitRecall?: boolean;
}

export const DEFAULT_MOTE_RECALL_PLAN: Omit<MoteRecallPlan, "query" | "activeScopes"> = {
  exactEpisodeId: null,
  temporalRange: null,
  correctionHint: null,
  recentExposureRefs: [],
  memoryBudget: { maxItems: 8, maxChars: 10_000 },
  episodeBudget: { maxItems: 6, maxChars: 8_000 },
  globalMaxChars: 14_000,
  explicitRecall: false,
};

function boundedInt(value: number, field: string, max: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) throw new Error("mote_recall_" + field + "_invalid");
  return value;
}

function instant(value: string, field: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_recall_" + field + "_invalid");
  return new Date(ms).toISOString();
}

function scope(value: MoteContextScope): MoteContextScope {
  if (value.kind === "global") return { kind: "global" };
  if ((value.kind === "project" || value.kind === "domain") && typeof value.id === "string" && value.id.trim().length > 0) return { kind: value.kind, id: value.id.trim() };
  throw new Error("mote_recall_scope_invalid");
}

export function buildMoteRecallPlan(input: MoteRecallPlanInput): MoteRecallPlan {
  const query = input.query.trim();
  if (query.length === 0 || query.length > 4_000) throw new Error("mote_recall_query_invalid");
  const memoryBudget = {
    maxItems: boundedInt(input.memoryBudget?.maxItems ?? DEFAULT_MOTE_RECALL_PLAN.memoryBudget.maxItems, "memory_items", 64),
    maxChars: boundedInt(input.memoryBudget?.maxChars ?? DEFAULT_MOTE_RECALL_PLAN.memoryBudget.maxChars, "memory_chars", 100_000),
  };
  const episodeBudget = {
    maxItems: boundedInt(input.episodeBudget?.maxItems ?? DEFAULT_MOTE_RECALL_PLAN.episodeBudget.maxItems, "episode_items", 64),
    maxChars: boundedInt(input.episodeBudget?.maxChars ?? DEFAULT_MOTE_RECALL_PLAN.episodeBudget.maxChars, "episode_chars", 100_000),
  };
  const globalMaxChars = boundedInt(input.globalMaxChars ?? DEFAULT_MOTE_RECALL_PLAN.globalMaxChars, "global_chars", 200_000);
  const temporalRange = input.temporalRange === null || input.temporalRange === undefined
    ? null
    : (() => {
        const start = instant(input.temporalRange.start, "temporal_start");
        const end = instant(input.temporalRange.end, "temporal_end");
        if (Date.parse(end) <= Date.parse(start)) throw new Error("mote_recall_temporal_range_invalid");
        return { start, end };
      })();
  const recentExposureRefs = (input.recentExposureRefs ?? []).map((ref) => ({
    kind: ref.kind,
    id: ref.id.trim(),
    ...(ref.versionHash === undefined ? {} : { versionHash: ref.versionHash.trim() }),
  }));
  if (recentExposureRefs.some((ref) => (ref.kind !== "memory" && ref.kind !== "episode") || ref.id.length === 0 || ref.id.length > 512)) throw new Error("mote_recall_exposure_refs_invalid");
  return {
    query,
    activeScopes: (input.activeScopes ?? []).map((item) => ({ kind: item.kind, id: item.id })),
    exactEpisodeId: input.exactEpisodeId === undefined || input.exactEpisodeId === null ? null : input.exactEpisodeId.trim(),
    temporalRange,
    correctionHint: input.correctionHint === undefined || input.correctionHint === null ? null : input.correctionHint.trim().slice(0, 1_000),
    recentExposureRefs,
    memoryBudget,
    episodeBudget,
    globalMaxChars,
    explicitRecall: input.explicitRecall === true,
  };
}

export function exposureRefsFromContinuity(context: MoteContinuityContext | null): readonly MoteRecallExposureRef[] {
  if (context === null) return [];
  const refs: MoteRecallExposureRef[] = [];
  for (const activity of context.activities) {
    for (const ref of activity.contextRefs) {
      if (ref.kind === "memory" || ref.kind === "episode") refs.push({ kind: ref.kind, id: ref.id, ...(ref.versionHash === undefined ? {} : { versionHash: ref.versionHash }) });
    }
  }
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const key = ref.kind + ":" + ref.id + ":" + (ref.versionHash ?? "");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function exposed(plan: MoteRecallPlan, kind: "memory" | "episode", id: string): boolean {
  return plan.recentExposureRefs.some((ref) => ref.kind === kind && ref.id === id);
}

function memoryCost(memory: MoteContextSnapshot["memory"]["memories"][number]): number {
  return memory.title.length + memory.body.length;
}

function episodeCost(episode: MoteEpisodeContext["episodes"][number]): number {
  return episode.title.length + episode.summary.length + episode.claims.reduce((sum, claim) => sum + claim.text.length, 0);
}

function inRange(episode: MoteEpisodeContext["episodes"][number], range: MoteRecallTemporalRange | null): boolean {
  if (range === null) return true;
  return Date.parse(episode.endedAt) >= Date.parse(range.start) && Date.parse(episode.startedAt) < Date.parse(range.end);
}

export function applyMoteRecallPlan(input: {
  readonly memory: MoteContextSnapshot["memory"];
  readonly episodes: MoteEpisodeContext | null;
  readonly plan: MoteRecallPlan;
}): { readonly memory: MoteContextSnapshot["memory"]; readonly episodes: MoteEpisodeContext | null } {
  let remainingGlobal = input.plan.globalMaxChars;
  let memoryChars = 0;
  const memories = input.memory.memories.filter((entry) => input.plan.explicitRecall || !exposed(input.plan, "memory", entry.id))
    .slice(0, input.plan.memoryBudget.maxItems)
    .filter((entry) => {
      const cost = memoryCost(entry);
      if (cost > input.plan.memoryBudget.maxChars || cost > remainingGlobal) return false;
      memoryChars += cost;
      remainingGlobal -= cost;
      return true;
    });
  const episodes = input.episodes === null ? null : {
    ...input.episodes,
    episodes: input.episodes.episodes
      .filter((entry) => input.plan.exactEpisodeId === null || entry.id === input.plan.exactEpisodeId)
      .filter((entry) => inRange(entry, input.plan.temporalRange))
      .filter((entry) => input.plan.explicitRecall || !exposed(input.plan, "episode", entry.id))
      .slice(0, input.plan.episodeBudget.maxItems)
      .filter((entry) => {
        const cost = episodeCost(entry);
        if (cost > input.plan.episodeBudget.maxChars || cost > remainingGlobal) return false;
        remainingGlobal -= cost;
        return true;
      }),
  };
  return {
    memory: { ...input.memory, memories, audit: { selected: input.memory.audit?.selected.filter((entry) => memories.some((memory) => memory.id === entry.id)) ?? [] } },
    episodes,
  };
}
