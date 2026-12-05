import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDailyJournalEntry,
  validateDailyJournalTarget,
} from "../core/domain/daily-journal.js";

test("daily journal targets are timezone-neutral and caller-owned", () => {
  const shanghai = validateDailyJournalTarget({
    date: "2026-12-02",
    timezone: "Asia/Shanghai",
    windowStart: "2026-12-01T16:00:00.000Z",
    windowEnd: "2026-12-02T16:00:00.000Z",
  });
  const virginia = validateDailyJournalTarget({
    date: "2026-12-02",
    timezone: "America/New_York",
    windowStart: "2026-12-02T05:00:00.000Z",
    windowEnd: "2026-12-03T05:00:00.000Z",
  });

  assert.equal(shanghai.timezone, "Asia/Shanghai");
  assert.equal(virginia.timezone, "America/New_York");
});

test("daily journal entry keeps provenance instead of becoming free-form summary text", () => {
  const entry = buildDailyJournalEntry({
    target: {
      date: "2026-12-02",
      timezone: "UTC",
      windowStart: "2026-12-02T00:00:00.000Z",
      windowEnd: "2026-12-03T00:00:00.000Z",
    },
    body: "Worked on portable context infrastructure.",
    sourceManifest: [
      {
        kind: "transcript-span",
        conversationId: "conversation-1",
        turnId: "turn-1",
        messageIds: ["message-1"],
        contentHash: "a".repeat(64),
        contextDomain: "project:mote",
      },
      {
        kind: "state-snapshot",
        namespace: "current-situation",
        observedAt: "2026-12-02T12:00:00.000Z",
        snapshotHash: "b".repeat(64),
      },
    ],
    coverage: [
      { lane: "conversation", inventoryCount: 4, includedCount: 2, omittedCount: 2 },
    ],
    promptSha256: "c".repeat(64),
    modelIdentity: "provider/model",
  });

  assert.match(entry.bodySha256, /^[0-9a-f]{64}$/u);
  assert.equal(entry.sourceManifest.length, 2);
  assert.equal(entry.coverage[0]?.includedCount, 2);
});

test("daily journal refuses empty bodies and invalid windows", () => {
  assert.throws(
    () => buildDailyJournalEntry({
      target: {
        date: "2026-12-02",
        timezone: "UTC",
        windowStart: "2026-12-03T00:00:00.000Z",
        windowEnd: "2026-12-02T00:00:00.000Z",
      },
      body: "x",
      sourceManifest: [],
      coverage: [],
      promptSha256: "a".repeat(64),
      modelIdentity: "provider/model",
    }),
    /mote_journal_window_invalid/u,
  );

  assert.throws(
    () => buildDailyJournalEntry({
      target: {
        date: "2026-12-02",
        timezone: "UTC",
        windowStart: "2026-12-02T00:00:00.000Z",
        windowEnd: "2026-12-03T00:00:00.000Z",
      },
      body: "   ",
      sourceManifest: [],
      coverage: [],
      promptSha256: "a".repeat(64),
      modelIdentity: "provider/model",
    }),
    /mote_journal_body_invalid/u,
  );
});
