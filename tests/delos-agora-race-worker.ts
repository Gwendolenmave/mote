import { parentPort, workerData } from "node:worker_threads";

import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";

if (parentPort === null) {
  throw new Error("mote_agora_race_worker_requires_parent");
}

const data = workerData as {
  readonly dbPath: string;
  readonly index: number;
};

parentPort.postMessage({ type: "booted" });

parentPort.once("message", (message: unknown) => {
  if (message !== "open") return;

  let store: SqliteMoteInterestStore | undefined;
  try {
    store = new SqliteMoteInterestStore(data.dbPath);
    parentPort!.postMessage({ type: "ready" });
  } catch (error) {
    parentPort!.postMessage({
      type: "error",
      stage: "open",
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }

  parentPort!.once("message", (next: unknown) => {
    if (next !== "go") return;
    const interest = createOwnerInterest("Shared race topic");
    try {
      const outcome = store!.append([{
        schemaVersion: 1,
        eventId: `interest-race-event-${data.index}`,
        occurredAt: "2026-12-02T12:00:00.000Z",
        event: {
          type: "interest_created",
          interestId: interest.id,
          topic: interest.topic,
          origin: interest.origin,
        },
      }]);
      parentPort!.postMessage({ type: "result", outcome, interestId: interest.id });
    } catch (error) {
      parentPort!.postMessage({
        type: "error",
        stage: "append",
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      store!.close();
    }
  });
});
