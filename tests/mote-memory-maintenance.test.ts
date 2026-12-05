import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  buildMoteContextReceipt,
  buildMoteInteractionSnapshot,
  type MoteInteractionRecord,
} from "../core/domain/interaction-evidence.js";
import { foldMoteMemoryGovernance } from "../core/domain/memory-governance.js";
import { SqliteMoteEvidenceStore } from "../adapters/evidence/sqlite/mote-evidence-store.js";
import { SqliteMoteMemoryMaintenanceStore } from "../adapters/memory/sqlite/mote-memory-maintenance-store.js";
import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";
import { MoteMemoryMaintenance, type MoteMemoryDecisionProvider } from "../core/services/memory-maintenance.js";

const NOW = "2026-12-04T00:00:00.000Z";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function message(role: "user" | "assistant", id: string, content: string, at = NOW) {
  return {
    messageId: id,
    role,
    kind: "text" as const,
    content,
    occurredAt: at,
    contentSha256: sha256(content),
  };
}

function appendInteraction(evidence: SqliteMoteEvidenceStore, turnId: string, user: string, assistant: string): MoteInteractionRecord {
  const context = buildMoteContextReceipt({
    source: "trusted-memory-maintenance",
    conversationId: "maintenance-conversation",
    turnId,
    requestedAt: NOW,
    query: "maintenance fixture",
    scope: { kind: "project", id: "finch" },
    references: [],
  });
  const snapshot = buildMoteInteractionSnapshot({
    source: context.source,
    conversationId: context.conversationId,
    turnId,
    userMessage: message("user", turnId + "-user", user),
    assistantMessage: message("assistant", turnId + "-assistant", assistant),
    scope: context.scope,
    sourceRevision: "fixture-v1",
    contextReceipt: context,
  });
  assert.equal(evidence.appendContextReceipt(context).status, "appended");
  assert.equal(evidence.appendInteraction([{
    schemaVersion: 1,
    eventId: "interaction-event-" + turnId,
    occurredAt: NOW,
    event: { type: "interaction_created", snapshot },
  }]).status, "appended");
  const record = evidence.readInteraction(snapshot.identity.interactionId);
  assert.ok(record);
  return record;
}

function proposed(body: string, excerpt = body): Record<string, unknown> {
  return {
    decision: "propose",
    body,
    title: "Fixture preference",
    tags: ["fixture"],
    basis: "explicit",
    claims: [{ claimText: body, evidenceSide: "user", evidenceExcerpt: excerpt }],
  };
}

function rig(options: {
  root: string;
  evidence: SqliteMoteEvidenceStore;
  provider?: MoteMemoryDecisionProvider;
  policyId?: string;
  memoryFault?: (point: "after_commit") => void;
  now?: () => Date;
}) {
  const memory = new SqliteMoteMemoryStore(join(options.root, "memory.sqlite"), {
    fault: options.memoryFault,
  });
  const backlog = new SqliteMoteMemoryMaintenanceStore(join(options.root, "memory-maintenance.sqlite"));
  const maintenance = new MoteMemoryMaintenance({
    evidence: options.evidence,
    memory,
    store: backlog,
    agentId: "arti",
    ...(options.policyId === undefined ? {} : { policyId: options.policyId }),
    ...(options.provider === undefined ? {} : { provider: options.provider }),
    now: options.now,
  });
  return { memory, backlog, maintenance };
}

test("trusted Interaction fast path and restart reconciliation enqueue once without a provider", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-d0-ingress-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  try {
    const interaction = appendInteraction(evidence, "turn-fast", "I prefer teal labels.", "Noted.");
    const first = rig({ root, evidence });
    try {
      assert.equal(first.maintenance.reconcile().enqueued, 1);
      assert.equal(first.backlog.counters("mote-memory-d0-v1").deferred, 1);
    } finally {
      first.maintenance.close();
      first.memory.close();
    }
    const second = rig({ root, evidence });
    try {
      assert.equal(second.maintenance.reconcile().enqueued, 0);
      assert.equal(second.maintenance.status().deferred, 1);
      assert.equal(second.backlog.readByInteraction(interaction.interactionId).length, 1);
    } finally {
      second.maintenance.close();
      second.memory.close();
    }
  } finally {
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("automatic Memory without owner policy remains a candidate and never enters recall authority", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-d0-candidate-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const interaction = appendInteraction(evidence, "turn-candidate", "I prefer teal labels.", "I will use teal labels.");
  const calls: string[] = [];
  const provider = {
    ask: async () => {
      calls.push(interaction.interactionId);
      return proposed("I prefer teal labels.");
    },
  };
  const current = rig({ root, evidence, provider });
  try {
    current.maintenance.reconcile();
    const result = await current.maintenance.tick();
    assert.equal(result.outcome, "candidate");
    assert.equal(calls.length, 1);
    const governance = foldMoteMemoryGovernance(current.memory.read().governanceEvents);
    assert.equal([...governance.overlays.values()][0]?.approvalState, "candidate");
    assert.equal(current.maintenance.status().candidate, 1);
  } finally {
    current.maintenance.close();
    current.memory.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("durable owner policy activates explicit automatic Memory through the existing authority", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-d0-policy-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const memory = new SqliteMoteMemoryStore(join(root, "memory.sqlite"));
  const policyId = "mote-auto-memory-v1";
  try {
    assert.equal(memory.appendGovernance([{
      eventId: "owner-policy-mote-d0",
      occurredAt: NOW,
      actor: { kind: "owner" },
      event: {
        type: "owner_policy_set",
        policyId,
        authority: "owner_global_policy",
        effectiveFrom: "2026-12-03T00:00:00.000Z",
        manualPerMemoryApprovalRequired: false,
        ownerCanViewEditRevoke: true,
        authorityRef: "fixture-owner-policy",
      },
    }]).status, "appended");
    const interaction = appendInteraction(evidence, "turn-policy", "I prefer teal labels.", "I will use teal labels.");
    const backlog = new SqliteMoteMemoryMaintenanceStore(join(root, "memory-maintenance.sqlite"));
    const maintenance = new MoteMemoryMaintenance({
      evidence,
      memory,
      store: backlog,
      agentId: "arti",
      policyId,
      provider: { ask: async () => proposed("I prefer teal labels.") },
    });
    maintenance.reconcile();
    const result = await maintenance.tick();
    assert.equal(result.outcome, "policy_activated");
    const governance = foldMoteMemoryGovernance(memory.read().governanceEvents);
    const overlay = [...governance.overlays.values()][0];
    assert.equal(overlay?.approvalState, "policy_activated");
    assert.equal(overlay?.activation?.policyId, policyId);
    assert.equal(backlog.readByInteraction(interaction.interactionId)[0]?.state, "policy_activated");
    maintenance.close();
  } finally {
    memory.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("provider failure leaves the trusted Interaction eligible and retryable", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-d0-provider-failure-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const interaction = appendInteraction(evidence, "turn-provider-failure", "Remember teal labels.", "I understand.");
  const current = rig({
    root,
    evidence,
    provider: { ask: async () => { throw new Error("provider_unavailable"); } },
  });
  try {
    current.maintenance.reconcile();
    const result = await current.maintenance.tick();
    assert.equal(result.outcome, "failed_retryable");
    assert.equal(current.backlog.readByInteraction(interaction.interactionId)[0]?.state, "failed_retryable");
    assert.equal(current.backlog.readByInteraction(interaction.interactionId)[0]?.memoryId, null);
  } finally {
    current.maintenance.close();
    current.memory.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("source withdrawal after provider generation rejects publication", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-d0-stale-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const interaction = appendInteraction(evidence, "turn-stale", "I prefer teal labels.", "Noted.");
  const current = rig({
    root,
    evidence,
    provider: {
      ask: async () => {
        assert.equal(evidence.appendInteraction([{
          schemaVersion: 1,
          eventId: "withdraw-before-memory-commit",
          occurredAt: "2026-12-04T00:01:00.000Z",
          event: { type: "interaction_withdrawn", interactionId: interaction.interactionId, reason: "fixture_withdrawal" },
        }]).status, "appended");
        return proposed("I prefer teal labels.");
      },
    },
  });
  try {
    current.maintenance.reconcile();
    const result = await current.maintenance.tick();
    assert.equal(result.outcome, "failed_terminal");
    assert.equal(current.memory.read().memoryEvents.length, 0);
  } finally {
    current.maintenance.close();
    current.memory.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("crash after Memory commit resumes from the persisted decision without a second provider call", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-d0-crash-"));
  const evidence = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  appendInteraction(evidence, "turn-crash", "I prefer teal labels.", "Noted.");
  let crash = true;
  let calls = 0;
  const current = rig({
    root,
    evidence,
    provider: {
      ask: async () => {
        calls += 1;
        return proposed("I prefer teal labels.");
      },
    },
    memoryFault: () => {
      if (crash) {
        crash = false;
        throw new Error("crash_after_memory_commit");
      }
    },
  });
  try {
    current.maintenance.reconcile();
    const first = await current.maintenance.tick();
    assert.equal(first.outcome, "failed_retryable");
    const queued = current.backlog.counters("mote-memory-d0-v1");
    assert.equal(queued.failed_retryable, 1);
    const later = new Date(Date.now() + 3600_000);
    const second = new MoteMemoryMaintenance({
      evidence,
      memory: current.memory,
      store: current.backlog,
      agentId: "arti",
      provider: { ask: async () => { throw new Error("must_not_redial"); } },
      now: () => later,
    });
    const resumed = await second.tick();
    assert.equal(resumed.outcome, "duplicate");
    assert.equal(calls, 1);
  } finally {
    current.maintenance.close();
    current.memory.close();
    evidence.close();
    rmSync(root, { recursive: true, force: true });
  }
});
