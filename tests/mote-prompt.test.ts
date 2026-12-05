import assert from "node:assert/strict";
import test from "node:test";

import {
  compileMotePrompt,
  type MotePromptSet,
} from "../core/services/mote-prompt.js";

const set: MotePromptSet = {
  base: [
    { id: "identity", content: "You are Arti." },
    { id: "style", content: "Be clear and concrete." },
  ],
  modes: {
    "study-mode": { id: "study-mode", content: "Focus on learning." },
    "exam-mode": { id: "exam-mode", content: "Focus on tested scope." },
  },
};

test("base prompt is stable when no temporary mode is selected", () => {
  const first = compileMotePrompt(set);
  const second = compileMotePrompt(set, []);
  assert.equal(first.text, second.text);
  assert.equal(first.sha256, second.sha256);
  assert.deepEqual(first.blockIds, ["identity", "style"]);
});

test("temporary modes append after base in canonical set order", () => {
  const compiled = compileMotePrompt(set, ["exam-mode", "study-mode"]);
  assert.deepEqual(compiled.blockIds, [
    "identity",
    "style",
    "study-mode",
    "exam-mode",
  ]);
  assert.match(compiled.text, /Focus on learning/u);
  assert.match(compiled.text, /Focus on tested scope/u);
});

test("changing or removing a mode changes only prompt composition", () => {
  const base = compileMotePrompt(set);
  const study = compileMotePrompt(set, ["study-mode"]);
  const baseAgain = compileMotePrompt(set);

  assert.notEqual(study.sha256, base.sha256);
  assert.equal(baseAgain.sha256, base.sha256);
});

test("unknown and duplicate modes fail closed", () => {
  assert.throws(
    () => compileMotePrompt(set, ["missing"]),
    /mote_prompt_unknown_mode/u,
  );
  assert.throws(
    () => compileMotePrompt(set, ["study-mode", "study-mode"]),
    /mote_prompt_duplicate_mode/u,
  );
});
