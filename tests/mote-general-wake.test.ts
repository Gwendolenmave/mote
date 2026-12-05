import assert from "node:assert/strict";
import test from "node:test";

import { SqliteMoteContinuityStore } from "../adapters/continuity/sqlite/mote-continuity-store.js";
import { SqliteMoteGeneralWakeStore } from "../adapters/wake/sqlite/mote-general-wake-store.js";
import { MoteGeneralWake } from "../core/services/general-wake.js";

test("General Wake creates durable Activity without requiring a user turn and preserves NO_ACTION", async () => {
  const continuity = new SqliteMoteContinuityStore(":memory:");
  const wakeStore = new SqliteMoteGeneralWakeStore(":memory:");
  let calls = 0;
  const wake = new MoteGeneralWake({
    store: wakeStore,
    continuity,
    decision: { ask: async () => { calls += 1; return { decision: "NO_ACTION", reason: "nothing_bounded" }; } },
    agentId: "arti",
    context: () => ({ summary: "bounded current context", memoryIds: ["memory-1"] }),
    now: () => new Date("2026-12-05T00:00:00.000Z"),
    wakeIntervalMs: 60_000,
  });
  try {
    const result = await wake.tick();
    assert.equal(result.status, "no_action");
    assert.equal(calls, 1);
    const views = continuity.readActivityViews();
    assert.equal(views.length, 1);
    assert.equal(views[0]?.record.kind, "no_change");
    assert.equal(views[0]?.record.delivery.kind, "no_send");
    assert.equal(views[0]?.lifecycle.terminal?.status, "completed");
  } finally {
    wake.close();
    continuity.close();
  }
});

test("General Wake SEND is accepted as Activity before any transport delivery", async () => {
  const continuity = new SqliteMoteContinuityStore(":memory:");
  const wakeStore = new SqliteMoteGeneralWakeStore(":memory:");
  const wake = new MoteGeneralWake({
    store: wakeStore,
    continuity,
    decision: { ask: async () => ({ decision: "SEND", text: "bounded proactive message" }) },
    agentId: "arti",
    context: () => ({ summary: "bounded current context" }),
    now: () => new Date("2026-12-05T00:00:00.000Z"),
  });
  try {
    assert.equal((await wake.tick()).status, "send");
    const view = continuity.readActivityViews()[0];
    assert.equal(view?.record.delivery.kind, "send");
    assert.equal(view?.lifecycle.terminal?.status, "completed");
  } finally {
    wake.close();
    continuity.close();
  }
});

