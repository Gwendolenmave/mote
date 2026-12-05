import assert from "node:assert/strict";
import test from "node:test";

import {
  foldMoteCurrentStateEvents,
  listActiveMoteCurrentState,
  validateMoteCurrentStateStream,
  type MoteCurrentStateEventEnvelope,
} from "../core/domain/current-state.js";

function created(
  id = "current-1",
  supersedes?: string,
): MoteCurrentStateEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: "event-" + id,
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "current_state_created",
      currentId: id,
      value: id === "current-1"
        ? "The user is preparing a hackathon project."
        : "The user is reviewing the Mote candidate.",
      validFrom: id === "current-1"
        ? "2026-12-02T00:00:00.000Z"
        : "2026-12-02T06:00:00.000Z",
      validUntil: null,
      source: {
        kind: "conversation_message",
        conversationId: "conversation-1",
        messageId: id === "current-1" ? "message-1" : "message-2",
        turnId: id === "current-1" ? "turn-1" : "turn-2",
      },
      ...(supersedes === undefined ? {} : { supersedes }),
    },
  };
}

test("replacement relation and lifecycle supersession stay explicit and separate", () => {
  const first = created();
  const second = created("current-2", "current-1");
  const supersede: MoteCurrentStateEventEnvelope = {
    schemaVersion: 1,
    eventId: "supersede-current-1",
    occurredAt: "2026-12-02T06:00:01.000Z",
    event: {
      type: "current_state_superseded",
      currentId: "current-1",
      reason: "immediate replacement",
    },
  };
  const state = foldMoteCurrentStateEvents([first, second, supersede]);

  assert.equal(state.records.length, 2);
  assert.equal(
    state.records.find((record) => record.currentId === "current-1")?.lifecycle,
    "superseded",
  );
  assert.equal(
    state.records.find((record) => record.currentId === "current-2")?.lifecycle,
    "active",
  );
  assert.equal(
    state.records.find((record) => record.currentId === "current-1")?.history.length,
    2,
  );
  assert.equal(
    state.records.find((record) => record.currentId === "current-2")?.supersedes,
    "current-1",
  );

  const active = listActiveMoteCurrentState(
    state,
    "2026-12-02T12:00:00.000Z",
  );
  assert.deepEqual(active.map((record) => record.currentId), ["current-2"]);
});

test("future and expired records never masquerade as current", () => {
  const future: MoteCurrentStateEventEnvelope = {
    schemaVersion: 1,
    eventId: "future-event",
    occurredAt: "2026-12-02T00:00:00.000Z",
    event: {
      type: "current_state_created",
      currentId: "future-current",
      value: "A future event is scheduled.",
      validFrom: "2026-12-03T00:00:00.000Z",
      validUntil: "2026-12-04T00:00:00.000Z",
      source: { kind: "manual_entry", entryId: "manual-1" },
    },
  };
  const expired: MoteCurrentStateEventEnvelope = {
    schemaVersion: 1,
    eventId: "expired-event",
    occurredAt: "2026-12-01T00:00:00.000Z",
    event: {
      type: "current_state_created",
      currentId: "expired-current",
      value: "A bounded event has ended.",
      validFrom: "2026-12-01T00:00:00.000Z",
      validUntil: "2026-12-02T00:00:00.000Z",
      source: { kind: "manual_entry", entryId: "manual-2" },
    },
  };

  const state = foldMoteCurrentStateEvents([expired, future]);
  assert.deepEqual(
    listActiveMoteCurrentState(state, "2026-12-02T12:00:00.000Z"),
    [],
  );
});

test("deactivation is durable and cannot target an already superseded record", () => {
  const validation = validateMoteCurrentStateStream([
    created(),
    created("current-2", "current-1"),
    {
      schemaVersion: 1,
      eventId: "supersede-old",
      occurredAt: "2026-12-02T07:00:00.000Z",
      event: {
        type: "current_state_superseded",
        currentId: "current-1",
        reason: "replaced",
      },
    },
    {
      schemaVersion: 1,
      eventId: "deactivate-old",
      occurredAt: "2026-12-02T08:00:00.000Z",
      event: {
        type: "current_state_deactivated",
        currentId: "current-1",
        reason: "stale",
      },
    },
  ]);

  assert.equal(validation.ok, false);
  if (!validation.ok) {
    assert.ok(
      validation.issues.some((issue) =>
        issue.message.includes("not_active"),
      ),
    );
  }
});

test("persisted current-state events reject malformed time and source identity", () => {
  const malformed = {
    ...created(),
    eventId: "malformed-current",
    event: {
      ...created().event,
      currentId: "malformed-current",
      validFrom: "not-a-time",
      source: {
        kind: "conversation_message",
        conversationId: "",
        messageId: "message-1",
      },
    },
  } as unknown as MoteCurrentStateEventEnvelope;

  const validation = validateMoteCurrentStateStream([malformed]);
  assert.equal(validation.ok, false);
});
