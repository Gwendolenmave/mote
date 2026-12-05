import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { buildMoteContextReceipt, buildMoteInteractionSnapshot, type MoteInteractionRecord } from "../core/domain/interaction-evidence.js";
import { MoteJournalProduction, type MoteJournalProductionControl, type MoteJournalSources } from "../core/services/journal-production.js";
import type { DailyJournalEntry } from "../core/domain/daily-journal.js";
import { SqliteMoteContinuityStore } from "../adapters/continuity/sqlite/mote-continuity-store.js";
import { SqliteMoteJournalProductionStore } from "../adapters/continuity/sqlite/mote-journal-production-store.js";

const TARGET = { date: "2026-12-05", timezone: "Asia/Shanghai", windowStart: "2026-12-04T16:00:00.000Z", windowEnd: "2026-12-05T16:00:00.000Z" };
const sha = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

function interaction(): MoteInteractionRecord {
  const receipt = buildMoteContextReceipt({ source: "fixture", conversationId: "conversation", turnId: "turn-1", requestedAt: "2026-12-05T00:00:00.000Z", query: "fixture", scope: { kind: "global" }, references: [] });
  const snapshot = buildMoteInteractionSnapshot({
    source: receipt.source,
    conversationId: receipt.conversationId,
    turnId: receipt.turnId,
    userMessage: { messageId: "user-1", role: "user", kind: "text", content: "The labels are teal.", occurredAt: "2026-12-05T00:00:00.000Z", contentSha256: sha("The labels are teal.") },
    assistantMessage: { messageId: "assistant-1", role: "assistant", kind: "text", content: "I noted the choice.", occurredAt: "2026-12-05T00:01:00.000Z", contentSha256: sha("I noted the choice.") },
    scope: { kind: "global" },
    sourceRevision: "fixture-v1",
    contextReceipt: receipt,
  });
  return { interactionId: snapshot.identity.interactionId, snapshot, lifecycle: "active", history: [] };
}

class Control implements MoteJournalProductionControl {
  private value: { state: string; manifestFingerprint: string; decisionId: string | null; decisionJson: string | null; bodySha256: string | null } | null = null;
  read(): typeof this.value { return this.value; }
  begin(_jobId: string, _targetKey: string, manifestFingerprint: string): void { this.value ??= { state: "processing", manifestFingerprint, decisionId: null, decisionJson: null, bodySha256: null }; }
  recordDecision(_targetKey: string, decisionId: string, decisionJson: string): void { if (this.value) { this.value.decisionId = decisionId; this.value.decisionJson = decisionJson; } }
  settle(_targetKey: string, state: "published" | "failed_retryable" | "failed_terminal", _detail?: string, bodySha256?: string): void { if (this.value) { this.value.state = state; this.value.bodySha256 = bodySha256 ?? this.value.bodySha256; } }
  close(): void {}
}

function sources(record: MoteInteractionRecord, current: readonly Record<string, unknown>[] = []): MoteJournalSources {
  return {
    interactions: { readInteractions: () => [record] },
    activities: { readActivityViews: () => [] },
    interests: { readInterests: () => [], readNotes: () => [] },
    episodes: { readAll: () => [{ episodeId: "episode-1", authority: "projection", lifecycle: "active", history: [], snapshot: { episodeId: "episode-1", title: "Teal", summary: "Teal labels were chosen.", claims: [{ text: "Teal labels were chosen.", evidenceRefs: ["user-1"] }], startedAt: "2026-12-05T00:00:00.000Z", endedAt: "2026-12-05T00:02:00.000Z", scope: { kind: "global" }, source: { kind: "conversation_span", conversationId: "conversation", firstTurnId: "turn-1", lastTurnId: "turn-1", messageIds: ["user-1", "assistant-1"], sourceHash: record.snapshot.sourceDigest }, provenance: { kind: "model_projection", modelIdentity: "fixture", promptSha256: "a".repeat(64) }, revision: 0 } }] as never },
    current: { read: () => current },
  };
}

test("automatic Journal is evidence-complete, avoids Episode/Interaction double count and exact-replays", async () => {
  const record = interaction();
  const control = new Control();
  const entries: DailyJournalEntry[] = [];
  const production = new MoteJournalProduction({
    sources: sources(record),
    authority: { appendJournal: (entry) => { const prior = entries.find((item) => item.bodySha256 === entry.bodySha256); if (prior) return { status: "already_appended" as const }; entries.push(entry); return { status: "appended" as const }; } },
    control,
    provider: { ask: async (_prompt, data) => { const packet = data as { interactions: unknown[]; episodes: unknown[] }; assert.equal(packet.interactions.length, 0); assert.equal(packet.episodes.length, 1); return { body: "The day recorded a teal label decision." }; } },
    modelIdentity: "journal-model",
    promptSha256: sha("journal-prompt"),
    now: () => new Date("2026-12-05T01:00:00.000Z"),
  });
  const first = await production.run({ target: TARGET });
  assert.equal(first.status, "published");
  const second = await production.run({ target: TARGET });
  assert.equal(second.status, "already");
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.coverage.find((lane) => lane.lane === "interaction")?.omittedCount, 1);
});

test("unreadable configured lane refuses Journal publication instead of publishing an empty day", async () => {
  const record = interaction();
  const control = new Control();
  let appended = false;
  const base = sources(record);
  const production = new MoteJournalProduction({
    sources: { ...base, current: { read: () => { throw new Error("current_unavailable"); } } },
    authority: { appendJournal: () => { appended = true; return { status: "appended" as const }; } },
    control,
    provider: { ask: async () => ({ body: "must not publish" }) },
    modelIdentity: "journal-model",
    promptSha256: sha("journal-prompt"),
  });
  await assert.rejects(production.run({ target: TARGET }));
  assert.equal(appended, false);
});

test("changed Journal source can publish a new provenance version even when body text is unchanged", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-journal-source-change-"));
  const record = interaction();
  const current: Record<string, unknown>[] = [];
  let calls = 0;
  const provider = {
    ask: async () => {
      calls += 1;
      return { body: "Stable journal body." };
    },
  };
  let control = new SqliteMoteJournalProductionStore(join(root, "journal-production.sqlite"));
  let authority = new SqliteMoteContinuityStore(join(root, "continuity.sqlite"));
  let production = new MoteJournalProduction({
    sources: sources(record, current),
    authority,
    control,
    provider,
    modelIdentity: "journal-model",
    promptSha256: sha("journal-prompt"),
  });
  try {
    assert.equal((await production.run({ target: TARGET })).status, "published");
    const first = authority.readLatestJournals(10)[0];
    assert.ok(first?.evidenceAudit?.manifestFingerprint);

    current.push({ changed: true });
    assert.equal((await production.run({ target: TARGET })).status, "published");
    assert.equal(calls, 2);

    const latest = authority.readLatestJournals(10);
    assert.equal(latest.length, 1);
    assert.equal(latest[0]?.body, "Stable journal body.");
    assert.notEqual(
      latest[0]?.evidenceAudit?.manifestFingerprint,
      first?.evidenceAudit?.manifestFingerprint,
    );

    control.close();
    authority.close();

    control = new SqliteMoteJournalProductionStore(join(root, "journal-production.sqlite"));
    authority = new SqliteMoteContinuityStore(join(root, "continuity.sqlite"));
    production = new MoteJournalProduction({
      sources: sources(record, current),
      authority,
      control,
      provider,
      modelIdentity: "journal-model",
      promptSha256: sha("journal-prompt"),
    });
    assert.equal((await production.run({ target: TARGET })).status, "already");
    assert.equal(calls, 2);
  } finally {
    control.close();
    authority.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Journal census uses the unbounded Activity reader when available", async () => {
  const record = interaction();
  const activities = Array.from({ length: 501 }, (_, index) => ({ record: { occurredAt: "2026-12-05T00:00:00.000Z", scope: { kind: "global" }, identity: { activityId: `activity-${index}` }, kind: "read", contextRefs: [] } as never }));
  let captured: DailyJournalEntry | undefined;
  const base = sources(record);
  const production = new MoteJournalProduction({
    sources: {
      ...base,
      activities: {
        readActivityViews: () => activities.slice(0, 500),
        readAllActivityViews: () => activities,
      },
    },
    authority: { appendJournal: (entry) => { captured = entry; return { status: "appended" as const }; } },
    control: new Control(),
    provider: { ask: async () => ({ body: "Full activity census." }) },
    modelIdentity: "journal-model",
    promptSha256: sha("journal-prompt"),
  });
  assert.equal((await production.run({ target: TARGET })).status, "published");
  assert.equal(captured?.coverage.find((lane) => lane.lane === "activity")?.inventoryCount, 501);
  assert.equal(captured?.coverage.find((lane) => lane.lane === "activity")?.includedCount, 501);
});
