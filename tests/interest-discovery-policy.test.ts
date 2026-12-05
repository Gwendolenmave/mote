import assert from "node:assert/strict";
import test from "node:test";

import { createOwnerInterest, transitionMoteInterest } from "../core/domain/interest.js";
import {
  evaluateInterestDiscoveryEligibility,
  validateInterestDiscoveryProposal,
} from "../core/services/interest-discovery-policy.js";

const active = createOwnerInterest("AI agent infrastructure");
const paused = transitionMoteInterest(createOwnerInterest("Robotics"), "paused");

test("proactive discovery is a no-op when the user has no active interests", () => {
  assert.deepEqual(
    evaluateInterestDiscoveryEligibility({
      interests: [],
      nowIso: "2026-12-02T12:00:00.000Z",
    }),
    { eligible: false, reason: "no_active_interests" },
  );
});

test("minimum interval blocks repeated discovery before any model decision", () => {
  assert.deepEqual(
    evaluateInterestDiscoveryEligibility({
      interests: [active],
      nowIso: "2026-12-02T12:00:00.000Z",
      history: { starts: ["2026-12-02T08:30:00.000Z"] },
    }),
    { eligible: false, reason: "minimum_interval" },
  );
});

test("Delos parity: rolling 24h cap counts opportunity starts, not successful reads", () => {
  const outcome = evaluateInterestDiscoveryEligibility({
    interests: [active],
    nowIso: "2026-12-02T12:00:00.000Z",
    budget: { minIntervalMs: 0, maxStartsPerRolling24h: 2 },
    history: {
      starts: [
        "2026-12-01T13:00:00.000Z",
        "2026-12-02T03:30:00.000Z",
      ],
    },
  });
  assert.deepEqual(outcome, {
    eligible: false,
    reason: "rolling_budget_exhausted",
  });
});

test("Delos parity: starts outside the rolling 24h window do not consume the cap", () => {
  const outcome = evaluateInterestDiscoveryEligibility({
    interests: [active],
    nowIso: "2026-12-02T12:00:00.000Z",
    budget: { minIntervalMs: 0, maxStartsPerRolling24h: 2 },
    history: {
      starts: [
        "2026-12-01T11:59:59.000Z",
        "2026-12-02T03:30:00.000Z",
      ],
    },
  });
  assert.deepEqual(outcome, {
    eligible: true,
    activeInterestIds: [active.id],
  });
});

test("eligible result exposes only active interest ids", () => {
  assert.deepEqual(
    evaluateInterestDiscoveryEligibility({
      interests: [active, paused],
      nowIso: "2026-12-02T12:00:00.000Z",
      budget: { minIntervalMs: 0, maxStartsPerRolling24h: 2 },
    }),
    { eligible: true, activeInterestIds: [active.id] },
  );
});

test("READ proposal must bind a real active interest and a concrete brief", () => {
  const valid = validateInterestDiscoveryProposal({
    interests: [active, paused],
    proposal: {
      decision: "READ",
      interestId: active.id,
      discoveryBrief: "Look for new work on portable personal AI context.",
      rationale: "This topic has an unresolved question.",
    },
  });
  assert.equal(valid.interestId, active.id);

  assert.throws(
    () => validateInterestDiscoveryProposal({
      interests: [active, paused],
      proposal: {
        decision: "READ",
        interestId: paused.id,
        discoveryBrief: "Search anyway",
        rationale: "fixture",
      },
    }),
    /mote_interest_discovery_interest_not_active/u,
  );
});

test("DEFER and NO_ACTION cannot smuggle a discovery payload", () => {
  assert.deepEqual(
    validateInterestDiscoveryProposal({
      interests: [active],
      proposal: {
        decision: "NO_ACTION",
        interestId: null,
        discoveryBrief: null,
        rationale: "Nothing looks worth reading now.",
      },
    }),
    {
      decision: "NO_ACTION",
      interestId: null,
      discoveryBrief: null,
      rationale: "Nothing looks worth reading now.",
    },
  );

  assert.throws(
    () => validateInterestDiscoveryProposal({
      interests: [active],
      proposal: {
        decision: "DEFER",
        interestId: active.id,
        discoveryBrief: null,
        rationale: "later",
      },
    }),
    /mote_interest_discovery_nonread_payload_invalid/u,
  );
});
