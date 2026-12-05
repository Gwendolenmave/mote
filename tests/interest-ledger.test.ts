import assert from "node:assert/strict";
import test from "node:test";

import { createOwnerInterest } from "../core/domain/interest.js";
import {
  foldMoteInterestEvents,
  validateMoteInterestStream,
  type MoteInterestEventEnvelope,
} from "../core/domain/interest-ledger.js";

const interest = createOwnerInterest("AI context infrastructure");

function created(): MoteInterestEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: "interest-created-1",
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "interest_created",
      interestId: interest.id,
      topic: interest.topic,
      origin: interest.origin,
    },
  };
}

test("interest ledger preserves lifecycle and evidence-bound reading", () => {
  const state = foldMoteInterestEvents([
    created(),
    {
      schemaVersion: 1,
      eventId: "interest-paused-1",
      occurredAt: "2026-12-02T01:00:00.000Z",
      event: {
        type: "interest_status_changed",
        interestId: interest.id,
        status: "paused",
      },
    },
    {
      schemaVersion: 1,
      eventId: "interest-resumed-1",
      occurredAt: "2026-12-02T02:00:00.000Z",
      event: {
        type: "interest_status_changed",
        interestId: interest.id,
        status: "active",
      },
    },
    {
      schemaVersion: 1,
      eventId: "reading-attached-1",
      occurredAt: "2026-12-02T03:00:00.000Z",
      event: {
        type: "reading_attached",
        interestId: interest.id,
        sourceRef: "source:https://example.test/context",
        note: {
          id: "note-1",
          runId: "run-1",
          sourceVersionId: "source-v1",
          windowIds: ["window-1"],
          committedAt: "2026-12-02T03:00:00.000Z",
          body: "Portable context should remain user-owned.",
          unresolvedQuestion: "How should multiple clients share revocation?",
        },
        presentedEvidence: [{
          runId: "run-1",
          sourceVersionId: "source-v1",
          windowIds: ["window-1"],
        }],
      },
    },
  ]);

  assert.equal(state.interests.length, 1);
  assert.equal(state.interests[0]?.status, "active");
  assert.deepEqual(state.interests[0]?.noteRefs, ["note-1"]);
  assert.equal(
    state.interests[0]?.nextQuestion,
    "How should multiple clients share revocation?",
  );
  assert.equal(state.notes[0]?.id, "note-1");
});

test("abandoned interests are terminal in durable history", () => {
  const validation = validateMoteInterestStream([
    created(),
    {
      schemaVersion: 1,
      eventId: "interest-abandoned-1",
      occurredAt: "2026-12-02T01:00:00.000Z",
      event: {
        type: "interest_status_changed",
        interestId: interest.id,
        status: "abandoned",
      },
    },
    {
      schemaVersion: 1,
      eventId: "interest-illegal-reopen",
      occurredAt: "2026-12-02T02:00:00.000Z",
      event: {
        type: "interest_status_changed",
        interestId: interest.id,
        status: "active",
      },
    },
  ]);

  assert.equal(validation.ok, false);
  if (!validation.ok) {
    assert.ok(
      validation.issues.some((issue) =>
        issue.message.includes("abandoned_terminal"),
      ),
    );
  }
});

test("reading events cannot cite evidence that was not presented", () => {
  const validation = validateMoteInterestStream([
    created(),
    {
      schemaVersion: 1,
      eventId: "reading-invalid-1",
      occurredAt: "2026-12-02T01:00:00.000Z",
      event: {
        type: "reading_attached",
        interestId: interest.id,
        sourceRef: "source:missing",
        note: {
          id: "note-missing",
          runId: "run-1",
          sourceVersionId: "source-v1",
          windowIds: ["window-not-presented"],
          committedAt: "2026-12-02T01:00:00.000Z",
          body: "This must not become durable.",
        },
        presentedEvidence: [{
          runId: "run-1",
          sourceVersionId: "source-v1",
          windowIds: ["window-1"],
        }],
      },
    },
  ]);

  assert.equal(validation.ok, false);
  if (!validation.ok) {
    assert.ok(
      validation.issues.some((issue) =>
        issue.message.includes("undelivered_window"),
      ),
    );
  }
});

test("interest identity cannot be forged in persisted events", () => {
  const validation = validateMoteInterestStream([{
    ...created(),
    eventId: "interest-forged",
    event: {
      ...created().event,
      interestId: "interest-forged",
    },
  }]);

  assert.equal(validation.ok, false);
  if (!validation.ok) {
    assert.ok(
      validation.issues.some((issue) =>
        issue.message.includes("identity_mismatch"),
      ),
    );
  }
});
