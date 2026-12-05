import assert from "node:assert/strict";
import test from "node:test";

import { parseMoteHistoryQuery, readMoteHistory, type MoteHistorySource } from "../core/services/history-reader.js";
import type { MoteInteractionRecord } from "../core/domain/interaction-evidence.js";

const scope = { kind: "project" as const, id: "finch" };

function record(id: string, turnId: string, content: string, lifecycle: "active" | "withdrawn" = "active"): MoteInteractionRecord {
  return {
    interactionId: id,
    lifecycle,
    history: [],
    snapshot: {
      schemaVersion: 1,
      identity: { interactionId: id, source: "client-a", conversationId: "conversation-1", turnId },
      userMessage: { messageId: `${turnId}-user`, role: "user", kind: "text", content, occurredAt: "2026-12-04T10:00:00.000Z", contentSha256: "a".repeat(64) },
      assistantMessage: { messageId: `${turnId}-assistant`, role: "assistant", kind: "text", content: "Recorded.", occurredAt: "2026-12-04T10:00:01.000Z", contentSha256: "b".repeat(64) },
      scope,
      sourceRevision: "v1",
      sourceDigest: "c".repeat(64),
      contextReceiptId: "receipt-1",
      contextReceiptDigest: "d".repeat(64),
    },
  };
}

test("history reader returns only bounded active, scoped, source-qualified excerpts", () => {
  const source: MoteHistorySource = { readInteractions: () => [record("ix-1", "turn-1", "Project Finch labels are teal."), record("ix-2", "turn-2", "Project Finch labels are copper.", "withdrawn")] };
  const result = readMoteHistory(source, parseMoteHistoryQuery({ text: "TEAL", scope, maxTurns: 4, maxChars: 1000 }));
  assert.equal(result.qualified, true);
  assert.equal(result.excerpts.length, 1);
  assert.equal(result.excerpts[0]?.interactionId, "ix-1");
  assert.equal(result.excerpts[0]?.sourceDigest, "c".repeat(64));
});

test("history reader requires an explicit selector and enforces whole-turn budgets", () => {
  assert.throws(() => parseMoteHistoryQuery({ scope }), /selector_required/u);
  const source: MoteHistorySource = { readInteractions: () => [record("ix-1", "turn-1", "A very long historical phrase.")] };
  const result = readMoteHistory(source, parseMoteHistoryQuery({ messageId: "turn-1-user", scope, maxTurns: 4, maxChars: 2 }));
  assert.equal(result.excerpts.length, 0);
  assert.equal(result.charsUsed, 0);
});

test("opaque media history exposes occurrence without inventing text", () => {
  const base = record("ix-media", "turn-media", "unused");
  const media: MoteInteractionRecord = { ...base, snapshot: { ...base.snapshot, userMessage: { messageId: "media-user", role: "user", kind: "opaque_media", mediaType: "audio/ogg", contentSha256: null, occurredAt: "2026-12-04T10:00:00.000Z" } } };
  const result = readMoteHistory({ readInteractions: () => [media] }, parseMoteHistoryQuery({ messageId: "media-user", scope, maxTurns: 1, maxChars: 100 }));
  assert.equal(result.excerpts.length, 1);
  assert.equal(result.excerpts[0]?.userMessage.kind, "opaque_media");
});
