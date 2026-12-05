import assert from "node:assert/strict";
import test from "node:test";

import {
  delosAgoraPayloadHash,
  importDelosAgoraMigration,
  projectDelosAgoraMigration,
  type DelosAgoraMigrationOptions,
} from "../adapters/migration/delos-agora.js";
import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";

const options: DelosAgoraMigrationOptions = {
  legacyAgentId: "legacy-reader",
  ownerDefinedLabel: "owner-defined-v1",
  agentChosenLabel: "agent-chosen-v1",
  conversationLinkLabel: "conversation-link-v1",
};

const audit = {
  sourceRepository: "example/delos",
  sourceVersion: "frozen-agora-fixture",
  importedAt: "2026-12-02T12:00:00.000Z",
} as const;

function commit(input: {
  operationId: string;
  committedAt: string;
  interests: readonly unknown[];
  worldItems?: readonly unknown[];
  presentedEvidence?: readonly unknown[];
  readingNote?: unknown;
}) {
  const payload = {
    operationId: input.operationId,
    committedAt: input.committedAt,
    worldItems: input.worldItems ?? [],
    presentedEvidence: input.presentedEvidence ?? [],
    interests: input.interests,
    ...(input.readingNote === undefined
      ? {}
      : { readingNote: input.readingNote }),
  };
  return {
    schemaVersion: 1,
    payloadHash: delosAgoraPayloadHash(payload),
    ...payload,
  };
}

const legacyInterest = {
  id: "legacy-interest-1",
  topic: "portable context",
  origin: { kind: "external", label: "owner-defined-v1" },
  status: "active",
  sourceRefs: [],
  noteRefs: [],
  nextQuestion: "How should clients share context?",
};

const firstCommit = commit({
  operationId: "op-001",
  committedAt: "2026-12-01T00:00:00.000Z",
  interests: [legacyInterest],
});

const note = {
  id: "legacy-note-1",
  runId: "legacy-run-1",
  sourceVersionId: "sv_example_1",
  windowIds: ["sv_example_1:0-100"],
  committedAt: "2026-12-01T01:00:00.000Z",
  body: "Portable context should remain user-owned.",
  unresolvedQuestion: "How should revocation cross clients?",
  disposition: "pause",
};

const secondCommit = commit({
  operationId: "op-002",
  committedAt: "2026-12-01T01:00:00.000Z",
  worldItems: [{
    sourceId: "url:example",
    versionId: "sv_example_1",
    originalUrl: "https://example.test/context",
    title: "Context",
    state: "fetched",
    materialState: "body_available",
    finalUrl: "https://example.test/context",
    fetchedAt: "2026-12-01T00:59:00.000Z",
    contentHash: "hash",
    extractorVersion: "plain-html-v1",
    windows: [{
      id: "sv_example_1:0-100",
      start: 0,
      end: 100,
      text: "Portable context should remain user-owned.",
    }],
  }],
  presentedEvidence: [{
    runId: "legacy-run-1",
    sourceVersionId: "sv_example_1",
    windowIds: ["sv_example_1:0-100"],
  }],
  readingNote: note,
  interests: [{
    ...legacyInterest,
    status: "paused",
    sourceRefs: ["https://example.test/context"],
    noteRefs: ["legacy-note-1"],
    nextQuestion: "How should revocation cross clients?",
  }],
});

test("Agora snapshot commits reconstruct create, evidence-bound reading and pause lifecycle", () => {
  const projected = projectDelosAgoraMigration({
    commits: [firstCommit, secondCommit],
    options,
    audit,
  });

  const expectedInterest = createOwnerInterest(
    "portable context",
    "How should clients share context?",
  );
  assert.equal(projected.receipt.sourceRepository, "example/delos");
  assert.equal(projected.receipt.sourceVersion, "frozen-agora-fixture");
  assert.equal(projected.receipt.importedAt, "2026-12-02T12:00:00.000Z");
  assert.equal(
    projected.receipt.interestIdMap["legacy-interest-1"],
    expectedInterest.id,
  );
  assert.equal(
    projected.receipt.noteIdMap["legacy-note-1"],
    "legacy-note-1",
  );
  assert.deepEqual(projected.receipt.skipped, []);
  assert.deepEqual(
    projected.events.map((event) => event.event.type),
    ["interest_created", "reading_attached", "interest_status_changed"],
  );

  const reading = projected.events.find(
    (event) => event.event.type === "reading_attached",
  );
  assert(reading);
  if (reading.event.type === "reading_attached") {
    assert.equal(reading.event.sourceRef, "https://example.test/context");
    assert.equal(reading.event.note.id, "legacy-note-1");
    assert.equal(reading.event.note.sourceVersionId, "sv_example_1");
    assert.deepEqual(
      reading.event.presentedEvidence[0]?.windowIds,
      ["sv_example_1:0-100"],
    );
  }
});

test("Agora import is exact-replay idempotent and preserves paused state after restart", () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    const first = importDelosAgoraMigration({
      store,
      commits: [firstCommit, secondCommit],
      options,
      audit,
    });
    assert.equal(first.outcome.status, "appended");

    const second = importDelosAgoraMigration({
      store,
      commits: [firstCommit, secondCommit],
      options,
      audit,
    });
    assert.equal(second.outcome.status, "already_appended");
    assert.equal(second.receipt.sourceSha256, first.receipt.sourceSha256);

    const interests = store.readInterests();
    assert.equal(interests.length, 1);
    assert.equal(interests[0]?.status, "paused");
    assert.deepEqual(interests[0]?.noteRefs, ["legacy-note-1"]);
    assert.deepEqual(
      interests[0]?.sourceRefs,
      ["https://example.test/context"],
    );
    assert.equal(store.readNotes()[0]?.body, note.body);
  } finally {
    store.close();
  }
});

test("abandoned legacy interest cannot be revived by a later snapshot", () => {
  const abandoned = commit({
    operationId: "op-003",
    committedAt: "2026-12-01T02:00:00.000Z",
    interests: [{
      ...legacyInterest,
      status: "abandoned",
      sourceRefs: ["https://example.test/context"],
      noteRefs: ["legacy-note-1"],
    }],
  });
  const revived = commit({
    operationId: "op-004",
    committedAt: "2026-12-01T03:00:00.000Z",
    interests: [{
      ...legacyInterest,
      status: "active",
      sourceRefs: ["https://example.test/context"],
      noteRefs: ["legacy-note-1"],
    }],
  });

  const projected = projectDelosAgoraMigration({
    commits: [firstCommit, secondCommit, abandoned, revived],
    options,
    audit,
  });

  assert.ok(projected.receipt.skipped.some(
    (entry) =>
      entry.operationId === "op-004" &&
      entry.reason === "legacy_abandoned_interest_revival_blocked",
  ));

  const store = new SqliteMoteInterestStore(":memory:");
  try {
    const result = store.append(projected.events);
    assert.equal(result.status, "appended");
    assert.equal(store.readInterests()[0]?.status, "abandoned");
  } finally {
    store.close();
  }
});

test("tampered Delos archive payload hash fails closed before projection", () => {
  const tampered = {
    ...firstCommit,
    interests: [{
      ...legacyInterest,
      topic: "tampered topic",
    }],
  };

  assert.throws(
    () => projectDelosAgoraMigration({
      commits: [tampered],
      options,
      audit,
    }),
    /delos_agora_payload_hash_mismatch/u,
  );
});

test("same imported event identity with changed authoritative payload is rejected", () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    assert.equal(
      importDelosAgoraMigration({
        store,
        commits: [firstCommit],
        options,
        audit,
      }).outcome.status,
      "appended",
    );

    const changed = commit({
      operationId: "op-001",
      committedAt: "2026-12-01T00:00:00.000Z",
      interests: [{
        ...legacyInterest,
        topic: "different portable context",
      }],
    });
    const replay = importDelosAgoraMigration({
      store,
      commits: [changed],
      options,
      audit,
    });
    assert.equal(replay.outcome.status, "rejected");
    if (replay.outcome.status === "rejected") {
      assert.match(
        replay.outcome.issues.map((issue) => issue.message).join("\n"),
        /interest_event_id_payload_conflict/u,
      );
    }
  } finally {
    store.close();
  }
});


test("reading-tangent interest is quarantined when its source note was never imported", () => {
  const dangling = commit({
    operationId: "op-dangling",
    committedAt: "2026-12-01T04:00:00.000Z",
    interests: [{
      id: "legacy-tangent-missing",
      topic: "unsupported tangent",
      origin: { kind: "reading_tangent", noteId: "missing-note" },
      status: "active",
      sourceRefs: [],
      noteRefs: [],
      nextQuestion: "Should this exist?",
    }],
  });

  const projected = projectDelosAgoraMigration({
    commits: [dangling],
    options,
    audit,
  });

  assert.equal(
    projected.receipt.interestIdMap["legacy-tangent-missing"],
    undefined,
  );
  assert.equal(
    projected.events.some(
      (event) =>
        event.event.type === "interest_created" &&
        event.event.topic === "unsupported tangent",
    ),
    false,
  );
  assert.deepEqual(projected.receipt.skipped, [{
    operationId: "op-dangling",
    kind: "interest",
    legacyId: "legacy-tangent-missing",
    reason: "legacy_reading_tangent_note_missing",
  }]);
});

test("same-commit reading tangent is admitted only after its ReadingNote qualifies", () => {
  const tangentCommit = commit({
    operationId: "op-tangent",
    committedAt: "2026-12-01T01:00:00.000Z",
    worldItems: [{
      sourceId: "url:example",
      versionId: "sv_example_1",
      originalUrl: "https://example.test/context",
      title: "Context",
      state: "fetched",
      materialState: "body_available",
      finalUrl: "https://example.test/context",
      fetchedAt: "2026-12-01T00:59:00.000Z",
      contentHash: "hash",
      extractorVersion: "plain-html-v1",
      windows: [{
        id: "sv_example_1:0-100",
        start: 0,
        end: 100,
        text: "Portable context should remain user-owned.",
      }],
    }],
    presentedEvidence: [{
      runId: "legacy-run-1",
      sourceVersionId: "sv_example_1",
      windowIds: ["sv_example_1:0-100"],
    }],
    readingNote: note,
    interests: [
      {
        ...legacyInterest,
        sourceRefs: ["https://example.test/context"],
        noteRefs: ["legacy-note-1"],
      },
      {
        id: "legacy-tangent-1",
        topic: "revocation propagation",
        origin: {
          kind: "reading_tangent",
          noteId: "legacy-note-1",
        },
        status: "active",
        sourceRefs: [],
        noteRefs: [],
        nextQuestion: "How should revocation propagate?",
      },
    ],
  });

  const projected = projectDelosAgoraMigration({
    commits: [firstCommit, tangentCommit],
    options,
    audit,
  });

  assert.deepEqual(projected.receipt.skipped, []);
  const tangent = projected.events.find(
    (event) =>
      event.event.type === "interest_created" &&
      event.event.topic === "revocation propagation",
  );
  assert(tangent);
  if (tangent.event.type === "interest_created") {
    assert.equal(tangent.event.origin.kind, "agent_chosen");
    if (tangent.event.origin.kind === "agent_chosen") {
      assert.equal(tangent.event.origin.fromNoteId, "legacy-note-1");
    }
  }
});
