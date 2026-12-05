import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";
import { foldMoteMemoryEvents } from "../core/domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../core/domain/memory-governance.js";
import { buildMoteMemoryView } from "../core/services/memory-view.js";

const ownerMain = resolve(
  import.meta.dirname,
  "..",
  "adapters",
  "runtime",
  "mote",
  "owner-main.js",
);

function runOwner(vault: string, args: readonly string[]) {
  return spawnSync(
    process.execPath,
    [ownerMain, "--vault", vault, ...args],
    { encoding: "utf8" },
  );
}

test("owner identity command binds aliases to current content and a later revision invalidates them", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-owner-identity-"));
  const memoryPath = join(root, "memory.sqlite");
  const memoryId = "memory-owner-identity";

  let store = new SqliteMoteMemoryStore(memoryPath);
  try {
    const outcome = store.appendJoint(
      [{
        schemaVersion: 1,
        eventId: "create-owner-identity",
        occurredAt: "2026-12-02T00:00:00.000Z",
        event: {
          type: "memory_created",
          memoryId,
          content: "Project Nightingale is also called Bluebird.",
          evidence: {
            kind: "owner_statement",
            source: {
              kind: "manual_entry",
              entryId: "manual-owner-identity",
            },
          },
          scope: { kind: "global" },
          visibility: { kind: "shared" },
        },
      }],
      [{
        eventId: "confirm-owner-identity",
        occurredAt: "2026-12-02T00:00:01.000Z",
        actor: { kind: "owner" },
        event: {
          type: "owner_confirmed",
          memoryId,
        },
      }],
    );
    assert.equal(outcome.status, "appended");
  } finally {
    store.close();
  }

  try {
    const identity = runOwner(root, [
      "identity",
      memoryId,
      "Project Nightingale",
      "Bluebird",
    ]);
    assert.equal(
      identity.status,
      0,
      identity.stderr || identity.stdout,
    );
    const receipt = JSON.parse(identity.stdout) as {
      command: string;
      memoryId: string;
      aliases: string[];
      sourceEventId: string;
    };
    assert.deepEqual(receipt, {
      command: "identity",
      memoryId,
      aliases: ["Project Nightingale", "Bluebird"],
      sourceEventId: "create-owner-identity",
    });

    store = new SqliteMoteMemoryStore(memoryPath);
    try {
      const snapshot = store.read();
      const view = buildMoteMemoryView({
        memory: foldMoteMemoryEvents(snapshot.memoryEvents),
        governance: foldMoteMemoryGovernance(snapshot.governanceEvents),
        agentId: "agent-a",
        nowIso: "2026-12-02T12:00:00.000Z",
      });
      assert.deepEqual(view.retrievable[0]?.entityIdentity, {
        aliases: ["Project Nightingale", "Bluebird"],
        sourceEventId: "create-owner-identity",
      });
    } finally {
      store.close();
    }

    const revise = runOwner(root, [
      "revise",
      memoryId,
      "Project Nightingale has a revised description.",
    ]);
    assert.equal(revise.status, 0, revise.stderr || revise.stdout);

    store = new SqliteMoteMemoryStore(memoryPath);
    try {
      const snapshot = store.read();
      const view = buildMoteMemoryView({
        memory: foldMoteMemoryEvents(snapshot.memoryEvents),
        governance: foldMoteMemoryGovernance(snapshot.governanceEvents),
        agentId: "agent-a",
        nowIso: "2026-12-02T12:00:00.000Z",
      });
      assert.equal(view.retrievable[0]?.entityIdentity, null);
    } finally {
      store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
