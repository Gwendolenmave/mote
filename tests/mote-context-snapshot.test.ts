import assert from "node:assert/strict";
import test from "node:test";

import {
  readMoteContext,
  type MoteContextSources,
} from "../core/services/mote-context-snapshot.js";

const NOW = "2026-12-02T12:00:00.000Z";

function sources(): MoteContextSources {
  return {
    memory: {
      read() {
        return {
          priors: [{ key: "identity", version: 3, body: "portable identity" }],
          fragments: [{ id: "frag-1", body: "recent fragment" }],
          memories: [
            {
              id: "mem-project",
              title: "preferred answer style",
              body: "concise and concrete",
              scope: { kind: "project" as const },
              confidence: "explicit",
              sourcePointer: "turn:1",
            },
            {
              id: "mem-domain",
              title: "bounded domain context",
              body: "historical scoped material",
              scope: { kind: "domain" as const, id: "course:controls" },
              confidence: "explicit",
              sourcePointer: "turn:2",
            },
          ],
        };
      },
    },
    current: {
      read() {
        return [{
          id: "current-1",
          value: "building Mote for a hackathon",
          sourceMessageId: "msg-1",
          sourceTurnId: "turn-1",
          validFrom: "2026-12-01T00:00:00.000Z",
          validUntil: "2026-12-07T00:00:00.000Z",
          supersedes: null,
          revision: 2,
        }];
      },
    },
    interests: {
      read() {
        return [
          {
            id: "owner",
            topic: "AI agent infrastructure",
            origin: { kind: "owner_defined" as const },
            status: "active" as const,
            sourceRefs: ["source-1"],
            noteRefs: ["note-1"],
            nextQuestion: "what changed?",
          },
          {
            id: "agent",
            topic: "portable context standards",
            origin: { kind: "agent_chosen" as const, agentId: "model-a" },
            status: "active" as const,
            sourceRefs: [],
            noteRefs: [],
          },
          {
            id: "paused",
            topic: "paused topic",
            origin: { kind: "owner_defined" as const },
            status: "paused" as const,
            sourceRefs: [],
            noteRefs: [],
          },
        ];
      },
    },
  };
}

test("Mote context snapshot exposes portable user-owned context", async () => {
  const snapshot = await readMoteContext(
    { query: "  agent infra  ", nowIso: NOW },
    sources(),
  );

  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.query, "agent infra");
  assert.equal(snapshot.asOf, NOW);
  assert.equal(snapshot.memory.status, "ok");
  assert.deepEqual(snapshot.memory.memories[0]?.scope, { kind: "project" });
  assert.deepEqual(snapshot.memory.memories[1]?.scope, {
    kind: "domain",
    id: "course:controls",
  });
  assert.equal(snapshot.memory.memories[0]?.sourcePointer, "turn:1");
  assert.deepEqual(snapshot.current.records[0], {
    id: "current-1",
    value: "building Mote for a hackathon",
    validFrom: "2026-12-01T00:00:00.000Z",
    validUntil: "2026-12-07T00:00:00.000Z",
    sourceMessageId: "msg-1",
    sourceTurnId: "turn-1",
    supersedes: null,
    revision: 2,
  });
  assert.equal(snapshot.interests.records.length, 2, "inactive interests are not ambient context");
  assert.deepEqual(snapshot.interests.records[0]?.origin, { kind: "owner_defined" });
  assert.deepEqual(snapshot.interests.records[1]?.origin, {
    kind: "agent_chosen",
    agentId: "model-a",
  });
});

test("missing sources are explicit rather than fabricated", async () => {
  const snapshot = await readMoteContext(
    { query: "anything", nowIso: NOW },
    {},
  );
  assert.equal(snapshot.memory.status, "unavailable");
  assert.equal(snapshot.current.status, "unavailable");
  assert.equal(snapshot.interests.status, "unavailable");
  assert.deepEqual(snapshot.memory.memories, []);
  assert.deepEqual(snapshot.current.records, []);
  assert.deepEqual(snapshot.interests.records, []);
});

test("source failures degrade independently and do not erase healthy context", async () => {
  const snapshot = await readMoteContext(
    { query: "anything", nowIso: NOW },
    {
      memory: { read() { throw new Error("fixture"); } },
      current: { read() { throw new Error("fixture"); } },
      interests: {
        read() {
          return [{
            id: "owner",
            topic: "AI agent infrastructure",
            origin: { kind: "owner_defined" as const },
            status: "active" as const,
            sourceRefs: [],
            noteRefs: [],
          }];
        },
      },
    },
  );

  assert.equal(snapshot.memory.status, "degraded");
  assert.equal(snapshot.current.status, "degraded");
  assert.equal(snapshot.interests.status, "ok");
  assert.equal(snapshot.interests.records.length, 1);
});
