import assert from "node:assert/strict";
import test from "node:test";

import {
  foldMoteMemoryGovernance,
  validateMoteMemoryGovernanceStream,
  type MoteMemoryGovernanceEnvelope,
} from "../core/domain/memory-governance.js";

function e(
  eventId: string,
  actor: MoteMemoryGovernanceEnvelope["actor"],
  event: MoteMemoryGovernanceEnvelope["event"],
): MoteMemoryGovernanceEnvelope {
  return {
    eventId,
    occurredAt: "2026-12-02T12:00:00.000Z",
    actor,
    event,
  };
}

test("owner confirmation outranks later policy activation", () => {
  const stream: MoteMemoryGovernanceEnvelope[] = [
    e("event-1", { kind: "owner" }, {
      type: "owner_policy_set",
      policyId: "policy-1",
      authority: "owner_global_policy",
      effectiveFrom: "2026-12-02T00:00:00.000Z",
      manualPerMemoryApprovalRequired: false,
      ownerCanViewEditRevoke: true,
      authorityRef: "owner-order-1",
    }),
    e("event-2", { kind: "owner" }, {
      type: "attributes_set",
      memoryId: "memory-1",
      title: "Preferred answer style",
      tags: ["style"],
      importance: 2,
      contentClass: "standard",
      sourceBasis: "explicit",
    }),
    e("event-3", { kind: "owner" }, {
      type: "owner_confirmed",
      memoryId: "memory-1",
    }),
    e("event-4", { kind: "system" }, {
      type: "policy_activated",
      memoryId: "memory-1",
      policyId: "policy-1",
      activationBasis: "owner_policy",
      sourceBasis: "observed",
      generator: "agent-a",
    }),
  ];

  assert.deepEqual(validateMoteMemoryGovernanceStream(stream), { ok: true });
  const folded = foldMoteMemoryGovernance(stream);
  const overlay = folded.overlays.get("memory-1");
  assert(overlay);
  assert.equal(overlay.approvalState, "owner_confirmed");
  assert.equal(overlay.sourceBasis, "observed");
  assert.deepEqual(overlay.activation, {
    policyId: "policy-1",
    sourceBasis: "observed",
    generator: "agent-a",
  });
});

test("owner-only governance cannot be performed by an agent", () => {
  const stream: MoteMemoryGovernanceEnvelope[] = [
    e("event-1", { kind: "agent", id: "agent-a" }, {
      type: "owner_confirmed",
      memoryId: "memory-1",
    }),
    e("event-2", { kind: "agent", id: "agent-a" }, {
      type: "retrieval_set",
      memoryId: "memory-1",
      enabled: false,
    }),
    e("event-3", { kind: "agent", id: "agent-a" }, {
      type: "owner_policy_set",
      policyId: "policy-1",
      authority: "owner_global_policy",
      effectiveFrom: "2026-12-02T00:00:00.000Z",
      manualPerMemoryApprovalRequired: false,
      ownerCanViewEditRevoke: true,
      authorityRef: "owner-order-1",
    }),
  ];

  const result = validateMoteMemoryGovernanceStream(stream);
  assert.equal(result.ok, false);
  if (!result.ok) {
    const messages = result.issues.map((issue) => issue.message).join("\n");
    assert.match(messages, /requires the owner actor/u);
    assert.match(messages, /owner policy requires owner or system actor/u);
  }
});

test("policy activation requires an existing owner policy and the system actor", () => {
  const stream: MoteMemoryGovernanceEnvelope[] = [
    e("event-1", { kind: "agent", id: "agent-a" }, {
      type: "policy_activated",
      memoryId: "memory-1",
      policyId: "missing-policy",
      activationBasis: "owner_policy",
      sourceBasis: "explicit",
      generator: "agent-a",
    }),
  ];

  const result = validateMoteMemoryGovernanceStream(stream);
  assert.equal(result.ok, false);
  if (!result.ok) {
    const messages = result.issues.map((issue) => issue.message).join("\n");
    assert.match(messages, /policy activation requires system actor/u);
    assert.match(messages, /policy must already exist/u);
  }
});

test("expiry retrieval seal and provenance remain independent fold axes", () => {
  const stream: MoteMemoryGovernanceEnvelope[] = [
    e("event-1", { kind: "system" }, {
      type: "provenance_set",
      memoryId: "memory-1",
      roles: {
        sourceBasis: "explicit",
        discoveredBy: "agent-a",
        requestedBy: "owner",
        proposalOrigin: "owner_request",
      },
    }),
    e("event-2", { kind: "system" }, {
      type: "expiry_set",
      memoryId: "memory-1",
      expiresAt: "2026-12-31T00:00:00.000Z",
    }),
    e("event-3", { kind: "owner" }, {
      type: "retrieval_set",
      memoryId: "memory-1",
      enabled: false,
    }),
    e("event-4", { kind: "owner" }, {
      type: "sealed",
      memoryId: "memory-1",
    }),
  ];

  const overlay = foldMoteMemoryGovernance(stream).overlays.get("memory-1");
  assert(overlay);
  assert.equal(overlay.expiresAt, "2026-12-31T00:00:00.000Z");
  assert.equal(overlay.retrievalOverride, false);
  assert.equal(overlay.sealState, "sealed");
  assert.deepEqual(overlay.provenance, {
    sourceBasis: "explicit",
    discoveredBy: "agent-a",
    requestedBy: "owner",
    proposalOrigin: "owner_request",
  });
});

test("priors version by approval order while curation receipts never mutate projections", () => {
  const stream: MoteMemoryGovernanceEnvelope[] = [
    e("event-1", { kind: "agent", id: "agent-a" }, {
      type: "prior_proposed",
      key: "identity",
      body: "First stable identity summary.",
      tokenEst: 12,
      changelog: "initial",
    }),
    e("event-2", { kind: "owner" }, {
      type: "prior_approved",
      key: "identity",
    }),
    e("event-3", { kind: "agent", id: "agent-a" }, {
      type: "prior_proposed",
      key: "identity",
      body: "Updated stable identity summary.",
      tokenEst: 13,
      changelog: "revised",
    }),
    e("event-4", { kind: "owner" }, {
      type: "prior_approved",
      key: "identity",
    }),
    e("event-5", { kind: "system" }, {
      type: "curation_decision_recorded",
      memoryId: "memory-1",
      decisionId: "decision-1",
      decisionSetId: "set-1",
      action: "KEEP",
      targetDigest: "a".repeat(64),
      preconditionDigest: "b".repeat(64),
    }),
  ];

  const folded = foldMoteMemoryGovernance(stream);
  assert.deepEqual(folded.priors.get("identity"), {
    key: "identity",
    version: 2,
    body: "Updated stable identity summary.",
    tokenEst: 13,
    changelog: "revised",
    expiresAt: null,
  });
  assert.equal(folded.overlays.has("memory-1"), false);
});
