import assert from "node:assert/strict";
import test from "node:test";

import {
  attachMoteReading,
  createAgentInterest,
  createOwnerInterest,
  deriveMoteInterestId,
  transitionMoteInterest,
  validateMoteReadingNote,
} from "../core/domain/interest.js";

test("owner-defined interest identity is stable and distinct from agent-chosen identity", () => {
  const owner = createOwnerInterest("AI agent infrastructure");
  const ownerAgain = createOwnerInterest("  AI   agent infrastructure  ");
  const agent = createAgentInterest("AI agent infrastructure", "agent-a");

  assert.equal(owner.id, ownerAgain.id);
  assert.notEqual(owner.id, agent.id);
  assert.equal(
    owner.id,
    deriveMoteInterestId("AI agent infrastructure", { kind: "owner_defined" }),
  );
});

test("interest lifecycle allows pause/resume but abandonment is terminal", () => {
  const owner = createOwnerInterest("Robotics");
  const paused = transitionMoteInterest(owner, "paused");
  assert.equal(paused.status, "paused");
  const resumed = transitionMoteInterest(paused, "active");
  assert.equal(resumed.status, "active");
  const abandoned = transitionMoteInterest(resumed, "abandoned");
  assert.equal(abandoned.status, "abandoned");
  assert.throws(
    () => transitionMoteInterest(abandoned, "active"),
    /mote_interest_abandoned_terminal/u,
  );
});

test("reading notes must be bound to evidence actually presented", () => {
  const note = {
    id: "note-1",
    runId: "run-1",
    sourceVersionId: "version-1",
    windowIds: ["w1"],
    committedAt: "2026-12-02T00:00:00Z",
    body: "A relevant source observation.",
    unresolvedQuestion: "What changed next?",
    disposition: "continue" as const,
  };
  const valid = validateMoteReadingNote(note, [{
    runId: "run-1",
    sourceVersionId: "version-1",
    windowIds: ["w1", "w2"],
  }]);
  assert.equal(valid.committedAt, "2026-12-02T00:00:00.000Z");

  assert.throws(
    () => validateMoteReadingNote(
      { ...note, windowIds: ["w3"] },
      [{ runId: "run-1", sourceVersionId: "version-1", windowIds: ["w1"] }],
    ),
    /mote_reading_note_undelivered_window/u,
  );
});

test("attaching a reading updates evidence refs and next question without duplicating refs", () => {
  const interest = createOwnerInterest("AI agent infrastructure");
  const note = {
    id: "note-1",
    runId: "run-1",
    sourceVersionId: "version-1",
    windowIds: ["w1"],
    committedAt: "2026-12-02T00:00:00.000Z",
    body: "A relevant source observation.",
    unresolvedQuestion: "What changed next?",
    disposition: "continue" as const,
  };
  const first = attachMoteReading(interest, { sourceRef: "version-1", note });
  const second = attachMoteReading(first, { sourceRef: "version-1", note });

  assert.deepEqual(second.sourceRefs, ["version-1"]);
  assert.deepEqual(second.noteRefs, ["note-1"]);
  assert.equal(second.nextQuestion, "What changed next?");
});
