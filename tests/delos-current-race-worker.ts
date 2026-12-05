import { parentPort, workerData } from "node:worker_threads";

import { SqliteMoteCurrentStore } from "../adapters/current/sqlite/mote-current-store.js";

if (parentPort === null) {
  throw new Error("mote_current_race_worker_requires_parent");
}

const data = workerData as {
  readonly dbPath: string;
  readonly index: number;
};

const store = new SqliteMoteCurrentStore(data.dbPath);
parentPort.postMessage({ type: "ready" });

parentPort.once("message", (message: unknown) => {
  if (message !== "go") return;
  const currentId = `current-race-${data.index}`;
  const occurredAt = "2026-12-02T12:00:00.000Z";

  try {
    const outcome = store.scheduleTransitionGuarded({
      predecessorId: "current-base",
      expectedRevision: 0,
      predecessorRevision: {
        schemaVersion: 1,
        eventId: `current-race-close-${data.index}`,
        occurredAt,
        event: {
          type: "current_state_revised",
          currentId: "current-base",
          revisionId: `current-race-revision-${data.index}`,
          value: "base",
          validFrom: "2026-12-02T00:00:00.000Z",
          validUntil: occurredAt,
          source: { kind: "manual_entry", entryId: "base-manual" },
          revision: 1,
          reason: "scheduled_transition",
        },
      },
      successor: {
        schemaVersion: 1,
        eventId: `current-race-event-${data.index}`,
        occurredAt,
        event: {
          type: "current_state_created",
          currentId,
          value: `replacement-${data.index}`,
          validFrom: occurredAt,
          validUntil: null,
          source: {
            kind: "manual_entry",
            entryId: `manual-race-${data.index}`,
          },
          supersedes: "current-base",
        },
      },
    });
    store.close();
    parentPort!.postMessage({ type: "result", outcome, currentId });
  } catch (error) {
    try {
      store.close();
    } catch {
      // Preserve the original error.
    }
    parentPort!.postMessage({
      type: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  }
});
