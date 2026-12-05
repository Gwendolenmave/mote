import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";

test("Delos parity: NO_ACTION and failed opportunities still consume durable start budget across restart", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agora-budget-"));
  const path = join(root, "interests.sqlite");
  const interest = createOwnerInterest("Portable AI context");

  let store = new SqliteMoteInterestStore(path);
  try {
    assert.equal(store.append([{
      schemaVersion: 1,
      eventId: "interest-created",
      occurredAt: "2026-12-01T00:00:00.000Z",
      event: {
        type: "interest_created",
        interestId: interest.id,
        topic: interest.topic,
        origin: interest.origin,
      },
    }]).status, "appended");

    assert.equal(
      store.reserveRun(
        "run-no-action",
        "reader",
        interest.id,
        "2026-12-02T00:00:00.000Z",
      ),
      null,
    );
    store.advanceRun(
      "run-no-action",
      "reader",
      "reserved",
      "NO_ACTION",
      "{}",
    );
  } finally {
    store.close();
  }

  store = new SqliteMoteInterestStore(path);
  try {
    assert.equal(
      store.reserveRun(
        "run-failed-later",
        "reader",
        interest.id,
        "2026-12-02T06:00:00.000Z",
      ),
      null,
      "a second opportunity exactly six hours later is allowed",
    );

    // Simulate a crash/failure after reservation: leave this run in reserved.
  } finally {
    store.close();
  }

  store = new SqliteMoteInterestStore(path);
  try {
    assert.equal(
      store.reserveRun(
        "run-third",
        "reader",
        interest.id,
        "2026-12-02T12:00:00.000Z",
      ),
      "rolling_budget_exhausted",
      "both prior starts count even though neither produced a successful reading",
    );

    assert.equal(
      store.reserveRun(
        "run-after-window",
        "reader",
        interest.id,
        "2026-12-03T00:00:00.001Z",
      ),
      null,
      "the first start falls out of the rolling window after 24 hours",
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});


test("Delos parity: least-recently-attempted interest selection is deterministic across restart", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agora-fairness-"));
  const path = join(root, "interests.sqlite");
  const interests = [
    createOwnerInterest("Alpha topic"),
    createOwnerInterest("Beta topic"),
    createOwnerInterest("Gamma topic"),
  ].sort((left, right) => left.id.localeCompare(right.id));

  let store = new SqliteMoteInterestStore(path);
  try {
    const events = interests.map((interest, index) => ({
      schemaVersion: 1 as const,
      eventId: `interest-${index}`,
      occurredAt: `2026-11-2${index + 1}T00:00:00.000Z`,
      event: {
        type: "interest_created" as const,
        interestId: interest.id,
        topic: interest.topic,
        origin: interest.origin,
      },
    }));
    assert.equal(store.append(events).status, "appended");

    assert.equal(store.nextDiscoveryInterest(store.readInterests())?.id, interests[0]?.id);
    assert.equal(
      store.reserveRun(
        "fairness-a",
        "reader",
        interests[0]!.id,
        "2026-11-28T00:00:00.000Z",
      ),
      null,
    );
  } finally {
    store.close();
  }

  store = new SqliteMoteInterestStore(path);
  try {
    assert.equal(
      store.nextDiscoveryInterest(store.readInterests())?.id,
      interests[1]?.id,
      "an unattempted interest outranks the previously attempted one after restart",
    );
    assert.equal(
      store.reserveRun(
        "fairness-b",
        "reader",
        interests[1]!.id,
        "2026-11-29T00:00:00.000Z",
      ),
      null,
    );
  } finally {
    store.close();
  }

  store = new SqliteMoteInterestStore(path);
  try {
    assert.equal(
      store.nextDiscoveryInterest(store.readInterests())?.id,
      interests[2]?.id,
    );
    assert.equal(
      store.reserveRun(
        "fairness-c",
        "reader",
        interests[2]!.id,
        "2026-11-30T00:00:00.000Z",
      ),
      null,
    );
    assert.equal(
      store.nextDiscoveryInterest(store.readInterests())?.id,
      interests[0]?.id,
      "once all have attempts, the oldest attempt becomes eligible first",
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
