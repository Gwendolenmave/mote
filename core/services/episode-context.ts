import type {
  MoteEpisodeRecord,
  MoteEpisodeScope,
} from "../domain/episode.js";
import type { MoteMemoryActiveScope } from "../domain/memory-ledger.js";

export interface MoteEpisodeContextEntry {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly claims: readonly {
    readonly text: string;
    readonly evidenceRefs: readonly string[];
  }[];
  readonly startedAt: string;
  readonly endedAt: string;
  readonly scope: MoteEpisodeScope;
  readonly sourceHash: string;
  readonly revision: number;
  readonly authority: "owner" | "projection";
}

export interface MoteEpisodeContext {
  readonly asOf: string;
  readonly episodes: readonly MoteEpisodeContextEntry[];
}

export interface MoteEpisodeContextReader {
  read(input: {
    readonly query: string;
    readonly nowIso: string;
    readonly activeScopes: readonly MoteMemoryActiveScope[];
    readonly exactEpisodeId?: string | null;
    readonly temporalRange?: { readonly start: string; readonly end: string } | null;
    readonly limit?: number;
    readonly maxChars?: number;
  }): MoteEpisodeContext | Promise<MoteEpisodeContext>;
}

const segmenter = new Intl.Segmenter("zh", { granularity: "word" });

function tokens(value: string): Set<string> {
  return new Set(
    Array.from(
      segmenter.segment(value.normalize("NFKC").toLowerCase()),
    )
      .filter((part) => part.isWordLike)
      .map((part) => part.segment),
  );
}

function scopeMatches(
  scope: MoteEpisodeScope,
  activeScopes: readonly MoteMemoryActiveScope[],
): boolean {
  if (scope.kind === "global") return true;
  return activeScopes.some(
    (active) =>
      active.kind === scope.kind &&
      active.id === scope.id,
  );
}

function sourceHash(record: MoteEpisodeRecord): string {
  return record.snapshot.source.sourceHash;
}

function entry(record: MoteEpisodeRecord): MoteEpisodeContextEntry {
  return {
    id: record.episodeId,
    title: record.snapshot.title,
    summary: record.snapshot.summary,
    claims: record.snapshot.claims.map((claim) => ({
      text: claim.text,
      evidenceRefs: [...claim.evidenceRefs],
    })),
    startedAt: record.snapshot.startedAt,
    endedAt: record.snapshot.endedAt,
    scope: structuredClone(record.snapshot.scope),
    sourceHash: sourceHash(record),
    revision: record.snapshot.revision,
    authority: record.authority,
  };
}

export function createMoteEpisodeContextReader(input: {
  readonly readRecords: () =>
    | readonly MoteEpisodeRecord[]
    | Promise<readonly MoteEpisodeRecord[]>;
}): MoteEpisodeContextReader {
  return {
    async read(request): Promise<MoteEpisodeContext> {
      const nowMs = Date.parse(request.nowIso);
      if (!Number.isFinite(nowMs)) {
        throw new Error("mote_episode_context_time_invalid");
      }
      const query = request.query.trim();
      if (query.length === 0 || query.length > 4000) {
        throw new Error("mote_episode_context_query_invalid");
      }
      const limit = request.limit ?? 6;
      const maxChars = request.maxChars ?? 10_000;
      if (
        !Number.isSafeInteger(limit) ||
        limit < 0 ||
        limit > 32 ||
        !Number.isSafeInteger(maxChars) ||
        maxChars < 0 ||
        maxChars > 100_000
      ) {
        throw new Error("mote_episode_context_budget_invalid");
      }

      const queryTokens = tokens(query);
      const records = (await input.readRecords())
        .filter(
          (record) =>
            record.lifecycle === "active" &&
            Date.parse(record.snapshot.startedAt) <= nowMs &&
            scopeMatches(record.snapshot.scope, request.activeScopes) &&
            (request.exactEpisodeId === undefined || request.exactEpisodeId === null || record.episodeId === request.exactEpisodeId) &&
            (request.temporalRange === undefined || request.temporalRange === null ||
              (Date.parse(record.snapshot.endedAt) >= Date.parse(request.temporalRange.start) &&
                Date.parse(record.snapshot.startedAt) < Date.parse(request.temporalRange.end))),
        )
        .map((record) => {
          const body = [
            record.snapshot.title,
            record.snapshot.summary,
            ...record.snapshot.claims.map((claim) => claim.text),
          ].join(" ");
          const bodyTokens = tokens(body);
          let overlap = 0;
          for (const token of queryTokens) {
            if (bodyTokens.has(token)) overlap += 1;
          }
          const score = record.episodeId === request.exactEpisodeId
            ? 1
            : queryTokens.size === 0 ? 0 : overlap / queryTokens.size;
          return { record, score };
        })
        .filter((candidate) => candidate.score > 0)
        .sort(
          (left, right) =>
            right.score - left.score ||
            right.record.snapshot.endedAt.localeCompare(
              left.record.snapshot.endedAt,
            ) ||
            left.record.episodeId.localeCompare(right.record.episodeId),
        );

      let remaining = maxChars;
      const episodes: MoteEpisodeContextEntry[] = [];
      for (const candidate of records) {
        const projected = entry(candidate.record);
        const cost =
          projected.title.length +
          projected.summary.length +
          projected.claims.reduce(
            (total, claim) => total + claim.text.length,
            0,
          );
        if (cost > remaining) continue;
        episodes.push(projected);
        remaining -= cost;
        if (episodes.length >= limit) break;
      }

      return {
        asOf: new Date(nowMs).toISOString(),
        episodes,
      };
    },
  };
}
