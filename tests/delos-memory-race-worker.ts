import { parentPort, workerData } from "node:worker_threads";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";

if (parentPort === null) {
  throw new Error("mote_race_worker_requires_parent");
}

const data = workerData as { readonly dbPath: string; readonly index: number };
const store = new SqliteMoteMemoryStore(data.dbPath);

parentPort.postMessage({ type: "ready" });

parentPort.once("message", (message: unknown) => {
  if (message !== "go") return;
  const id = `memory-race-${data.index}`;
  const occurredAt = "2026-12-02T12:00:00.000Z";
  try {
    const outcome = store.appendNewMemoryGuarded(
      {
        schemaVersion: 1,
        eventId: `create-race-${data.index}`,
        occurredAt,
        event: {
          type: "memory_created",
          memoryId: id,
          content: "Project Finch uses teal.",
          evidence: {
            kind: "owner_statement",
            source: {
              kind: "manual_entry",
              entryId: `manual-race-${data.index}`,
            },
          },
          scope: { kind: "global" },
          visibility: { kind: "shared" },
        },
      },
      [{
        eventId: `confirm-race-${data.index}`,
        occurredAt,
        actor: { kind: "owner" },
        event: {
          type: "owner_confirmed",
          memoryId: id,
        },
      }],
      occurredAt,
    );
    store.close();
    parentPort!.postMessage({ type: "result", outcome });
  } catch (error) {
    try {
      store.close();
    } catch {
      // The original failure remains authoritative.
    }
    parentPort!.postMessage({
      type: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  }
});
