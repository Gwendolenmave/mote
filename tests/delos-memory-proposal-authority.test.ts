import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { MoteLocalRuntime } from "../adapters/runtime/mote/local-runtime.js";

const personaRoot = resolve(import.meta.dirname, "..", "..", "personas", "arti");

function runtime(root: string): MoteLocalRuntime {
  return new MoteLocalRuntime({
    memoryDbPath: join(root, "memory.sqlite"),
    currentDbPath: join(root, "current.sqlite"),
    interestDbPath: join(root, "interests.sqlite"),
    personaRoot,
    agentId: "client-a",
  });
}

test("a second agent proposal for the same pending fact becomes owner review, not another candidate", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-proposal-candidate-"));
  const mote = runtime(root);
  try {
    const first = mote.proposeMemory("Project Finch uses teal.");
    assert.equal(first.status, "pending");

    const second = mote.proposeMemory("  project   finch uses TEAL.  ");
    assert.equal(second.status, "owner_review");
    if (second.status === "owner_review") {
      assert.equal(second.reason, "candidate_exact_duplicate");
      assert.equal(second.memoryIds.length, 1);
      if (first.status === "pending") {
        assert.deepEqual(second.memoryIds, [first.memoryId]);
      }
    }

    assert.equal(
      mote.memoryStore.read().memoryEvents.length,
      1,
      "the second proposal must not create a second candidate",
    );
  } finally {
    mote.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("an agent proposal matching an approved memory resolves to the existing authority", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-proposal-approved-"));
  const mote = runtime(root);
  try {
    const first = mote.proposeMemory("Project Finch uses teal.");
    assert.equal(first.status, "pending");
    if (first.status !== "pending") return;

    assert.equal(
      mote.memoryStore.appendGovernance([{
        eventId: "owner-confirm-proposal",
        occurredAt: "2026-12-02T12:00:00.000Z",
        actor: { kind: "owner" },
        event: {
          type: "owner_confirmed",
          memoryId: first.memoryId,
        },
      }]).status,
      "appended",
    );

    const second = mote.proposeMemory("project finch uses teal.");
    assert.deepEqual(second, {
      status: "duplicate",
      memoryId: first.memoryId,
    });
    assert.equal(mote.memoryStore.read().memoryEvents.length, 1);
  } finally {
    mote.close();
    rmSync(root, { recursive: true, force: true });
  }
});
