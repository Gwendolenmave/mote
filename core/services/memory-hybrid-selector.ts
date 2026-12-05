import {
  moteEmbeddingContractFingerprint,
  validateMoteEmbeddingContract,
  validateMoteEmbeddingVector,
} from "../domain/embedding.js";
import { fuseMoteMemoryCandidates } from "../domain/memory-hybrid.js";
import type { MoteEmbeddingProvider } from "../ports/embedding-provider.js";
import type { MoteMemoryVectorProjectionReader } from "../ports/memory-vector-projection.js";
import {
  admitMoteMemoryCandidate,
  validateMoteMemoryAdmissionProfile,
  type MoteMemoryAdmissionProfile,
} from "./memory-admission.js";
import {
  createLexicalMoteMemorySelector,
  type MoteMemoryCandidateSelector,
  type MoteMemorySelection,
} from "./memory-context-reader.js";

function degradedLexical(
  selections: readonly MoteMemorySelection[],
  reason: string,
): readonly MoteMemorySelection[] {
  return selections.map((selection) => ({
    ...selection,
    why: selection.why + ";semantic_degraded:" + reason,
  }));
}

export function createHybridMoteMemorySelector(input: {
  readonly provider: MoteEmbeddingProvider;
  readonly projection: MoteMemoryVectorProjectionReader;
  readonly profile: MoteMemoryAdmissionProfile;
  readonly lexical?: MoteMemoryCandidateSelector;
}): MoteMemoryCandidateSelector {
  const lexical = input.lexical ?? createLexicalMoteMemorySelector();
  const profile = validateMoteMemoryAdmissionProfile(input.profile);

  return {
    async select({
      query,
      candidates,
      limit,
      sourceDigest,
    }): Promise<readonly MoteMemorySelection[]> {
      const lexicalLimit = Math.min(
        64,
        Math.max(limit * 4, 12),
      );
      const lexicalSelections = await lexical.select({
        query,
        candidates,
        limit: lexicalLimit,
        sourceDigest,
      });
      if (limit <= 0 || candidates.length === 0) return [];
      if (sourceDigest === undefined) {
        return degradedLexical(
          lexicalSelections.slice(0, limit),
          "source_digest_unavailable",
        );
      }

      let contract;
      let fingerprint: string;
      try {
        contract = validateMoteEmbeddingContract(input.provider.contract());
        fingerprint = moteEmbeddingContractFingerprint(contract);
      } catch {
        return degradedLexical(
          lexicalSelections.slice(0, limit),
          "contract_invalid",
        );
      }
      if (profile.embeddingContractFingerprint !== fingerprint) {
        return degradedLexical(
          lexicalSelections.slice(0, limit),
          "profile_contract_mismatch",
        );
      }

      let status;
      try {
        status = await input.projection.status({
          expectedContract: contract,
          sourceDigest,
        });
      } catch {
        return degradedLexical(
          lexicalSelections.slice(0, limit),
          "projection_unavailable",
        );
      }
      if (status.state !== "ready") {
        return degradedLexical(
          lexicalSelections.slice(0, limit),
          status.state === "stale" ? status.reason : status.reason,
        );
      }

      let vectorHits;
      try {
        const queryVector = validateMoteEmbeddingVector(
          await input.provider.embedQuery(query),
          contract,
        );
        vectorHits = await input.projection.search({
          queryVector,
          expectedContract: contract,
          sourceDigest,
          limit: Math.min(512, Math.max(candidates.length, limit * 8)),
        });
      } catch {
        return degradedLexical(
          lexicalSelections.slice(0, limit),
          "query_failed",
        );
      }

      const allowed = new Set(candidates.map((candidate) => candidate.memoryId));
      const safeVectorHits = vectorHits.filter((hit) =>
        allowed.has(hit.memoryId)
      );
      const fused = fuseMoteMemoryCandidates({
        lexicalMemoryIds: lexicalSelections.map((entry) => entry.memoryId),
        vectorHits: safeVectorHits,
      });
      const byId = new Map(
        candidates.map((candidate) => [candidate.memoryId, candidate]),
      );

      const selected: MoteMemorySelection[] = [];
      for (const candidate of fused) {
        const item = byId.get(candidate.memoryId);
        if (item === undefined) continue;
        const verdict = admitMoteMemoryCandidate({
          query,
          item,
          candidate,
          profile,
          activeEmbeddingContractFingerprint: fingerprint,
        });
        if (!verdict.admitted) continue;
        selected.push({
          memoryId: candidate.memoryId,
          score: candidate.fusedScore,
          why:
            "hybrid:" +
            candidate.source +
            ":" +
            verdict.reason +
            (
              candidate.vectorSimilarity === null
                ? ""
                : ":sim=" + candidate.vectorSimilarity.toFixed(4)
            ),
        });
        if (selected.length >= limit) break;
      }
      return selected;
    },
  };
}
