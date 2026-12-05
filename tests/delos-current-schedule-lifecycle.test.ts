import assert from "node:assert/strict";
import test from "node:test";

import {
  foldMoteCurrentStateEvents,
  listActiveMoteCurrentState,
  type MoteCurrentStateEventEnvelope,
} from "../core/domain/current-state.js";

function source(id: string) {
  return {
    kind: "imported_record" as const,
    source: "legacy-current",
    recordId: id,
    sourceMessageId: "message-" + id,
    sourceTurnId: "turn-" + id,
  };
}

function created(
  eventId: string,
  currentId: string,
  value: string,
  validFrom: string,
  validUntil: string | null,
  supersedes?: string,
): MoteCurrentStateEventEnvelope {
  return {
    schemaVersion: 1,
    eventId,
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "current_state_created",
      currentId,
      value,
      validFrom,
      validUntil,
      source: source(currentId),
      ...(supersedes === undefined ? {} : { supersedes }),
    },
  };
}

function revised(
  eventId: string,
  currentId: string,
  value: string,
  validFrom: string,
  validUntil: string | null,
): MoteCurrentStateEventEnvelope {
  return {
    schemaVersion: 1,
    eventId,
    occurredAt: "2026-12-02T01:00:00.000Z",
    event: {
      type: "current_state_revised",
      currentId,
      revisionId: "revision-" + eventId,
      value,
      validFrom,
      validUntil,
      source: source(currentId),
      reason: "legacy_interval_revision",
    },
  };
}

function superseded(
  eventId: string,
  currentId: string,
): MoteCurrentStateEventEnvelope {
  return {
    schemaVersion: 1,
    eventId,
    occurredAt: "2026-12-02T01:00:02.000Z",
    event: {
      type: "current_state_superseded",
      currentId,
      reason: "schedule_replaced_or_cancelled",
    },
  };
}

test("future transition keeps predecessor active until the exact boundary", () => {
  const stream: MoteCurrentStateEventEnvelope[] = [
    created(
      "create-before",
      "before",
      "Current arrangement",
      "2026-12-02T00:00:00.000Z",
      null,
    ),
    revised(
      "close-before",
      "before",
      "Current arrangement",
      "2026-12-02T00:00:00.000Z",
      "2026-12-03T00:00:00.000Z",
    ),
    created(
      "create-after",
      "after",
      "Scheduled arrangement",
      "2026-12-03T00:00:00.000Z",
      null,
      "before",
    ),
  ];

  const state = foldMoteCurrentStateEvents(stream);
  assert.equal(
    state.records.find((record) => record.currentId === "before")?.lifecycle,
    "active",
  );
  assert.equal(
    state.records.find((record) => record.currentId === "after")?.lifecycle,
    "active",
  );

  assert.deepEqual(
    listActiveMoteCurrentState(
      state,
      "2026-12-02T23:59:59.999Z",
    ).map((record) => record.currentId),
    ["before"],
  );
  assert.deepEqual(
    listActiveMoteCurrentState(
      state,
      "2026-12-03T00:00:00.000Z",
    ).map((record) => record.currentId),
    ["after"],
  );
});

test("cancelling a pending transition restores predecessor interval and retires successor", () => {
  const stream: MoteCurrentStateEventEnvelope[] = [
    created(
      "create-before",
      "before",
      "Current arrangement",
      "2026-12-02T00:00:00.000Z",
      null,
    ),
    revised(
      "close-before",
      "before",
      "Current arrangement",
      "2026-12-02T00:00:00.000Z",
      "2026-12-03T00:00:00.000Z",
    ),
    created(
      "create-after",
      "after",
      "Scheduled arrangement",
      "2026-12-03T00:00:00.000Z",
      null,
      "before",
    ),
    revised(
      "restore-before",
      "before",
      "Current arrangement",
      "2026-12-02T00:00:00.000Z",
      null,
    ),
    superseded("cancel-after", "after"),
  ];

  const state = foldMoteCurrentStateEvents(stream);
  assert.equal(
    state.records.find((record) => record.currentId === "after")?.lifecycle,
    "superseded",
  );
  assert.equal(
    state.records.find((record) => record.currentId === "before")?.validUntil,
    null,
  );
  assert.deepEqual(
    listActiveMoteCurrentState(
      state,
      "2026-12-04T00:00:00.000Z",
    ).map((record) => record.currentId),
    ["before"],
  );
});

test("replacing a pending transition retires the old successor without an early cutover", () => {
  const stream: MoteCurrentStateEventEnvelope[] = [
    created(
      "create-before",
      "before",
      "Current arrangement",
      "2026-12-02T00:00:00.000Z",
      null,
    ),
    revised(
      "close-before-first",
      "before",
      "Current arrangement",
      "2026-12-02T00:00:00.000Z",
      "2026-12-03T00:00:00.000Z",
    ),
    created(
      "create-first-after",
      "first-after",
      "First scheduled arrangement",
      "2026-12-03T00:00:00.000Z",
      null,
      "before",
    ),
    revised(
      "move-boundary",
      "before",
      "Current arrangement",
      "2026-12-02T00:00:00.000Z",
      "2026-12-04T00:00:00.000Z",
    ),
    superseded("retire-first-after", "first-after"),
    created(
      "create-second-after",
      "second-after",
      "Replacement scheduled arrangement",
      "2026-12-04T00:00:00.000Z",
      null,
      "before",
    ),
  ];

  const state = foldMoteCurrentStateEvents(stream);
  assert.deepEqual(
    listActiveMoteCurrentState(
      state,
      "2026-12-03T12:00:00.000Z",
    ).map((record) => record.currentId),
    ["before"],
  );
  assert.deepEqual(
    listActiveMoteCurrentState(
      state,
      "2026-12-04T00:00:00.000Z",
    ).map((record) => record.currentId),
    ["second-after"],
  );
  assert.equal(
    state.records.find((record) => record.currentId === "first-after")?.lifecycle,
    "superseded",
  );
});
