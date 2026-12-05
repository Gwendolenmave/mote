import type { MoteInterestEntry } from "../domain/interest.js";

export type InterestDiscoveryDecision = "READ" | "DEFER" | "NO_ACTION";

export interface InterestDiscoveryBudget {
  readonly minIntervalMs: number;
  readonly maxStartsPerRolling24h: number;
}

export const DEFAULT_INTEREST_DISCOVERY_BUDGET: InterestDiscoveryBudget =
  Object.freeze({
    minIntervalMs: 6 * 60 * 60 * 1000,
    maxStartsPerRolling24h: 2,
  });

export type InterestDiscoveryEligibility =
  | {
      readonly eligible: true;
      readonly activeInterestIds: readonly string[];
    }
  | {
      readonly eligible: false;
      readonly reason:
        | "no_active_interests"
        | "minimum_interval"
        | "rolling_budget_exhausted";
    };

export interface InterestDiscoveryHistory {
  /**
   * Durable opportunity-start timestamps. Any started opportunity counts,
   * regardless of whether it later READs, DEFERs, NO_ACTIONs or fails.
   */
  readonly starts?: readonly string[];
}

export interface InterestDiscoveryProposal {
  readonly decision: InterestDiscoveryDecision;
  readonly interestId: string | null;
  readonly discoveryBrief: string | null;
  readonly rationale: string;
}

function canonicalInstant(value: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error("mote_interest_discovery_time_invalid");
  }
  return ms;
}

/**
 * Delos Agora parity: opportunity budget is restart-safe because it derives
 * only from durable opportunity starts. It uses a rolling 24-hour cap, not a
 * calendar-day success counter, so process restarts and failed attempts cannot
 * reset or evade the budget.
 */
export function evaluateInterestDiscoveryEligibility(input: {
  readonly interests: readonly MoteInterestEntry[];
  readonly nowIso: string;
  readonly history?: InterestDiscoveryHistory;
  readonly budget?: InterestDiscoveryBudget;
}): InterestDiscoveryEligibility {
  const nowMs = canonicalInstant(input.nowIso);
  const budget = input.budget ?? DEFAULT_INTEREST_DISCOVERY_BUDGET;
  if (
    !Number.isSafeInteger(budget.minIntervalMs) ||
    budget.minIntervalMs < 0 ||
    !Number.isSafeInteger(budget.maxStartsPerRolling24h) ||
    budget.maxStartsPerRolling24h < 0
  ) {
    throw new Error("mote_interest_discovery_budget_invalid");
  }

  const activeInterestIds = input.interests
    .filter((interest) => interest.status === "active")
    .map((interest) => interest.id);

  if (activeInterestIds.length === 0) {
    return { eligible: false, reason: "no_active_interests" };
  }

  const starts = (input.history?.starts ?? [])
    .map(canonicalInstant)
    .filter((ms) => ms <= nowMs)
    .sort((left, right) => left - right);

  const rollingCutoff = nowMs - 24 * 60 * 60 * 1000;
  if (
    starts.filter((startedAt) => startedAt >= rollingCutoff).length >=
    budget.maxStartsPerRolling24h
  ) {
    return { eligible: false, reason: "rolling_budget_exhausted" };
  }

  const latest = starts.at(-1);
  if (
    latest !== undefined &&
    nowMs - latest < budget.minIntervalMs
  ) {
    return { eligible: false, reason: "minimum_interval" };
  }

  return { eligible: true, activeInterestIds };
}

export function nextInterestDiscoveryWakeAt(input: {
  readonly interests: readonly MoteInterestEntry[];
  readonly nowIso: string;
  readonly history?: InterestDiscoveryHistory;
  readonly budget?: InterestDiscoveryBudget;
}): string | null {
  const nowMs = canonicalInstant(input.nowIso);
  const budget = input.budget ?? DEFAULT_INTEREST_DISCOVERY_BUDGET;
  if (
    !Number.isSafeInteger(budget.minIntervalMs) ||
    budget.minIntervalMs < 0 ||
    !Number.isSafeInteger(budget.maxStartsPerRolling24h) ||
    budget.maxStartsPerRolling24h < 0
  ) {
    throw new Error("mote_interest_discovery_budget_invalid");
  }
  if (!input.interests.some((interest) => interest.status === "active")) {
    return null;
  }

  const starts = (input.history?.starts ?? [])
    .map(canonicalInstant)
    .filter((ms) => ms <= nowMs)
    .sort((left, right) => left - right);

  let dueMs = nowMs;
  const latest = starts.at(-1);
  if (latest !== undefined) {
    dueMs = Math.max(dueMs, latest + budget.minIntervalMs);
  }

  if (budget.maxStartsPerRolling24h === 0) {
    return null;
  }
  const cutoff = nowMs - 24 * 60 * 60 * 1000;
  const recent = starts.filter((startedAt) => startedAt >= cutoff);
  if (recent.length >= budget.maxStartsPerRolling24h) {
    const releasing = recent[
      recent.length - budget.maxStartsPerRolling24h
    ];
    if (releasing !== undefined) {
      // Eligibility counts starts exactly on the rolling cutoff, so the
      // scheduler must move one millisecond beyond that boundary.
      dueMs = Math.max(
        dueMs,
        releasing + 24 * 60 * 60 * 1000 + 1,
      );
    }
  }

  return new Date(dueMs).toISOString();
}

export function validateInterestDiscoveryProposal(input: {
  readonly proposal: InterestDiscoveryProposal;
  readonly interests: readonly MoteInterestEntry[];
}): InterestDiscoveryProposal {
  const rationale = input.proposal.rationale.trim();
  if (rationale.length === 0 || Array.from(rationale).length > 500) {
    throw new Error("mote_interest_discovery_rationale_invalid");
  }

  if (input.proposal.decision !== "READ") {
    if (
      input.proposal.interestId !== null ||
      input.proposal.discoveryBrief !== null
    ) {
      throw new Error("mote_interest_discovery_nonread_payload_invalid");
    }
    return {
      decision: input.proposal.decision,
      interestId: null,
      discoveryBrief: null,
      rationale,
    };
  }

  if (input.proposal.interestId === null) {
    throw new Error("mote_interest_discovery_interest_required");
  }
  const selected = input.interests.find(
    (interest) =>
      interest.id === input.proposal.interestId &&
      interest.status === "active",
  );
  if (selected === undefined) {
    throw new Error("mote_interest_discovery_interest_not_active");
  }

  const brief = input.proposal.discoveryBrief?.trim() ?? "";
  if (brief.length === 0 || Array.from(brief).length > 1000) {
    throw new Error("mote_interest_discovery_brief_invalid");
  }

  return {
    decision: "READ",
    interestId: selected.id,
    discoveryBrief: brief,
    rationale,
  };
}
