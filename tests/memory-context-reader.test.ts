import assert from "node:assert/strict";
import test from "node:test";

import {
  foldMoteMemoryEvents,
  type MoteMemoryEventEnvelope,
} from "../core/domain/memory-ledger.js";
import {
  foldMoteMemoryGovernance,
  type MoteMemoryGovernanceEnvelope,
} from "../core/domain/memory-governance.js";
import {
  createLexicalMoteMemorySelector,
  createMoteMemoryContextReader,
  type MoteMemoryCandidateSelector,
} from "../core/services/memory-context-reader.js";

const NOW = "2026-12-02T12:00:00.000Z";
const ACTIVE_PROJECT = [{ kind: "project" as const, id: "mote" }];
const ownerSource = {
  kind: "manual_entry" as const,
  entryId: "entry-1",
};

function memory(
  id: string,
  content: string,
  visibility:
    | { kind: "shared" }
    | { kind: "agent_private"; agentId: string } = { kind: "shared" },
): MoteMemoryEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: `event-${id}`,
    occurredAt: "2026-12-01T00:00:00.000Z",
    event: {
      type: "memory_created",
      memoryId: id,
      content,
      evidence: { kind: "owner_statement", source: ownerSource },
      scope: { kind: "project", id: "mote" },
      visibility,
    },
  };
}

function confirmed(
  id: string,
  title: string,
): MoteMemoryGovernanceEnvelope[] {
  return [
    {
      eventId: `attr-${id}`,
      occurredAt: "2026-12-01T00:00:00.000Z",
      actor: { kind: "owner" },
      event: {
        type: "attributes_set",
        memoryId: id,
        title,
        tags: ["project"],
        importance: 2,
        contentClass: "standard",
        sourceBasis: "explicit",
      },
    },
    {
      eventId: `confirm-${id}`,
      occurredAt: "2026-12-01T00:01:00.000Z",
      actor: { kind: "owner" },
      event: { type: "owner_confirmed", memoryId: id },
    },
  ];
}

function buildReader(selector: MoteMemoryCandidateSelector, agentId = "agent-a") {
  const memoryState = foldMoteMemoryEvents([
    memory(
      "memory-mote",
      "Mote keeps personal context portable across AI providers.",
    ),
    memory(
      "memory-food",
      "The user likes fruit tea.",
    ),
    memory(
      "memory-private",
      "Private note for one agent about semantic retrieval.",
      { kind: "agent_private", agentId: "agent-a" },
    ),
  ]);
  const governanceState = foldMoteMemoryGovernance([
    ...confirmed("memory-mote", "Mote architecture"),
    ...confirmed("memory-food", "Drink preference"),
    ...confirmed("memory-private", "Private retrieval note"),
    {
      eventId: "prior-proposal",
      occurredAt: "2026-12-01T00:02:00.000Z",
      actor: { kind: "agent", id: "agent-a" },
      event: {
        type: "prior_proposed",
        key: "identity",
        body: "The user owns the canonical context.",
        tokenEst: 8,
        changelog: "initial",
      },
    },
    {
      eventId: "prior-approve",
      occurredAt: "2026-12-01T00:03:00.000Z",
      actor: { kind: "owner" },
      event: { type: "prior_approved", key: "identity" },
    },
  ]);

  return createMoteMemoryContextReader({
    memory: () => memoryState,
    governance: () => governanceState,
    agentId,
    selector,
  });
}

test("lexical fallback selects relevant governed memories and approved priors", async () => {
  const reader = buildReader(createLexicalMoteMemorySelector());
  const result = await reader.read("portable AI context", NOW, ACTIVE_PROJECT);
  assert(result);

  assert.deepEqual(result.priors, [{
    key: "identity",
    version: 1,
    body: "The user owns the canonical context.",
  }]);
  assert.deepEqual(result.memories.map((entry) => entry.id), ["memory-mote"]);
  assert.deepEqual(result.memories[0]?.scope, {
    kind: "project",
    id: "mote",
  });
  assert.equal(result.memories[0]?.confidence, "owner_statement");
  assert.equal(result.memories[0]?.sourcePointer, "manual:entry-1");
  assert.deepEqual(
    result.audit?.selected.map((entry) => ({
      id: entry.id,
      why: entry.why,
      scope: entry.scope,
      sourcePointer: entry.sourcePointer,
    })),
    [{
      id: "memory-mote",
      why: "lexical_overlap",
      scope: { kind: "project", id: "mote" },
      sourcePointer: "manual:entry-1",
    }],
  );
  assert.ok((result.audit?.selected[0]?.score ?? 0) > 0);
});

test("selector only sees records already allowed by governance and visibility", async () => {
  const seen: string[][] = [];
  const selector: MoteMemoryCandidateSelector = {
    select({ candidates }) {
      seen.push(candidates.map((candidate) => candidate.memoryId));
      return candidates.map((candidate, index) => ({
        memoryId: candidate.memoryId,
        score: 1 - index / 10,
        why: "fixture",
      }));
    },
  };

  const reader = buildReader(selector, "agent-b");
  await reader.read("anything", NOW, ACTIVE_PROJECT);

  assert.deepEqual(seen, [[
    "memory-mote",
    "memory-food",
  ]], "agent-private record is removed before relevance selection");
});

test("a selector cannot smuggle an unknown or governance-ineligible id", async () => {
  const reader = buildReader({
    select() {
      return [{
        memoryId: "memory-not-in-candidate-set",
        score: 1,
        why: "malicious fixture",
      }];
    },
  });

  await assert.rejects(
    async () => { await reader.read("anything", NOW, ACTIVE_PROJECT); },
    /mote_memory_selector_unknown_id/u,
  );
});

test("custom semantic-like selector can replace lexical fallback without changing lifecycle rules", async () => {
  const reader = buildReader({
    select({ candidates }) {
      const target = candidates.find((candidate) => candidate.memoryId === "memory-food");
      return target === undefined
        ? []
        : [{ memoryId: target.memoryId, score: 0.99, why: "semantic_fixture" }];
    },
  });

  const result = await reader.read("what should I drink", NOW, ACTIVE_PROJECT);
  assert(result);
  assert.deepEqual(result.memories.map((entry) => entry.id), ["memory-food"]);
  assert.deepEqual(result.audit?.selected, [{
    id: "memory-food",
    why: "semantic_fixture",
    scope: { kind: "project", id: "mote" },
    score: 0.99,
    sourcePointer: "manual:entry-1",
  }]);
});

test("context budget admits whole priors and memories rather than truncating source text", async () => {
  const state = foldMoteMemoryEvents([
    memory("memory-large", "x".repeat(80)),
    memory("memory-small", "short"),
  ]);
  const governance = foldMoteMemoryGovernance([
    ...confirmed("memory-large", "Large"),
    ...confirmed("memory-small", "Small"),
  ]);

  const reader = createMoteMemoryContextReader({
    memory: () => state,
    governance: () => governance,
    agentId: "agent-a",
    selector: {
      select({ candidates }) {
        return candidates.map((candidate) => ({
          memoryId: candidate.memoryId,
          score: 1,
          why: "fixture",
        }));
      },
    },
    budget: {
      maxMemories: 5,
      maxPriors: 0,
      maxTotalChars: 20,
    },
  });

  const result = await reader.read("anything", NOW, ACTIVE_PROJECT);
  assert(result);
  assert.deepEqual(result.memories.map((entry) => entry.id), ["memory-small"]);
  assert.equal(result.memories[0]?.body, "short");
  assert.deepEqual(
    result.audit?.selected.map((entry) => entry.id),
    ["memory-small"],
    "audit covers only memories that survived the final context budget",
  );
});


test("Delos parity: two-character Chinese query recalls through the governed memory stack", async () => {
  const state = foldMoteMemoryEvents([
    memory("memory-zh", "用户明确说过喜欢果茶，也喜欢牛奶。"),
  ]);
  const governance = foldMoteMemoryGovernance([
    ...confirmed("memory-zh", "饮品偏好"),
  ]);
  const reader = createMoteMemoryContextReader({
    memory: () => state,
    governance: () => governance,
    agentId: "agent-a",
    selector: createLexicalMoteMemorySelector(),
  });

  const result = await reader.read("果茶", NOW, ACTIVE_PROJECT);
  assert(result);
  assert.deepEqual(result.memories.map((entry) => entry.id), ["memory-zh"]);
  assert.equal(result.memories[0]?.body, "用户明确说过喜欢果茶，也喜欢牛奶。");
});

test("Delos parity: mixed Chinese and English query remains deterministic", async () => {
  const state = foldMoteMemoryEvents([
    memory("memory-mixed", "Mote 的记忆层保持 user-owned context，并跨 AI client 连续。"),
    memory("memory-other", "Another unrelated project note."),
  ]);
  const governance = foldMoteMemoryGovernance([
    ...confirmed("memory-mixed", "Mote 记忆架构"),
    ...confirmed("memory-other", "Other"),
  ]);
  const reader = createMoteMemoryContextReader({
    memory: () => state,
    governance: () => governance,
    agentId: "agent-a",
    selector: createLexicalMoteMemorySelector(),
  });

  const first = await reader.read("Mote 记忆层", NOW, ACTIVE_PROJECT);
  const second = await reader.read("Mote 记忆层", NOW, ACTIVE_PROJECT);
  assert(first);
  assert(second);
  assert.deepEqual(first, second);
  assert.deepEqual(first.memories.map((entry) => entry.id), ["memory-mixed"]);
});


test("selector audit rejects non-finite scores and empty reasons", async () => {
  const badScore = buildReader({
    select({ candidates }) {
      return [{
        memoryId: candidates[0]!.memoryId,
        score: Number.NaN,
        why: "fixture",
      }];
    },
  });
  await assert.rejects(
    async () => {
      await badScore.read("anything", NOW, ACTIVE_PROJECT);
    },
    /mote_memory_selector_score_invalid/u,
  );

  const badReason = buildReader({
    select({ candidates }) {
      return [{
        memoryId: candidates[0]!.memoryId,
        score: 1,
        why: "   ",
      }];
    },
  });
  await assert.rejects(
    async () => {
      await badReason.read("anything", NOW, ACTIVE_PROJECT);
    },
    /mote_memory_selector_reason_invalid/u,
  );
});


test("scoped candidates are removed before any selector can observe them", async () => {
  const seen: string[][] = [];
  const selector: MoteMemoryCandidateSelector = {
    select({ candidates }) {
      seen.push(candidates.map((candidate) => candidate.memoryId));
      return candidates.map((candidate) => ({
        memoryId: candidate.memoryId,
        score: 1,
        why: "fixture",
      }));
    },
  };
  const reader = buildReader(selector);

  const noScope = await reader.read("anything", NOW);
  assert(noScope);
  assert.deepEqual(noScope.memories, []);
  assert.deepEqual(seen[0], []);

  const scoped = await reader.read("anything", NOW, ACTIVE_PROJECT);
  assert(scoped);
  assert.deepEqual(
    seen[1],
    ["memory-mote", "memory-food", "memory-private"],
  );
  assert.deepEqual(
    scoped.memories.map((entry) => entry.id),
    ["memory-mote", "memory-food", "memory-private"],
  );
});
