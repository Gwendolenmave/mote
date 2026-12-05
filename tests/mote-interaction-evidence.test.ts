import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  buildMoteContextReceipt,
  buildMoteInteractionSnapshot,
  type MoteContextReceipt,
  type MoteInteractionEventEnvelope,
} from "../core/domain/interaction-evidence.js";
import { SqliteMoteEvidenceStore } from "../adapters/evidence/sqlite/mote-evidence-store.js";
import { MoteLocalRuntime } from "../adapters/runtime/mote/local-runtime.js";
import { MoteTrustedEvidenceAdapter } from "../adapters/evidence/trusted-evidence.js";
import { MOTE_CONTEXT_TOOL } from "../adapters/runtime/mote/mcp-server.js";

const NOW = "2026-12-04T00:00:00.000Z";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function textMessage(role: "user" | "assistant", id: string, content: string) {
  return {
    messageId: id,
    role,
    kind: "text" as const,
    content,
    occurredAt: NOW,
    contentSha256: sha256(content),
  };
}

function receipt(query = "portable context"): MoteContextReceipt {
  return buildMoteContextReceipt({
    source: "trusted-fixture",
    conversationId: "conversation-1",
    turnId: "turn-1",
    requestedAt: NOW,
    query,
    scope: { kind: "project", id: "mote" },
    references: [{
      kind: "memory",
      id: "mem-1",
      versionHash: "content-event-1",
      sourceHash: null,
      scope: { kind: "project", id: "mote" },
    }],
  });
}

function interaction(receiptValue: MoteContextReceipt, sourceRevision = "source-v1") {
  return buildMoteInteractionSnapshot({
    source: receiptValue.source,
    conversationId: receiptValue.conversationId,
    turnId: receiptValue.turnId,
    userMessage: textMessage("user", "user-message-1", "What is the project status?"),
    assistantMessage: textMessage("assistant", "assistant-message-1", "The project is in review."),
    scope: receiptValue.scope,
    sourceRevision,
    contextReceipt: receiptValue,
  });
}

function event(event: MoteInteractionEventEnvelope["event"], id: string): MoteInteractionEventEnvelope {
  return { schemaVersion: 1, eventId: id, occurredAt: NOW, event };
}

test("trusted receipts and interactions survive restart and exact replay", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-evidence-"));
  const path = join(root, "evidence.sqlite");
  const first = new SqliteMoteEvidenceStore(path);
  const context = receipt();
  assert.equal(first.appendContextReceipt(context).status, "appended");
  const created = event({ type: "interaction_created", snapshot: interaction(context) }, "interaction-event-1");
  assert.equal(first.appendInteraction([created]).status, "appended");
  assert.equal(first.appendInteraction([created]).status, "already_appended");
  first.close();

  const reopened = new SqliteMoteEvidenceStore(path, { readOnly: true });
  try {
    assert.equal(reopened.readContextReceipts().length, 1);
    assert.equal(reopened.readInteractions()[0]?.lifecycle, "active");
    assert.equal(reopened.readInteractions()[0]?.snapshot.contextReceiptId, context.receiptId);
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("evidence cannot be completed without a receipt and withdrawal is explicit", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-evidence-withdraw-"));
  const store = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const context = receipt();
  const created = event({ type: "interaction_created", snapshot: interaction(context) }, "interaction-event-1");
  try {
    assert.throws(() => store.appendInteraction([created]), /context_receipt_missing/u);
    assert.equal(store.appendContextReceipt(context).status, "appended");
    assert.equal(store.appendInteraction([created]).status, "appended");
    assert.equal(store.appendInteraction([event({
      type: "interaction_withdrawn",
      interactionId: created.event.type === "interaction_created" ? created.event.snapshot.identity.interactionId : "unknown",
      reason: "source_withdrawn",
    }, "interaction-event-2")]).status, "appended");
    assert.equal(store.readInteractions()[0]?.lifecycle, "withdrawn");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("source changes require an explicit revision and same identity cannot silently create twice", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-evidence-revision-"));
  const store = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  const context = receipt();
  try {
    store.appendContextReceipt(context);
    const first = interaction(context, "source-v1");
    assert.equal(store.appendInteraction([event({ type: "interaction_created", snapshot: first }, "created")]).status, "appended");
    const changed = interaction(context, "source-v2");
    assert.equal(store.appendInteraction([event({ type: "interaction_created", snapshot: changed }, "created-again")]).status, "rejected");
    assert.equal(store.appendInteraction([event({ type: "interaction_revised", snapshot: changed, reason: "source_correction" }, "revision")]).status, "appended");
    assert.equal(store.readInteractions()[0]?.snapshot.sourceRevision, "source-v2");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("trusted adapter records a receipt before completing a turn and MCP exposes no trusted evidence writer", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-trusted-adapter-"));
  const options = {
    memoryDbPath: join(root, "memory.sqlite"),
    currentDbPath: join(root, "current.sqlite"),
    interestDbPath: join(root, "interests.sqlite"),
    episodeDbPath: join(root, "episodes.sqlite"),
    continuityDbPath: join(root, "continuity.sqlite"),
    evidenceDbPath: join(root, "evidence.sqlite"),
    memoryMaintenanceDbPath: join(root, "memory-maintenance.sqlite"),
    personaRoot: resolve("personas", "arti"),
    agentId: "arti",
  } as const;
  const runtime = new MoteLocalRuntime(options);
  const evidence = runtime.evidenceStore;
  assert.ok(evidence);
  try {
    const adapter = new MoteTrustedEvidenceAdapter(runtime, evidence);
    const turn = await adapter.beginTurn({
      source: "trusted-fixture",
      conversationId: "conversation-adapter",
      turnId: "turn-1",
      query: "portable context",
      requestedAt: NOW,
      scope: { kind: "global" },
    });
    assert.equal(evidence.readContextReceipts().length, 1);
    assert.equal(adapter.completeTurn({
      receipt: turn.receipt,
      userMessage: textMessage("user", "user-adapter", "Remember this turn."),
      assistantMessage: textMessage("assistant", "assistant-adapter", "I have the receipt."),
      sourceRevision: "fixture-v1",
      occurredAt: NOW,
    }).status, "appended");
    assert.equal(runtime.memoryMaintenance?.status().deferred, 1);
    assert.equal(MOTE_CONTEXT_TOOL.name, "mote_context");
    assert.notEqual(MOTE_CONTEXT_TOOL.name, "mote_record_trusted_interaction");
  } finally {
    runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});
