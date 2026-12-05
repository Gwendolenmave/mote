import assert from "node:assert/strict";
import test from "node:test";

import { SqliteMoteEpisodeStore } from "../adapters/episodes/sqlite/mote-episode-store.js";
import {
  deriveMoteEpisodeId,
  foldMoteEpisodeEvents,
  type MoteEpisodeEventEnvelope,
} from "../core/domain/episode.js";
import { createMoteEpisodeContextReader } from "../core/services/episode-context.js";

const SOURCE = {
  kind: "conversation_span" as const,
  conversationId: "conversation-1",
  firstTurnId: "turn-1",
  lastTurnId: "turn-2",
  messageIds: ["message-1", "message-2"],
  sourceHash: "a".repeat(64),
};

function created(): MoteEpisodeEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: "episode-create",
    occurredAt: "2026-12-01T00:10:00.000Z",
    actor: { kind: "agent", id: "arti" },
    event: {
      type: "episode_created",
      snapshot: {
        episodeId: deriveMoteEpisodeId(SOURCE),
        title: "Finch design decision",
        summary: "The team decided the Finch maps should use teal.",
        claims: [{
          text: "Finch maps use teal.",
          evidenceRefs: ["message-2"],
        }],
        startedAt: "2026-12-01T00:00:00.000Z",
        endedAt: "2026-12-01T00:05:00.000Z",
        scope: { kind: "project", id: "finch" },
        source: SOURCE,
        provenance: {
          kind: "model_projection",
          modelIdentity: "fixture-model",
          promptSha256: "b".repeat(64),
        },
        revision: 0,
      },
    },
  };
}

test("Episode identity is deterministic and context obeys project scope", async () => {
  assert.equal(deriveMoteEpisodeId(SOURCE), deriveMoteEpisodeId(SOURCE));
  const records = foldMoteEpisodeEvents([created()]);
  const reader = createMoteEpisodeContextReader({
    readRecords: () => records,
  });

  const noScope = await reader.read({
    query: "Finch teal",
    nowIso: "2026-12-02T00:00:00.000Z",
    activeScopes: [],
  });
  assert.deepEqual(noScope.episodes, []);

  const wrongScope = await reader.read({
    query: "Finch teal",
    nowIso: "2026-12-02T00:00:00.000Z",
    activeScopes: [{ kind: "project", id: "other" }],
  });
  assert.deepEqual(wrongScope.episodes, []);

  const correct = await reader.read({
    query: "Finch teal",
    nowIso: "2026-12-02T00:00:00.000Z",
    activeScopes: [{ kind: "project", id: "finch" }],
  });
  assert.equal(correct.episodes.length, 1);
  assert.equal(correct.episodes[0]?.title, "Finch design decision");
  assert.equal(correct.episodes[0]?.authority, "projection");
});

test("owner correction becomes durable authority and later agent revision cannot overwrite it", () => {
  const initial = created();
  const episodeId = initial.event.type === "episode_created"
    ? initial.event.snapshot.episodeId
    : "unreachable";
  const corrected: MoteEpisodeEventEnvelope = {
    schemaVersion: 1,
    eventId: "episode-correct",
    occurredAt: "2026-12-01T01:00:00.000Z",
    actor: { kind: "owner" },
    event: {
      type: "episode_owner_corrected",
      snapshot: {
        ...(initial.event.type === "episode_created"
          ? structuredClone(initial.event.snapshot)
          : (() => { throw new Error("unreachable"); })()),
        summary: "The owner clarified that only printed Finch maps use teal.",
        revision: 1,
        provenance: { kind: "owner_authored" },
      },
      reason: "owner clarification",
    },
  };
  const state = foldMoteEpisodeEvents([initial, corrected]);
  assert.equal(state[0]?.authority, "owner");
  assert.equal(state[0]?.snapshot.revision, 1);

  const overwritten: MoteEpisodeEventEnvelope = {
    schemaVersion: 1,
    eventId: "episode-agent-rewrite",
    occurredAt: "2026-12-01T02:00:00.000Z",
    actor: { kind: "agent", id: "arti" },
    event: {
      type: "episode_revised",
      snapshot: {
        ...structuredClone(state[0]!.snapshot),
        episodeId,
        summary: "Agent attempted to replace the owner's correction.",
        revision: 2,
        provenance: {
          kind: "model_projection",
          modelIdentity: "fixture-model-2",
          promptSha256: "c".repeat(64),
        },
      },
      reason: "model_upgrade",
    },
  };
  assert.throws(
    () => foldMoteEpisodeEvents([initial, corrected, overwritten]),
    /owner_override_protected/u,
  );
});

test("SQLite Episode authority is exact-replay idempotent and payload conflicts fail closed", () => {
  const store = new SqliteMoteEpisodeStore(":memory:");
  try {
    const event = created();
    assert.equal(store.append([event]).status, "appended");
    assert.equal(store.append([event]).status, "already_appended");

    const changed = {
      ...event,
      event: event.event.type === "episode_created"
        ? {
            ...event.event,
            snapshot: {
              ...event.event.snapshot,
              summary: "Changed under the same event id.",
            },
          }
        : event.event,
    } satisfies MoteEpisodeEventEnvelope;
    const outcome = store.append([changed]);
    assert.equal(outcome.status, "rejected");
    if (outcome.status === "rejected") {
      assert.match(
        outcome.issues.map((issue) => issue.message).join("\n"),
        /payload_conflict/u,
      );
    }
  } finally {
    store.close();
  }
});
