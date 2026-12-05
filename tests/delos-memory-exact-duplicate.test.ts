import assert from "node:assert/strict";
import test from "node:test";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";
import {
  canonicalMoteMemoryBody,
  classifyMoteExactDuplicateSet,
} from "../core/services/memory-exact-duplicate.js";

const NOW = "2026-12-02T12:00:00.000Z";

function created(
  id: string,
  text: string,
  eventId = "create-" + id,
) {
  return {
    schemaVersion: 1 as const,
    eventId,
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "memory_created" as const,
      memoryId: id,
      content: text,
      evidence: {
        kind: "owner_statement" as const,
        source: { kind: "manual_entry" as const, entryId: "manual-" + id },
      },
      scope: { kind: "global" as const },
      visibility: { kind: "shared" as const },
    },
  };
}

function confirm(id: string) {
  return {
    eventId: "confirm-" + id,
    occurredAt: "2026-12-02T00:01:00.000Z",
    actor: { kind: "owner" as const },
    event: {
      type: "owner_confirmed" as const,
      memoryId: id,
    },
  };
}

test("canonical body identity matches Delos NFKC whitespace and case semantics", () => {
  assert.equal(
    canonicalMoteMemoryBody("  Ｍｏｔｅ\n  Uses   Teal  "),
    canonicalMoteMemoryBody("mote uses teal"),
  );
});

test("confirmed current exact duplicate returns existing authority with zero new writes", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(
      store.appendJoint(
        [created("memory-a", "Project Finch uses teal.")],
        [confirm("memory-a")],
      ).status,
      "appended",
    );
    const before = store.read();

    const outcome = store.appendNewMemoryGuarded(
      created("memory-b", "  project   finch uses TEAL.  "),
      [confirm("memory-b")],
      NOW,
    );

    assert.deepEqual(outcome, {
      status: "duplicate",
      memoryId: "memory-a",
    });
    assert.deepEqual(store.read(), before);
  } finally {
    store.close();
  }
});

test("candidate exact duplicate fails closed to owner review", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(
      store.appendMemory([created("memory-candidate", "Keep this exact note.")]).status,
      "appended",
    );

    const outcome = store.appendNewMemoryGuarded(
      created("memory-new", "keep this exact note."),
      [confirm("memory-new")],
      NOW,
    );

    assert.deepEqual(outcome, {
      status: "owner_review",
      memoryIds: ["memory-candidate"],
      reason: "candidate_exact_duplicate",
    });
    assert.equal(store.read().memoryEvents.length, 1);
  } finally {
    store.close();
  }
});

test("expired confirmed authority allows a fresh exact memory", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(
      store.appendJoint(
        [created("memory-expired", "The old exact statement.")],
        [
          confirm("memory-expired"),
          {
            eventId: "expiry-memory-expired",
            occurredAt: "2026-12-02T00:02:00.000Z",
            actor: { kind: "system" as const },
            event: {
              type: "expiry_set" as const,
              memoryId: "memory-expired",
              expiresAt: "2026-12-02T11:00:00.000Z",
            },
          },
        ],
      ).status,
      "appended",
    );

    const outcome = store.appendNewMemoryGuarded(
      created("memory-fresh", "the old exact statement."),
      [confirm("memory-fresh")],
      NOW,
    );

    assert.equal(outcome.status, "appended");
    assert.equal(store.read().memoryEvents.length, 2);
  } finally {
    store.close();
  }
});

test("owner seal remains an exact-duplicate veto even after expiry", () => {
  const store = new SqliteMoteMemoryStore(":memory:");
  try {
    assert.equal(
      store.appendJoint(
        [created("memory-sealed", "Do not silently replace this.")],
        [
          confirm("memory-sealed"),
          {
            eventId: "expiry-memory-sealed",
            occurredAt: "2026-12-02T00:02:00.000Z",
            actor: { kind: "system" as const },
            event: {
              type: "expiry_set" as const,
              memoryId: "memory-sealed",
              expiresAt: "2026-12-02T11:00:00.000Z",
            },
          },
          {
            eventId: "seal-memory-sealed",
            occurredAt: "2026-12-02T00:03:00.000Z",
            actor: { kind: "owner" as const },
            event: {
              type: "sealed" as const,
              memoryId: "memory-sealed",
            },
          },
        ],
      ).status,
      "appended",
    );

    const outcome = store.appendNewMemoryGuarded(
      created("memory-new", "do not silently replace this."),
      [confirm("memory-new")],
      NOW,
    );

    assert.deepEqual(outcome, {
      status: "owner_review",
      memoryIds: ["memory-sealed"],
      reason: "sealed_exact_duplicate",
    });
  } finally {
    store.close();
  }
});

test("review reason precedence is stable across a complete exact-match set", () => {
  assert.deepEqual(
    classifyMoteExactDuplicateSet(
      [
        {
          memoryId: "candidate",
          approvalState: "candidate",
          sealState: "unsealed",
          retrieval: "enabled",
          expiresAt: null,
        },
        {
          memoryId: "disabled",
          approvalState: "owner_confirmed",
          sealState: "unsealed",
          retrieval: "disabled",
          expiresAt: null,
        },
        {
          memoryId: "sealed",
          approvalState: "owner_confirmed",
          sealState: "sealed",
          retrieval: "enabled",
          expiresAt: null,
        },
      ],
      NOW,
    ),
    {
      status: "owner_review",
      memoryIds: ["candidate", "disabled", "sealed"],
      reason: "sealed_exact_duplicate",
    },
  );
});
