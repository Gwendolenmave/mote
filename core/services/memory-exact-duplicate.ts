import type {
  MoteMemoryScope,
  MoteMemoryVisibility,
} from "../domain/memory-ledger.js";

export function canonicalMoteMemoryBody(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
}

/**
 * Delos treats every durable non-alternate scope as one reality realm.
 * Mote has no alternate-world scope, so global/project/domain memories all
 * share one durable realm. Session state is intentionally excluded from
 * durable duplicate authority.
 */
export type MoteDuplicateRealm = { readonly kind: "durable" };

export function moteDuplicateRealmFor(
  scope: MoteMemoryScope,
): MoteDuplicateRealm | null {
  return scope.kind === "session" ? null : { kind: "durable" };
}

export function moteDuplicateVisibilityKey(
  visibility: MoteMemoryVisibility,
): string {
  return visibility.kind === "shared"
    ? "shared"
    : `agent_private:${visibility.agentId}`;
}

export type MoteExactDuplicateReviewReason =
  | "candidate_exact_duplicate"
  | "sealed_exact_duplicate"
  | "retrieval_disabled_exact_duplicate"
  | "safety_state_unknown";

export interface MoteExactDuplicateMatchView {
  readonly memoryId: string;
  readonly approvalState: string;
  readonly sealState: string;
  readonly retrieval: string;
  readonly expiresAt: string | null;
}

export type MoteExactDuplicateClassification =
  | { readonly status: "no_match" }
  | { readonly status: "duplicate"; readonly memoryId: string }
  | {
      readonly status: "owner_review";
      readonly memoryIds: readonly string[];
      readonly reason: MoteExactDuplicateReviewReason;
    };

/**
 * Port of the mature Delos exact-match safety rule.
 *
 * Expired ordinary authority does not block a fresh memory. Explicit owner
 * safety gates (seal/retrieval-disable) remain vetoes even after expiry.
 */
export function classifyMoteExactDuplicateSet(
  matches: readonly MoteExactDuplicateMatchView[],
  nowIso: string,
): MoteExactDuplicateClassification {
  if (matches.length === 0) return { status: "no_match" };
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) {
    throw new Error("mote_duplicate_now_invalid");
  }

  const reasons = new Set<MoteExactDuplicateReviewReason>();
  const reviewTargets: string[] = [];
  const considered: MoteExactDuplicateMatchView[] = [];

  for (const match of matches) {
    const expiryMs =
      match.expiresAt === null ? null : Date.parse(match.expiresAt);
    const expired =
      expiryMs !== null && Number.isFinite(expiryMs) && expiryMs <= nowMs;

    if (match.sealState === "sealed") {
      reasons.add("sealed_exact_duplicate");
      reviewTargets.push(match.memoryId);
    }
    if (match.retrieval === "disabled") {
      reasons.add("retrieval_disabled_exact_duplicate");
      reviewTargets.push(match.memoryId);
    }
    if (expired) continue;

    if (
      match.sealState !== "unsealed" &&
      match.sealState !== "sealed"
    ) {
      reasons.add("safety_state_unknown");
      reviewTargets.push(match.memoryId);
    }
    if (
      match.retrieval !== "enabled" &&
      match.retrieval !== "disabled"
    ) {
      reasons.add("safety_state_unknown");
      reviewTargets.push(match.memoryId);
    }
    if (
      match.approvalState !== "owner_confirmed" &&
      match.approvalState !== "policy_activated"
    ) {
      reasons.add(
        match.approvalState === "candidate"
          ? "candidate_exact_duplicate"
          : "safety_state_unknown",
      );
      reviewTargets.push(match.memoryId);
    }
    considered.push(match);
  }

  if (reasons.size > 0) {
    const precedence: readonly MoteExactDuplicateReviewReason[] = [
      "sealed_exact_duplicate",
      "retrieval_disabled_exact_duplicate",
      "candidate_exact_duplicate",
      "safety_state_unknown",
    ];
    const reason = precedence.find((candidate) => reasons.has(candidate));
    if (reason === undefined) {
      throw new Error("mote_duplicate_review_reason_missing");
    }
    return {
      status: "owner_review",
      memoryIds: [...new Set(reviewTargets)].sort(),
      reason,
    };
  }

  if (considered.length === 0) return { status: "no_match" };
  return {
    status: "duplicate",
    memoryId: considered.map((match) => match.memoryId).sort()[0]!,
  };
}
