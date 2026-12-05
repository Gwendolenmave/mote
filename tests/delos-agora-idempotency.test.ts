import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";

test("Delos parity: exact reserve and phase-transition retries are idempotent across restart", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agora-idempotent-"));
  const path = join(root, "interests.sqlite");
  const interest = createOwnerInterest("Durable agent context");
  const startedAt = "2026-12-02T00:00:00.000Z";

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
      store.reserveRun("run-1", "reader", interest.id, startedAt),
      null,
    );
    assert.equal(
      store.reserveRun("run-1", "reader", interest.id, startedAt),
      null,
      "same operation id and identity is a no-op success",
    );

    store.advanceRun(
      "run-1",
      "reader",
      "reserved",
      "NO_ACTION",
      '{"reason":"nothing-new"}',
    );
    store.advanceRun(
      "run-1",
      "reader",
      "reserved",
      "NO_ACTION",
      '{"reason":"nothing-new"}',
    );
    assert.equal(store.getRun("run-1", "reader").phase, "NO_ACTION");
  } finally {
    store.close();
  }

  store = new SqliteMoteInterestStore(path);
  try {
    assert.equal(
      store.reserveRun("run-1", "reader", interest.id, startedAt),
      null,
      "restart does not turn an acknowledged-or-not reserve into a conflict",
    );
    store.advanceRun(
      "run-1",
      "reader",
      "reserved",
      "NO_ACTION",
      '{"reason":"nothing-new"}',
    );
    assert.deepEqual(store.getRun("run-1", "reader"), {
      interestId: interest.id,
      phase: "NO_ACTION",
      payload: '{"reason":"nothing-new"}',
    });
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Delos parity: reusing an operation id with different identity or payload fails closed", () => {
  const store = new SqliteMoteInterestStore(":memory:");
  const first = createOwnerInterest("First topic");
  const second = createOwnerInterest("Second topic");
  try {
    assert.equal(store.append([
      {
        schemaVersion: 1,
        eventId: "first-interest",
        occurredAt: "2026-12-01T00:00:00.000Z",
        event: {
          type: "interest_created",
          interestId: first.id,
          topic: first.topic,
          origin: first.origin,
        },
      },
      {
        schemaVersion: 1,
        eventId: "second-interest",
        occurredAt: "2026-12-01T00:00:01.000Z",
        event: {
          type: "interest_created",
          interestId: second.id,
          topic: second.topic,
          origin: second.origin,
        },
      },
    ]).status, "appended");

    assert.equal(
      store.reserveRun(
        "shared-run",
        "reader-a",
        first.id,
        "2026-12-02T00:00:00.000Z",
      ),
      null,
    );

    assert.throws(
      () => store.reserveRun(
        "shared-run",
        "reader-b",
        first.id,
        "2026-12-02T00:00:00.000Z",
      ),
      /discovery_run_id_conflict/u,
    );
    assert.throws(
      () => store.reserveRun(
        "shared-run",
        "reader-a",
        second.id,
        "2026-12-02T00:00:00.000Z",
      ),
      /discovery_run_id_conflict/u,
    );

    store.advanceRun(
      "shared-run",
      "reader-a",
      "reserved",
      "candidates",
      '{"items":[]}',
    );
    assert.throws(
      () => store.advanceRun(
        "shared-run",
        "reader-a",
        "reserved",
        "candidates",
        '{"items":[{"different":true}]}',
      ),
      /discovery_run_idempotency_conflict/u,
    );
  } finally {
    store.close();
  }
});
