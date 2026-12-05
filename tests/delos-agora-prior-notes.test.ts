import assert from "node:assert/strict";
import test from "node:test";

import { MoteExplorer } from "../adapters/discovery/explorer.js";
import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";
import { priorMoteNotesForInterest } from "../core/services/interest-reading.js";

function attachNote(
  store: SqliteMoteInterestStore,
  interestId: string,
  index: number,
): void {
  const runId = `prior-run-${index}`;
  const versionId = `prior-version-${index}`;
  const windowId = `prior-window-${index}`;
  const noteId = `prior-note-${index}`;
  const result = store.append([{
    schemaVersion: 1,
    eventId: `prior-event-${index}`,
    occurredAt: `2026-12-0${index}T00:00:00.000Z`,
    event: {
      type: "reading_attached",
      interestId,
      sourceRef: `https://example.org/source/${index}`,
      presentedEvidence: [{
        runId,
        sourceVersionId: versionId,
        windowIds: [windowId],
      }],
      note: {
        id: noteId,
        runId,
        sourceVersionId: versionId,
        windowIds: [windowId],
        committedAt: `2026-12-0${index}T00:00:00.000Z`,
        body: `prior reading body ${index}`,
        unresolvedQuestion: `question ${index}`,
      },
    },
  }]);
  assert.equal(result.status, "appended");
}

test("Delos parity: prior-note recall uses the selected Interest's last three references", () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    const interest = createOwnerInterest("Portable context");
    assert.equal(store.append([{
      schemaVersion: 1,
      eventId: "prior-interest-created",
      occurredAt: "2026-12-01T00:00:00.000Z",
      event: {
        type: "interest_created",
        interestId: interest.id,
        topic: interest.topic,
        origin: interest.origin,
      },
    }]).status, "appended");

    for (let index = 1; index <= 4; index += 1) {
      attachNote(store, interest.id, index);
    }

    const current = store.readInterests().find((entry) => entry.id === interest.id);
    assert(current);
    const notes = priorMoteNotesForInterest(current, store.readNotes(), 3);

    assert.deepEqual(
      notes.map((note) => note.id),
      ["prior-note-2", "prior-note-3", "prior-note-4"],
    );
  } finally {
    store.close();
  }
});

test("Delos parity: wake planning receives only those bounded prior notes", async () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    const interest = createOwnerInterest("Portable context");
    assert.equal(store.append([{
      schemaVersion: 1,
      eventId: "wake-interest-created",
      occurredAt: "2026-12-01T00:00:00.000Z",
      event: {
        type: "interest_created",
        interestId: interest.id,
        topic: interest.topic,
        origin: interest.origin,
      },
    }]).status, "appended");

    for (let index = 1; index <= 4; index += 1) {
      attachNote(store, interest.id, index);
    }

    let planningData: unknown = null;
    const explorer = new MoteExplorer(store, "agent-a");
    const outcome = await explorer.wake(async (_instruction, data) => {
      planningData = data;
      return { decision: "NO_ACTION" };
    });

    assert.equal(outcome, "NO_ACTION");
    const data = planningData as {
      priorNotes?: Array<{
        id: string;
        sourceVersionId: string;
        body: string;
      }>;
    };
    assert.deepEqual(
      data.priorNotes?.map((note) => note.id),
      ["prior-note-2", "prior-note-3", "prior-note-4"],
    );
    assert.deepEqual(
      data.priorNotes?.map((note) => note.sourceVersionId),
      ["prior-version-2", "prior-version-3", "prior-version-4"],
    );
    assert.equal(
      data.priorNotes?.some((note) => note.body.includes("body 1")),
      false,
    );
  } finally {
    store.close();
  }
});
