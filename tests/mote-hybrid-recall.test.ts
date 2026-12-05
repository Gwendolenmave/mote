import assert from "node:assert/strict";
import test from "node:test";

import { SqliteMoteMemoryVectorProjection } from "../adapters/memory/semantic/sqlite-memory-vector-projection.js";
import {
  moteEmbeddingContractFingerprint,
  type MoteEmbeddingContract,
} from "../core/domain/embedding.js";
import {
  foldMoteMemoryEvents,
  type MoteMemoryEventEnvelope,
} from "../core/domain/memory-ledger.js";
import {
  foldMoteMemoryGovernance,
  type MoteMemoryGovernanceEnvelope,
} from "../core/domain/memory-governance.js";
import type { MoteEmbeddingProvider } from "../core/ports/embedding-provider.js";
import type { MoteMemoryVectorProjectionReader } from "../core/ports/memory-vector-projection.js";
import {
  MOTE_MEMORY_ADMISSION_PROFILE_SCHEMA,
  type MoteMemoryAdmissionProfile,
} from "../core/services/memory-admission.js";
import {
  createMoteMemoryContextReader,
} from "../core/services/memory-context-reader.js";
import { createHybridMoteMemorySelector } from "../core/services/memory-hybrid-selector.js";
import { rebuildMoteMemoryVectorProjection } from "../core/services/memory-vector-rebuild.js";
import { buildMoteMemoryVectorSource } from "../core/services/memory-vector-source.js";

const NOW = "2026-12-03T00:00:00.000Z";
const ACTIVE = [{ kind: "project" as const, id: "mote" }];

const contract: MoteEmbeddingContract = {
  provider: "fake",
  model: "fixture",
  revision: "1",
  dimensions: 2,
  normalization: "l2",
  queryRecipe: "identity/v1",
  documentRecipe: "identity/v1",
};

const profile: MoteMemoryAdmissionProfile = {
  schema: MOTE_MEMORY_ADMISSION_PROFILE_SCHEMA,
  embeddingContractFingerprint: moteEmbeddingContractFingerprint(contract),
  vectorOnlyMinSimilarity: 0.6,
  dualHitMinSimilarity: 0.5,
  vectorMinConfidenceSimilarity: 0.9,
  lexicalMinCoverage: 0.5,
  lexicalMinDistinctMatches: 1,
};

function created(id: string, content: string): MoteMemoryEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: "create-" + id,
    occurredAt: "2026-12-01T00:00:00.000Z",
    event: {
      type: "memory_created",
      memoryId: id,
      content,
      scope: { kind: "project", id: "mote" },
      visibility: { kind: "shared" },
      evidence: {
        kind: "owner_statement",
        source: { kind: "manual_entry", entryId: "manual-" + id },
      },
    },
  };
}

function confirmed(id: string, title: string): MoteMemoryGovernanceEnvelope[] {
  return [
    {
      eventId: "attr-" + id,
      occurredAt: "2026-12-01T00:00:01.000Z",
      actor: { kind: "owner" },
      event: {
        type: "attributes_set",
        memoryId: id,
        title,
        tags: [],
        importance: 2,
        contentClass: "standard",
        sourceBasis: "explicit",
      },
    },
    {
      eventId: "confirm-" + id,
      occurredAt: "2026-12-01T00:00:02.000Z",
      actor: { kind: "owner" },
      event: { type: "owner_confirmed", memoryId: id },
    },
  ];
}

const memoryEvents = [
  created("portable", "Mote keeps user context available between different AI models."),
  created("drink", "The user likes fruit tea."),
];
const governanceEvents = [
  ...confirmed("portable", "Portable context"),
  ...confirmed("drink", "Drink preference"),
];

function fakeProvider(): MoteEmbeddingProvider {
  return {
    contract: () => contract,
    async embedQuery() {
      return Float32Array.from([1, 0]);
    },
    async embedDocuments(texts) {
      return texts.map((_, index) =>
        index === 0
          ? Float32Array.from([1, 0])
          : Float32Array.from([0, 1])
      );
    },
  };
}

function reader(projection: MoteMemoryVectorProjectionReader) {
  return createMoteMemoryContextReader({
    memory: () => foldMoteMemoryEvents(memoryEvents),
    governance: () => foldMoteMemoryGovernance(governanceEvents),
    agentId: "arti",
    selector: createHybridMoteMemorySelector({
      provider: fakeProvider(),
      projection,
      profile,
    }),
  });
}

test("hybrid recall admits a high-confidence vector-only paraphrase", async () => {
  const projection: MoteMemoryVectorProjectionReader = {
    status({ sourceDigest }) {
      return {
        state: "ready",
        itemCount: 2,
        sourceDigest,
        contractFingerprint: moteEmbeddingContractFingerprint(contract),
      };
    },
    search() {
      return [
        { memoryId: "portable", similarity: 0.96 },
        { memoryId: "drink", similarity: 0.15 },
      ];
    },
  };

  const result = await reader(projection).read(
    "How do my assistants preserve continuity?",
    NOW,
    ACTIVE,
  );
  assert(result);
  assert.deepEqual(result.memories.map((entry) => entry.id), ["portable"]);
  assert.match(
    result.audit!.selected[0]!.why,
    /hybrid:vector:admitted_vector/u,
  );
});

test("stale semantic projection falls back to the exact lexical lane", async () => {
  const projection: MoteMemoryVectorProjectionReader = {
    status() {
      return {
        state: "stale",
        itemCount: 2,
        sourceDigest: "a".repeat(64),
        contractFingerprint: moteEmbeddingContractFingerprint(contract),
        reason: "source_changed",
      };
    },
    search() {
      throw new Error("must not search stale projection");
    },
  };

  const result = await reader(projection).read(
    "fruit tea",
    NOW,
    ACTIVE,
  );
  assert(result);
  assert.deepEqual(result.memories.map((entry) => entry.id), ["drink"]);
  assert.match(
    result.audit!.selected[0]!.why,
    /semantic_degraded:source_changed/u,
  );
});

test("common-only query is not padded by a high vector similarity", async () => {
  const projection: MoteMemoryVectorProjectionReader = {
    status({ sourceDigest }) {
      return {
        state: "ready",
        itemCount: 2,
        sourceDigest,
        contractFingerprint: moteEmbeddingContractFingerprint(contract),
      };
    },
    search() {
      return [{ memoryId: "portable", similarity: 0.999 }];
    },
  };
  const result = await reader(projection).read("the", NOW, ACTIVE);
  assert(result);
  assert.deepEqual(result.memories, []);
});

test("projection rebuild is bound to exact canonical Memory source digest", async () => {
  const projection = new SqliteMoteMemoryVectorProjection(":memory:");
  const state = {
    read() {
      return {
        memoryEvents,
        governanceEvents,
      };
    },
  };
  try {
    const rebuilt = await rebuildMoteMemoryVectorProjection({
      state,
      provider: fakeProvider(),
      projection,
      now: () => new Date(NOW),
    });
    assert.equal(rebuilt.itemCount, 2);
    assert.equal(
      projection.status({
        expectedContract: contract,
        sourceDigest: rebuilt.sourceDigest,
      }).state,
      "ready",
    );

    const changedMemory = foldMoteMemoryEvents([
      ...memoryEvents,
      {
        schemaVersion: 1,
        eventId: "revise-portable",
        occurredAt: "2026-12-02T00:00:00.000Z",
        event: {
          type: "memory_revised",
          memoryId: "portable",
          revisionId: "revision-portable",
          revisionKind: "correction",
          content: "Changed portable context wording.",
          scope: { kind: "project", id: "mote" },
          visibility: { kind: "shared" },
          evidence: {
            kind: "owner_statement",
            source: { kind: "manual_entry", entryId: "manual-revision" },
          },
        },
      } satisfies MoteMemoryEventEnvelope,
    ]);
    const changed = buildMoteMemoryVectorSource({
      memory: changedMemory,
      governance: foldMoteMemoryGovernance(governanceEvents),
    });
    const status = projection.status({
      expectedContract: contract,
      sourceDigest: changed.sourceDigest,
    });
    assert.equal(status.state, "stale");
    if (status.state === "stale") {
      assert.equal(status.reason, "source_changed");
    }
  } finally {
    projection.close();
  }
});
