import assert from "node:assert/strict";
import test from "node:test";

import { applyMoteRecallPlan, buildMoteRecallPlan, exposureRefsFromContinuity } from "../core/services/recall-plan.js";

function memory(id: string, body: string) {
  return {
    id,
    contentEventId: "event-" + id,
    title: id,
    body,
    scope: { kind: "global" as const },
    confidence: "owner",
    sourcePointer: null,
  };
}

function episode(id: string, summary: string) {
  return {
    id,
    title: id,
    summary,
    claims: [{ text: summary, evidenceRefs: ["message-" + id] }],
    startedAt: "2026-12-04T00:00:00.000Z",
    endedAt: "2026-12-04T00:05:00.000Z",
    scope: { kind: "global" as const },
    sourceHash: "a".repeat(64),
    revision: 0,
    authority: "projection" as const,
  };
}

test("RecallPlan suppresses recent exposures and shares one global budget", () => {
  const plan = buildMoteRecallPlan({
    query: "Finch",
    recentExposureRefs: [{ kind: "memory", id: "memory-old" }],
    memoryBudget: { maxItems: 4, maxChars: 100 },
    episodeBudget: { maxItems: 4, maxChars: 100 },
    globalMaxChars: 30,
  });
  const result = applyMoteRecallPlan({
    memory: {
      status: "ok",
      priors: [],
      fragments: [],
      memories: [memory("memory-old", "old exposure"), memory("memory-new", "new memory")],
      audit: { selected: [{ id: "memory-old", why: "recent", scope: { kind: "global" }, score: 1, sourcePointer: null }, { id: "memory-new", why: "query", scope: { kind: "global" }, score: 1, sourcePointer: null }] },
    },
    episodes: { asOf: "2026-12-04T00:00:00.000Z", episodes: [episode("episode-new", "new episode summary")] },
    plan,
  });
  assert.deepEqual(result.memory.memories.map((entry) => entry.id), ["memory-new"]);
  assert.ok(result.memory.memories.length + (result.episodes?.episodes.length ?? 0) <= 2);
});

test("explicit recall overrides exposure suppression and continuity refs are reusable plan inputs", () => {
  const refs = exposureRefsFromContinuity({
    asOf: "2026-12-04T00:00:00.000Z",
    activities: [{
      id: "activity-1",
      occurredAt: "2026-12-04T00:00:00.000Z",
      agentId: "arti",
      source: "mcp",
      conversationId: "c",
      kind: "recall",
      note: null,
      continuation: null,
      delivery: { kind: "no_send", reason: "fixture", text: null },
      contextRefs: [{ kind: "memory", id: "memory-old", versionHash: "v1" }, { kind: "episode", id: "episode-old" }],
    }],
    journals: [],
  });
  const plan = buildMoteRecallPlan({ query: "recall", recentExposureRefs: refs, explicitRecall: true });
  const result = applyMoteRecallPlan({
    memory: { status: "ok", priors: [], fragments: [], memories: [memory("memory-old", "old")], audit: { selected: [] } },
    episodes: { asOf: "2026-12-04T00:00:00.000Z", episodes: [episode("episode-old", "old")] },
    plan,
  });
  assert.equal(result.memory.memories.length, 1);
  assert.equal(result.episodes?.episodes.length, 1);
});

