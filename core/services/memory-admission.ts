import { createHash } from "node:crypto";

import type { MoteHybridCandidate } from "../domain/memory-hybrid.js";
import type { MoteMemoryViewItem } from "./memory-view.js";

export const MOTE_MEMORY_ADMISSION_PROFILE_SCHEMA =
  "mote-memory-admission-v1" as const;

export interface MoteMemoryAdmissionProfile {
  readonly schema: typeof MOTE_MEMORY_ADMISSION_PROFILE_SCHEMA;
  readonly embeddingContractFingerprint: string;
  readonly vectorOnlyMinSimilarity: number;
  readonly dualHitMinSimilarity: number;
  readonly vectorMinConfidenceSimilarity: number;
  readonly lexicalMinCoverage: number;
  readonly lexicalMinDistinctMatches: number;
}

export type MoteMemoryAdmissionReason =
  | "admitted_vector"
  | "admitted_lexical"
  | "admitted_dual"
  | "below_vector_floor"
  | "weak_lexical_evidence"
  | "weak_single_lane"
  | "common_only_query"
  | "profile_contract_mismatch"
  | "invalid_similarity";

export interface MoteMemoryAdmissionVerdict {
  readonly admitted: boolean;
  readonly reason: MoteMemoryAdmissionReason;
}

const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const COMMON_TOKENS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "do", "for", "from",
  "has", "have", "he", "her", "his", "i", "in", "is", "it", "its",
  "me", "my", "no", "not", "of", "on", "or", "she", "so", "that",
  "the", "their", "they", "this", "to", "was", "we", "what", "when",
  "where", "which", "who", "why", "will", "with", "you", "your",
  "的", "了", "在", "和", "是", "就", "都", "而", "及", "与", "或",
  "把", "被", "给", "对", "有", "也", "还", "到", "从", "向", "为",
  "之", "其", "他", "她", "它", "这", "那", "此", "彼", "我", "你",
  "吗", "呢", "啊", "吧", "呀", "哦", "嗯", "哈", "么",
]);

function tokens(value: string): Set<string> {
  const normalized = value.normalize("NFKC").toLowerCase();
  return new Set(
    Array.from(segmenter.segment(normalized))
      .filter((part) => part.isWordLike)
      .map((part) => part.segment),
  );
}

function exactPhrase(haystack: string, needle: string): boolean {
  const normalizedHaystack = haystack.normalize("NFKC").toLowerCase();
  const normalizedNeedle = needle.normalize("NFKC").toLowerCase().trim();
  return normalizedNeedle.length > 0 &&
    normalizedHaystack.includes(normalizedNeedle);
}

export function validateMoteMemoryAdmissionProfile(
  profile: MoteMemoryAdmissionProfile,
): MoteMemoryAdmissionProfile {
  if (profile.schema !== MOTE_MEMORY_ADMISSION_PROFILE_SCHEMA) {
    throw new TypeError("memory admission profile schema invalid");
  }
  if (!/^[a-f0-9]{64}$/u.test(profile.embeddingContractFingerprint)) {
    throw new TypeError("memory admission contract fingerprint invalid");
  }
  for (const name of [
    "vectorOnlyMinSimilarity",
    "dualHitMinSimilarity",
    "vectorMinConfidenceSimilarity",
    "lexicalMinCoverage",
  ] as const) {
    const value = profile[name];
    const minimum = name === "lexicalMinCoverage" ? 0 : -1;
    if (!Number.isFinite(value) || value < minimum || value > 1) {
      throw new TypeError("memory admission threshold invalid:" + name);
    }
  }
  if (
    profile.vectorMinConfidenceSimilarity <
    profile.vectorOnlyMinSimilarity
  ) {
    throw new TypeError("memory admission vector confidence invalid");
  }
  if (
    !Number.isSafeInteger(profile.lexicalMinDistinctMatches) ||
    profile.lexicalMinDistinctMatches < 1 ||
    profile.lexicalMinDistinctMatches > 32
  ) {
    throw new TypeError("memory admission lexical distinct invalid");
  }
  return Object.freeze({ ...profile });
}

export function moteMemoryAdmissionProfileFingerprint(
  profile: MoteMemoryAdmissionProfile,
): string {
  const valid = validateMoteMemoryAdmissionProfile(profile);
  return createHash("sha256")
    .update(JSON.stringify(valid), "utf8")
    .digest("hex");
}

function lexicalEvidence(
  query: string,
  item: MoteMemoryViewItem,
): {
  readonly commonOnly: boolean;
  readonly distinctMatches: number;
  readonly coverage: number;
  readonly hasMeaningfulHit: boolean;
  readonly exact: boolean;
} {
  const queryTokens = tokens(query);
  const queryMeaningful = [...queryTokens].filter(
    (token) => !COMMON_TOKENS.has(token),
  );
  if (queryTokens.size === 0 || queryMeaningful.length === 0) {
    return {
      commonOnly: true,
      distinctMatches: 0,
      coverage: 0,
      hasMeaningfulHit: false,
      exact: false,
    };
  }

  const body = [
    item.title ?? "",
    item.content,
    ...item.tags,
    ...(item.entityIdentity?.aliases ?? []),
  ].join(" ");
  const bodyTokens = tokens(body);
  const matches = [...queryTokens].filter((token) => bodyTokens.has(token));
  return {
    commonOnly: false,
    distinctMatches: matches.length,
    coverage: matches.length / queryTokens.size,
    hasMeaningfulHit: matches.some((token) => !COMMON_TOKENS.has(token)),
    exact: exactPhrase(body, query),
  };
}

function lexicalPasses(
  evidence: ReturnType<typeof lexicalEvidence>,
  profile: MoteMemoryAdmissionProfile,
): boolean {
  if (evidence.commonOnly) return false;
  if (evidence.exact && evidence.hasMeaningfulHit) return true;
  return evidence.hasMeaningfulHit &&
    evidence.distinctMatches >= profile.lexicalMinDistinctMatches &&
    evidence.coverage >= profile.lexicalMinCoverage;
}

export function admitMoteMemoryCandidate(input: {
  readonly query: string;
  readonly item: MoteMemoryViewItem;
  readonly candidate: MoteHybridCandidate;
  readonly profile: MoteMemoryAdmissionProfile;
  readonly activeEmbeddingContractFingerprint: string;
}): MoteMemoryAdmissionVerdict {
  const profile = validateMoteMemoryAdmissionProfile(input.profile);
  if (
    profile.embeddingContractFingerprint !==
    input.activeEmbeddingContractFingerprint
  ) {
    return { admitted: false, reason: "profile_contract_mismatch" };
  }

  const evidence = lexicalEvidence(input.query, input.item);
  if (evidence.commonOnly) {
    return { admitted: false, reason: "common_only_query" };
  }
  const lexical = lexicalPasses(evidence, profile);

  if (input.candidate.source === "lexical") {
    return lexical
      ? { admitted: true, reason: "admitted_lexical" }
      : { admitted: false, reason: "weak_lexical_evidence" };
  }

  const similarity = input.candidate.vectorSimilarity;
  if (similarity === null || !Number.isFinite(similarity)) {
    return { admitted: false, reason: "invalid_similarity" };
  }

  if (input.candidate.source === "both") {
    if (similarity >= profile.dualHitMinSimilarity) {
      return { admitted: true, reason: "admitted_dual" };
    }
    return lexical
      ? { admitted: true, reason: "admitted_lexical" }
      : { admitted: false, reason: "weak_single_lane" };
  }

  if (similarity < profile.vectorOnlyMinSimilarity) {
    return { admitted: false, reason: "below_vector_floor" };
  }
  if (similarity >= profile.vectorMinConfidenceSimilarity) {
    return { admitted: true, reason: "admitted_vector" };
  }
  return lexical
    ? { admitted: true, reason: "admitted_vector" }
    : { admitted: false, reason: "weak_single_lane" };
}
