import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { MoteExplorer } from "../adapters/discovery/explorer.js";
import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";

test("contextual genesis creates at most one bounded agent Interest and preserves origin", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-genesis-"));
  const store = new SqliteMoteInterestStore(join(root, "interests.sqlite"));
  let calls = 0;
  let received: unknown;
  const explorer = new MoteExplorer(store, "arti");
  try {
    const first = await explorer.genesisWake(async (_instruction, data) => {
      calls += 1;
      received = data;
      return { decision: "CREATE_INTEREST", topic: "bounded Finch typography", nextQuestion: "What should change next?" };
    }, {
      summary: "Recent bounded context identifiers only.",
      recentMemoryIds: ["memory-1"],
      recentEpisodeIds: ["episode-1"],
      recentActivityIds: ["activity-1"],
    });
    if (typeof first === "string") throw new Error("expected genesis create result");
    assert.equal(first.decision, "CREATE_INTEREST");
    assert.equal(calls, 1);
    assert.deepEqual(store.readInterests()[0]?.origin, { kind: "agent_chosen", agentId: "arti" });
    assert.equal((received as { context: { summary: string } }).context.summary, "Recent bounded context identifiers only.");

    const second = await explorer.genesisWake(async () => {
      calls += 1;
      return { decision: "NO_ACTION" };
    }, { summary: "same bounded context" });
    assert.deepEqual(second, { decision: "NO_ACTION" });
    assert.equal(calls, 2);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("genesis NO_ACTION is durably cooled down and duplicate owner topic creates nothing", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-genesis-cooldown-"));
  const store = new SqliteMoteInterestStore(join(root, "interests.sqlite"));
  let calls = 0;
  const explorer = new MoteExplorer(store, "arti");
  try {
    const first = await explorer.genesisWake(async () => {
      calls += 1;
      return { decision: "NO_ACTION" };
    }, { summary: "bounded" });
    assert.deepEqual(first, { decision: "NO_ACTION" });
    const second = await explorer.genesisWake(async () => {
      calls += 1;
      return { decision: "CREATE_INTEREST", topic: "should not run" };
    }, { summary: "bounded" });
    assert.deepEqual(second, { decision: "NO_ACTION", reason: "genesis_cooldown" });
    assert.equal(calls, 1);

    const owner = createOwnerInterest("Bird migration");
    assert.equal(store.append([{
      schemaVersion: 1,
      eventId: "owner-interest-genesis",
      occurredAt: "2026-12-05T00:00:00.000Z",
      event: { type: "interest_created", interestId: owner.id, topic: owner.topic, origin: owner.origin },
    }]).status, "appended");
    assert.equal(store.readInterests().some((entry) => entry.origin.kind === "agent_chosen"), false);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
