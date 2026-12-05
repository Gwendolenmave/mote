import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";
import { MoteLocalRuntime } from "../adapters/runtime/mote/local-runtime.js";

const personaRoot = resolve(import.meta.dirname, "..", "..", "personas", "arti");

function seedPortableMemory(path: string): void {
  const store = new SqliteMoteMemoryStore(path);
  try {
    const outcome = store.appendJoint(
      [{
        schemaVersion: 1,
        eventId: "memory-created-portability",
        occurredAt: "2026-12-02T00:00:00.000Z",
        event: {
          type: "memory_created",
          memoryId: "memory-portability",
          content: "Mote keeps the user's context portable across AI clients.",
          evidence: {
            kind: "owner_statement",
            source: { kind: "manual_entry", entryId: "demo-entry-1" },
          },
          scope: { kind: "project", id: "mote" },
          visibility: { kind: "shared" },
        },
      }],
      [
        {
          eventId: "memory-attributes-portability",
          occurredAt: "2026-12-02T00:00:01.000Z",
          actor: { kind: "owner" },
          event: {
            type: "attributes_set",
            memoryId: "memory-portability",
            title: "Context portability",
            tags: ["mote", "continuity"],
            importance: 3,
            contentClass: "standard",
            sourceBasis: "explicit",
          },
        },
        {
          eventId: "memory-confirm-portability",
          occurredAt: "2026-12-02T00:00:02.000Z",
          actor: { kind: "owner" },
          event: {
            type: "owner_confirmed",
            memoryId: "memory-portability",
          },
        },
      ],
    );
    assert.equal(outcome.status, "appended");
  } finally {
    store.close();
  }
}


function seedInterest(path: string): string {
  const interest = createOwnerInterest("AI context infrastructure");
  const store = new SqliteMoteInterestStore(path);
  try {
    const outcome = store.append([{
      schemaVersion: 1,
      eventId: "interest-created-runtime",
      occurredAt: "2026-12-02T00:00:00.000Z",
      event: {
        type: "interest_created",
        interestId: interest.id,
        topic: interest.topic,
        origin: interest.origin,
      },
    }]);
    assert.equal(outcome.status, "appended");
    return interest.id;
  } finally {
    store.close();
  }
}

test("two independent local runtimes consume the same user-owned state", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-local-runtime-"));
  const memoryDbPath = join(root, "memory.sqlite");
  const currentDbPath = join(root, "current.sqlite");
  const interestDbPath = join(root, "interests.sqlite");
  seedPortableMemory(memoryDbPath);
  const interestId = seedInterest(interestDbPath);

  const clientA = new MoteLocalRuntime({
    memoryDbPath,
    currentDbPath,
    interestDbPath,
    personaRoot,
    agentId: "client-a",
  });
  const clientB = new MoteLocalRuntime({
    memoryDbPath,
    currentDbPath,
    interestDbPath,
    personaRoot,
    agentId: "client-b",
  });

  try {
    const input = {
      query: "What does Mote keep portable across clients?",
      nowIso: "2026-12-02T12:00:00.000Z",
      activeScopes: [{ kind: "project" as const, id: "mote" }],
    };
    const [a, b] = await Promise.all([
      clientA.buildTurn(input),
      clientB.buildTurn(input),
    ]);

    assert.deepEqual(a.context, b.context);
    assert.equal(a.context.memory.status, "ok");
    assert.equal(a.context.memory.memories.length, 1);
    assert.equal(a.context.memory.memories[0]?.id, "memory-portability");
    assert.equal(a.prompt.sha256, b.prompt.sha256);
    assert.equal(a.context.interests.status, "ok");
    assert.equal(a.context.interests.records[0]?.id, interestId);
    assert.equal(a.interestContext.status, "ok");
    assert.equal(a.interestContext.value?.interestIds[0], interestId);
  } finally {
    clientA.close();
    clientB.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("closing and reopening preserves memory and interest authority", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-local-reopen-"));
  const memoryDbPath = join(root, "memory.sqlite");
  const currentDbPath = join(root, "current.sqlite");
  const interestDbPath = join(root, "interests.sqlite");
  seedPortableMemory(memoryDbPath);
  const interestId = seedInterest(interestDbPath);

  const first = new MoteLocalRuntime({
    memoryDbPath,
    currentDbPath,
    interestDbPath,
    personaRoot,
    agentId: "arti",
  });

  try {
    const before = await first.buildTurn({
      query: "Mote portable context",
      nowIso: "2026-12-02T12:00:00.000Z",
      activeScopes: [{ kind: "project", id: "mote" }],
    });
    assert.equal(before.context.memory.memories.length, 1);
    assert.equal(before.context.interests.records[0]?.id, interestId);
  } finally {
    first.close();
  }

  const reopened = new MoteLocalRuntime({
    memoryDbPath,
    currentDbPath,
    interestDbPath,
    personaRoot,
    agentId: "arti",
  });
  try {
    const after = await reopened.buildTurn({
      query: "Mote portable context",
      nowIso: "2026-12-02T12:05:00.000Z",
      activeScopes: [{ kind: "project", id: "mote" }],
      activeModes: ["study-mode"],
    });
    assert.equal(after.context.memory.memories.length, 1);
    assert.equal(after.context.interests.records[0]?.id, interestId);
    assert.ok(after.prompt.blockIds.includes("study-mode"));
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});


test("local runtimes cannot recall a different project scope by lexical match", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-local-scope-"));
  const memoryDbPath = join(root, "memory.sqlite");
  const currentDbPath = join(root, "current.sqlite");
  const interestDbPath = join(root, "interests.sqlite");
  seedPortableMemory(memoryDbPath);

  const runtime = new MoteLocalRuntime({
    memoryDbPath,
    currentDbPath,
    interestDbPath,
    personaRoot,
    agentId: "arti",
  });

  try {
    const wrongProject = await runtime.buildTurn({
      query: "What context does Mote keep portable?",
      nowIso: "2026-12-02T12:00:00.000Z",
      activeScopes: [{ kind: "project", id: "other-project" }],
    });
    assert.deepEqual(wrongProject.context.memory.memories, []);

    const correctProject = await runtime.buildTurn({
      query: "What context does Mote keep portable?",
      nowIso: "2026-12-02T12:00:00.000Z",
      activeScopes: [{ kind: "project", id: "mote" }],
    });
    assert.deepEqual(
      correctProject.context.memory.memories.map((entry) => entry.id),
      ["memory-portability"],
    );
  } finally {
    runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});
