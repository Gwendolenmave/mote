import assert from "node:assert/strict";
import test from "node:test";

import {
  activeMoteEntityIdentity,
  hasMoteEntityAlias,
  validMoteEntityIdentity,
} from "../core/domain/memory-entity-identity.js";
import {
  foldMoteMemoryEvents,
  type MoteMemoryEventEnvelope,
} from "../core/domain/memory-ledger.js";
import {
  foldMoteMemoryGovernance,
  validateMoteMemoryGovernanceStream,
  type MoteMemoryGovernanceEnvelope,
} from "../core/domain/memory-governance.js";
import {
  createLexicalMoteMemorySelector,
  createMoteMemoryContextReader,
} from "../core/services/memory-context-reader.js";
import { buildMoteMemoryView } from "../core/services/memory-view.js";

const NOW = "2026-12-02T12:00:00.000Z";

function created(
  id: string,
  content: string,
  scope:
    | { kind: "global" }
    | { kind: "project"; id?: string }
    | { kind: "domain"; id: string } = { kind: "global" },
): MoteMemoryEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: "create-" + id,
    occurredAt: "2026-12-01T00:00:00.000Z",
    event: {
      type: "memory_created",
      memoryId: id,
      content,
      evidence: {
        kind: "owner_statement",
        source: { kind: "manual_entry", entryId: "manual-" + id },
      },
      scope,
      visibility: { kind: "shared" },
    },
  };
}

function governed(
  id: string,
  title: string,
  entityIdentity?: {
    readonly aliases: readonly string[];
    readonly sourceEventId: string;
  },
): MoteMemoryGovernanceEnvelope[] {
  return [
    {
      eventId: "attributes-" + id,
      occurredAt: "2026-12-01T00:00:01.000Z",
      actor: { kind: "owner" },
      event: {
        type: "attributes_set",
        memoryId: id,
        title,
        tags: [],
        importance: 2,
        contentClass: "standard",
        sourceBasis: "explicit",
        ...(entityIdentity === undefined ? {} : { entityIdentity }),
      },
    },
    {
      eventId: "confirm-" + id,
      occurredAt: "2026-12-01T00:00:02.000Z",
      actor: { kind: "owner" },
      event: { type: "owner_confirmed", memoryId: id },
    },
  ];
}

test("entity identity is bounded, normalized and owner-authorized", () => {
  assert.equal(
    validMoteEntityIdentity({
      aliases: ["Project Nightingale", "Bluebird"],
      sourceEventId: "create-identity",
    }),
    true,
  );
  assert.equal(
    validMoteEntityIdentity({
      aliases: ["Bluebird", "bluebird"],
      sourceEventId: "create-identity",
    }),
    false,
    "NFC/lowercase duplicate aliases are not two identities",
  );
  assert.equal(
    validMoteEntityIdentity({
      aliases: ["A", "Bluebird"],
      sourceEventId: "create-identity",
    }),
    false,
    "aliases remain bounded to meaningful names",
  );

  const unauthorized: MoteMemoryGovernanceEnvelope[] = [{
    eventId: "attributes-unauthorized",
    occurredAt: NOW,
    actor: { kind: "agent", id: "agent-a" },
    event: {
      type: "attributes_set",
      memoryId: "memory-1",
      title: "Identity",
      tags: [],
      importance: 2,
      contentClass: "standard",
      sourceBasis: "explicit",
      entityIdentity: {
        aliases: ["Project Nightingale", "Bluebird"],
        sourceEventId: "create-memory-1",
      },
    },
  }];
  const result = validateMoteMemoryGovernanceStream(unauthorized);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(
      result.issues.map((issue) => issue.message).join("\n"),
      /entity identity requires owner authority/u,
    );
  }

  assert.equal(hasMoteEntityAlias("Bluebird migration", "Bluebird"), true);
  assert.equal(
    hasMoteEntityAlias("Bluebirdish migration", "Bluebird"),
    false,
    "substring-in-word matching must not mint an identity bridge",
  );
});

test("identity is active only for the exact current content event and expires on revision", () => {
  const initial = created(
    "identity",
    "Project Nightingale is also called Bluebird.",
  );
  const governance = foldMoteMemoryGovernance(
    governed("identity", "Project identity", {
      aliases: ["Project Nightingale", "Bluebird"],
      sourceEventId: initial.eventId,
    }),
  );

  const before = buildMoteMemoryView({
    memory: foldMoteMemoryEvents([initial]),
    governance,
    agentId: "agent-a",
    nowIso: NOW,
  });
  assert.deepEqual(before.retrievable[0]?.entityIdentity, {
    aliases: ["Project Nightingale", "Bluebird"],
    sourceEventId: initial.eventId,
  });

  const revision: MoteMemoryEventEnvelope = {
    schemaVersion: 1,
    eventId: "revise-identity",
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "memory_revised",
      memoryId: "identity",
      revisionId: "revision-identity",
      revisionKind: "correction",
      content: "Project Nightingale has a revised description.",
      evidence: {
        kind: "owner_statement",
        source: { kind: "manual_entry", entryId: "manual-revision" },
      },
      scope: { kind: "global" },
      visibility: { kind: "shared" },
    },
  };
  const after = buildMoteMemoryView({
    memory: foldMoteMemoryEvents([initial, revision]),
    governance,
    agentId: "agent-a",
    nowIso: NOW,
  });
  assert.equal(after.retrievable[0]?.contentEventId, revision.eventId);
  assert.equal(after.retrievable[0]?.entityIdentity, null);

  assert.equal(
    activeMoteEntityIdentity(
      {
        aliases: ["Project Nightingale", "Bluebird"],
        sourceEventId: initial.eventId,
      },
      revision.eventId,
    ),
    null,
  );
});

test("one verified alias can retrieve a sibling alias only inside the same unambiguous scope", async () => {
  const identity = created(
    "identity",
    "Project Nightingale is also called Bluebird.",
    { kind: "domain", id: "work" },
  );
  const sameScope = created(
    "same-scope",
    "Bluebird uses append-only storage.",
    { kind: "domain", id: "work" },
  );
  const otherScope = created(
    "other-scope",
    "Bluebird has a travel itinerary.",
    { kind: "domain", id: "travel" },
  );

  const memory = foldMoteMemoryEvents([
    identity,
    sameScope,
    otherScope,
  ]);
  const governance = foldMoteMemoryGovernance([
    ...governed("identity", "Project identity", {
      aliases: ["Project Nightingale", "Bluebird"],
      sourceEventId: identity.eventId,
    }),
    ...governed("same-scope", "Storage"),
    ...governed("other-scope", "Travel"),
  ]);

  const reader = createMoteMemoryContextReader({
    memory: () => memory,
    governance: () => governance,
    agentId: "agent-a",
    selector: createLexicalMoteMemorySelector(),
  });
  const result = await reader.read(
    "Project Nightingale",
    NOW,
    [{ kind: "domain", id: "work" }],
  );
  assert(result);

  assert.ok(
    result.memories.some((entry) => entry.id === "same-scope"),
    "sibling alias should associate within the same domain",
  );
  assert.equal(
    result.memories.some((entry) => entry.id === "other-scope"),
    false,
    "alias association must not cross semantic scope",
  );
  assert.equal(
    result.audit?.selected.find((entry) => entry.id === "same-scope")?.why,
    "entity_alias_association",
  );
});

test("ambiguous alias ownership refuses expansion while preserving direct matches", async () => {
  const first = created(
    "identity-a",
    "Bluebird is also Project Nightingale.",
    { kind: "domain", id: "work" },
  );
  const second = created(
    "identity-b",
    "Bluebird is also Project Skylark.",
    { kind: "domain", id: "work" },
  );
  const sibling = created(
    "sibling",
    "Project Nightingale has a durable context layer.",
    { kind: "domain", id: "work" },
  );

  const reader = createMoteMemoryContextReader({
    memory: () => foldMoteMemoryEvents([first, second, sibling]),
    governance: () => foldMoteMemoryGovernance([
      ...governed("identity-a", "Identity A", {
        aliases: ["Bluebird", "Project Nightingale"],
        sourceEventId: first.eventId,
      }),
      ...governed("identity-b", "Identity B", {
        aliases: ["Bluebird", "Project Skylark"],
        sourceEventId: second.eventId,
      }),
      ...governed("sibling", "Sibling"),
    ]),
    agentId: "agent-a",
    selector: createLexicalMoteMemorySelector(),
  });

  const result = await reader.read(
    "Bluebird",
    NOW,
    [{ kind: "domain", id: "work" }],
  );
  assert(result);
  assert.deepEqual(
    result.memories.map((entry) => entry.id).sort(),
    ["identity-a", "identity-b"],
    "ambiguous alias stays direct-only and cannot bridge to sibling names",
  );
});
