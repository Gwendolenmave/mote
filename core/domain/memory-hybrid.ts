export type MoteHybridCandidateSource = "lexical" | "vector" | "both";

export interface MoteHybridCandidate {
  readonly memoryId: string;
  readonly lexicalRank: number | null;
  readonly vectorRank: number | null;
  readonly vectorSimilarity: number | null;
  readonly source: MoteHybridCandidateSource;
  readonly fusedScore: number;
}

export const MOTE_MEMORY_RRF_K = 60;

export function fuseMoteMemoryCandidates(input: {
  readonly lexicalMemoryIds: readonly string[];
  readonly vectorHits: readonly {
    readonly memoryId: string;
    readonly similarity: number;
  }[];
  readonly k?: number;
}): readonly MoteHybridCandidate[] {
  const k = input.k ?? MOTE_MEMORY_RRF_K;
  if (!Number.isSafeInteger(k) || k < 1) {
    throw new TypeError("Mote RRF k must be a positive integer");
  }

  const vectorSimilarities = new Map<string, number>();
  const vectorMemoryIds: string[] = [];
  for (const hit of input.vectorHits) {
    if (
      typeof hit.memoryId !== "string" ||
      hit.memoryId.trim().length === 0 ||
      !Number.isFinite(hit.similarity)
    ) {
      throw new TypeError("Mote vector hit invalid");
    }
    if (vectorSimilarities.has(hit.memoryId)) continue;
    vectorSimilarities.set(hit.memoryId, hit.similarity);
    vectorMemoryIds.push(hit.memoryId);
  }

  const ranked = new Map<string, {
    lexicalRank: number | null;
    vectorRank: number | null;
    vectorSimilarity: number | null;
  }>();

  const add = (
    ids: readonly string[],
    lane: "lexical" | "vector",
  ): void => {
    const seen = new Set<string>();
    for (const [index, raw] of ids.entries()) {
      const memoryId = raw.trim();
      if (memoryId.length === 0) {
        throw new TypeError("Mote hybrid candidate id invalid");
      }
      if (seen.has(memoryId)) continue;
      seen.add(memoryId);
      const current = ranked.get(memoryId) ?? {
        lexicalRank: null,
        vectorRank: null,
        vectorSimilarity: null,
      };
      ranked.set(memoryId, {
        lexicalRank:
          lane === "lexical" ? index + 1 : current.lexicalRank,
        vectorRank:
          lane === "vector" ? index + 1 : current.vectorRank,
        vectorSimilarity:
          lane === "vector"
            ? vectorSimilarities.get(memoryId) ?? null
            : current.vectorSimilarity,
      });
    }
  };

  add(input.lexicalMemoryIds, "lexical");
  add(vectorMemoryIds, "vector");

  return [...ranked.entries()]
    .map(([memoryId, ranks]) => {
      const source: MoteHybridCandidateSource =
        ranks.lexicalRank !== null && ranks.vectorRank !== null
          ? "both"
          : ranks.lexicalRank !== null
            ? "lexical"
            : "vector";
      return Object.freeze({
        memoryId,
        lexicalRank: ranks.lexicalRank,
        vectorRank: ranks.vectorRank,
        vectorSimilarity: ranks.vectorSimilarity,
        source,
        fusedScore:
          (ranks.lexicalRank === null
            ? 0
            : 1 / (k + ranks.lexicalRank)) +
          (ranks.vectorRank === null
            ? 0
            : 1 / (k + ranks.vectorRank)),
      });
    })
    .sort(
      (left, right) =>
        right.fusedScore - left.fusedScore ||
        left.memoryId.localeCompare(right.memoryId),
    );
}
