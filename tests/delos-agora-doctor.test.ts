import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";

function seedInterest(store: SqliteMoteInterestStore) {
  const interest = createOwnerInterest("Agent context infrastructure");
  assert.equal(store.append([{
    schemaVersion: 1,
    eventId: "doctor-interest-created",
    occurredAt: "2026-12-01T00:00:00.000Z",
    event: {
      type: "interest_created",
      interestId: interest.id,
      topic: interest.topic,
      origin: interest.origin,
    },
  }]).status, "appended");
  return interest;
}

test("Delos parity: resumable discovery phases are reported without being called corruption", () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    const interest = seedInterest(store);
    assert.equal(
      store.reserveRun(
        "doctor-run",
        "reader",
        interest.id,
        "2026-12-02T00:00:00.000Z",
      ),
      null,
    );

    let report = store.doctor();
    assert.equal(report.healthy, true);
    assert.equal(report.sqliteIntegrity, "ok");
    assert.equal(report.eventStream, "ok");
    assert.deepEqual(
      report.resumableRuns.map((run) => ({
        runId: run.runId,
        phase: run.phase,
        interestStatus: run.interestStatus,
      })),
      [{
        runId: "doctor-run",
        phase: "reserved",
        interestStatus: "active",
      }],
    );

    store.advanceRun(
      "doctor-run",
      "reader",
      "reserved",
      "candidates",
      JSON.stringify({
        feed: "https://example.org/feed",
        question: "What changed?",
        items: [],
      }),
    );

    report = store.doctor();
    assert.equal(report.healthy, true);
    assert.equal(report.resumableRuns[0]?.phase, "candidates");

    store.advanceRun(
      "doctor-run",
      "reader",
      "candidates",
      "NO_ACTION",
      JSON.stringify({ reason: "no_candidates" }),
    );

    report = store.doctor();
    assert.equal(report.healthy, true);
    assert.deepEqual(report.resumableRuns, []);
    assert.equal(report.runCounts.NO_ACTION, 1);
  } finally {
    store.close();
  }
});

test("doctor detects an impossible persisted discovery phase written outside the authority API", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agora-doctor-phase-"));
  const path = join(root, "interests.sqlite");

  const store = new SqliteMoteInterestStore(path);
  const interest = seedInterest(store);
  assert.equal(
    store.reserveRun(
      "tampered-run",
      "reader",
      interest.id,
      "2026-12-02T00:00:00.000Z",
    ),
    null,
  );
  store.close();

  const raw = new DatabaseSync(path);
  raw.prepare(
    "UPDATE mote_discovery_runs SET phase='impossible_phase' WHERE run_id=?",
  ).run("tampered-run");
  raw.close();

  const reopened = new SqliteMoteInterestStore(path);
  try {
    const report = reopened.doctor();
    assert.equal(report.healthy, false);
    assert.ok(
      report.issues.some(
        (issue) =>
          issue.code === "discovery_phase_invalid" &&
          issue.runId === "tampered-run",
      ),
    );
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("doctor detects malformed event truth instead of fabricating an empty healthy state", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agora-doctor-events-"));
  const path = join(root, "interests.sqlite");

  const store = new SqliteMoteInterestStore(path);
  seedInterest(store);
  store.close();

  const raw = new DatabaseSync(path);
  raw.prepare(
    "UPDATE mote_interest_events SET payload=? WHERE event_id=?",
  ).run("{not-json", "doctor-interest-created");
  raw.close();

  const reopened = new SqliteMoteInterestStore(path);
  try {
    const report = reopened.doctor();
    assert.equal(report.healthy, false);
    assert.equal(report.eventStream, "invalid");
    assert.ok(
      report.issues.some(
        (issue) => issue.code === "interest_event_json_invalid",
      ),
    );
    assert.equal(report.interestCount, 0);
    assert.equal(report.noteCount, 0);
  } finally {
    reopened.close();
    rmSync(root, { recursive: true, force: true });
  }
});
