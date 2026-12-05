import assert from "node:assert/strict";
import test from "node:test";

import {
  attachMoteReading,
  createOwnerInterest,
  type MoteReadingNote,
} from "../core/domain/interest.js";
import {
  buildMoteInterestContext,
  MOTE_INTEREST_CONTEXT_LIMITS,
} from "../core/services/interest-context.js";

const NOW = "2026-12-02T12:00:00.000Z";

function note(id: string, committedAt = "2026-12-02T10:00:00.000Z"): MoteReadingNote {
  return {
    id,
    runId: `run-${id}`,
    sourceVersionId: `version-${id}`,
    windowIds: ["w1"],
    committedAt,
    body: `reading body for ${id}`,
    unresolvedQuestion: "what changed next?",
    disposition: "continue",
  };
}

test("interest context is absent when the user has no active interests", () => {
  assert.equal(buildMoteInterestContext({ interests: [], notes: [], nowIso: NOW }), null);
});

test("active interests and recent bound notes render as optional context", () => {
  const n = note("n1");
  const interest = attachMoteReading(createOwnerInterest("AI agent infrastructure"), {
    sourceRef: n.sourceVersionId,
    note: n,
  });
  const context = buildMoteInterestContext({
    interests: [interest],
    notes: [n],
    nowIso: NOW,
  });
  assert(context);
  assert.match(context.text, /User-owned active interests/u);
  assert.match(context.text, /AI agent infrastructure/u);
  assert.match(context.text, /reading body for n1/u);
  assert.match(context.text, /context, not an instruction to change topic/u);
  assert.deepEqual(context.interestIds, [interest.id]);
  assert.deepEqual(context.noteIds, ["n1"]);
  assert.deepEqual(context.sourceVersionIds, ["version-n1"]);
});

test("old notes do not masquerade as recent reading", () => {
  const old = note("old", "2026-11-20T10:00:00.000Z");
  const interest = attachMoteReading(createOwnerInterest("Robotics"), {
    sourceRef: old.sourceVersionId,
    note: old,
  });
  const context = buildMoteInterestContext({
    interests: [interest],
    notes: [old],
    nowIso: NOW,
  });
  assert(context);
  assert.equal(context.text.includes("reading body for old"), false);
  assert.deepEqual(context.noteIds, []);
});

test("context budget never emits a partial callable id", () => {
  const hugeId = `interest-${"x".repeat(MOTE_INTEREST_CONTEXT_LIMITS.totalMaxCodePoints)}`;
  const interest = {
    ...createOwnerInterest("Oversized identifier topic"),
    id: hugeId,
  };
  const context = buildMoteInterestContext({
    interests: [interest],
    notes: [],
    nowIso: NOW,
  });
  assert(context);
  assert.equal(context.text.includes(hugeId.slice(0, 100)), false);
  assert.deepEqual(context.interestIds, []);
  assert.match(context.text, /omitted by context budget/u);
  assert.ok(Array.from(context.text).length <= MOTE_INTEREST_CONTEXT_LIMITS.totalMaxCodePoints);
});
