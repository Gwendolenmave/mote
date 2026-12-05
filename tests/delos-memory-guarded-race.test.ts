import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import test from "node:test";

import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";

interface RacerResult {
  readonly type: "result" | "error";
  readonly outcome?: {
    readonly status: string;
    readonly memoryId?: string;
  };
  readonly error?: string;
}

function spawnRacer(dbPath: string, index: number): {
  readonly worker: Worker;
  readonly ready: Promise<void>;
  readonly done: Promise<RacerResult>;
} {
  const worker = new Worker(
    new URL("./delos-memory-race-worker.js", import.meta.url),
    { workerData: { dbPath, index } },
  );

  let resolveReady: (() => void) | undefined;
  let resolveDone: ((result: RacerResult) => void) | undefined;

  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    worker.once("error", reject);
  });
  const done = new Promise<RacerResult>((resolve) => {
    resolveDone = resolve;
  });

  worker.on("message", (message: {
    readonly type: string;
    readonly outcome?: RacerResult["outcome"];
    readonly error?: string;
  }) => {
    if (message.type === "ready") {
      resolveReady?.();
      return;
    }
    resolveDone?.({
      type: message.type === "result" ? "result" : "error",
      ...(message.outcome === undefined ? {} : { outcome: message.outcome }),
      ...(message.error === undefined ? {} : { error: message.error }),
    });
  });
  worker.on("error", (error) => {
    resolveDone?.({ type: "error", error: error.message });
  });
  worker.on("exit", (code) => {
    if (code !== 0) {
      resolveDone?.({ type: "error", error: `worker exit ${code}` });
    }
  });

  return { worker, ready, done };
}

test("two independent SQLite writers racing the same exact fact create exactly one durable memory", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-guarded-race-"));
  const dbPath = join(root, "memory.sqlite");

  const initialize = new SqliteMoteMemoryStore(dbPath);
  initialize.close();

  const racers = [spawnRacer(dbPath, 1), spawnRacer(dbPath, 2)];
  try {
    await Promise.all(racers.map((racer) => racer.ready));
    racers.forEach((racer) => racer.worker.postMessage("go"));

    const results = await Promise.all(racers.map((racer) => racer.done));
    const errors = results.filter((result) => result.type === "error");
    assert.deepEqual(errors, [], `no writer may crash: ${JSON.stringify(errors)}`);

    const appended = results.filter(
      (result) => result.outcome?.status === "appended",
    );
    const duplicates = results.filter(
      (result) => result.outcome?.status === "duplicate",
    );

    assert.equal(appended.length, 1, JSON.stringify(results));
    assert.equal(duplicates.length, 1, JSON.stringify(results));

    const store = new SqliteMoteMemoryStore(dbPath);
    try {
      const snapshot = store.read();
      assert.equal(snapshot.memoryEvents.length, 1);
      assert.equal(snapshot.governanceEvents.length, 1);

      const winner = snapshot.memoryEvents[0]?.event.memoryId;
      assert.equal(duplicates[0]?.outcome?.memoryId, winner);
    } finally {
      store.close();
    }
  } finally {
    await Promise.all(
      racers.map(async (racer) => {
        await racer.worker.terminate();
      }),
    );
    rmSync(root, { recursive: true, force: true });
  }
});
