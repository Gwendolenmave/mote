import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { loadMotePromptSetFromPersona } from "../adapters/persona/filesystem-mote-prompt-set.js";
import { compileMotePrompt } from "../core/services/mote-prompt.js";

const repoRoot = resolve(import.meta.dirname, "..", "..");

test("public Arti persona pack loads as base plus manual Mote modes", () => {
  const set = loadMotePromptSetFromPersona(join(repoRoot, "personas", "arti"));
  assert.deepEqual(set.base.map((block) => block.id), [
    "identity",
    "relationship",
    "response-style",
  ]);
  assert.deepEqual(Object.keys(set.modes), ["study-mode", "exam-mode"]);

  const base = compileMotePrompt(set);
  const exam = compileMotePrompt(set, ["exam-mode"]);
  assert.deepEqual(base.blockIds, ["identity", "relationship", "response-style"]);
  assert.deepEqual(exam.blockIds, [
    "identity",
    "relationship",
    "response-style",
    "exam-mode",
  ]);
});

test("persona loader rejects traversal outside the persona root", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-persona-"));
  try {
    writeFileSync(
      join(root, "persona.json"),
      JSON.stringify({
        schemaVersion: 1,
        base: ["../secret.md"],
        variants: [],
      }),
      "utf8",
    );
    assert.throws(
      () => loadMotePromptSetFromPersona(root),
      /mote_persona_path_invalid/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("persona loader rejects non-manual mode policy on the public Mote path", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-persona-"));
  try {
    mkdirSync(join(root, "base"), { recursive: true });
    mkdirSync(join(root, "modes"), { recursive: true });
    writeFileSync(join(root, "base", "identity.md"), "generic identity", "utf8");
    writeFileSync(join(root, "modes", "focus.md"), "focus", "utf8");
    writeFileSync(
      join(root, "persona.json"),
      JSON.stringify({
        schemaVersion: 1,
        base: ["base/identity.md"],
        variants: [{
          id: "focus",
          path: "modes/focus.md",
          policy: "contextual",
        }],
      }),
      "utf8",
    );
    assert.throws(
      () => loadMotePromptSetFromPersona(root),
      /mote_persona_mode_policy_unsupported/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
