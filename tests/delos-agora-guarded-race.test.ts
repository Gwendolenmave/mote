import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import test from "node:test";

import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";

interface RacerMessage {
  readonly type: "booted" | "ready" | "result" | "error";
  readonly outcome?: {
    readonly status: string;
    readonly issues?: readonly { readonly message: string }[];
  };
  readonly interestId?: string;
  readonly stage?: string;
  readonly error?: string;
}

function racer(dbPath: string, index: number) {
  const worker = new Worker(
    new URL("./delos-agora-race-worker.js", import.meta.url),
    { workerData: { dbPath, index } },
  );

  let bootResolve!: () => void;
  let readyResolve!: () => void;
  let resultResolve!: (value: RacerMessage) => void;

  const booted = new Promise<void>((resolve, reject) => {
    bootResolve = resolve;
    worker.once("error", reject);
  });
  const ready = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    worker.once("error", reject);
  });
  const result = new Promise<RacerMessage>((resolve) => {
    resultResolve = resolve;
  });

  worker.on("message", (message: RacerMessage) => {
    if (message.type === "booted") {
      bootResolve();
      return;
    }
    if (message.type === "ready") {
      readyResolve();
      return;
    }
    resultResolve(message);
  });
  worker.on("error", (error) => {
    resultResolve({ type: "error", error: error.message });
  });
  worker.on("exit", (code) => {
    if (code !== 0) {
      resultResolve({ type: "error", error: `worker exit ${code}` });
    }
  });

  return { worker, booted, ready, result };
}

test("Delos parity: two clients can open a fresh interest vault concurrently and only one creates the same topic", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agora-race-"));
  const dbPath = join(root, "interests.sqlite");
  const racers = [racer(dbPath, 1), racer(dbPath, 2)];

  try {
    await Promise.all(racers.map((entry) => entry.booted));
    racers.forEach((entry) => entry.worker.postMessage("open"));
    await Promise.all(racers.map((entry) => entry.ready));

    racers.forEach((entry) => entry.worker.postMessage("go"));
    const results = await Promise.all(racers.map((entry) => entry.result));

    assert.deepEqual(
      results.filter((result) => result.type === "error"),
      [],
      JSON.stringify(results),
    );

    const appended = results.filter(
      (result) => result.outcome?.status === "appended",
    );
    const rejected = results.filter(
      (result) => result.outcome?.status === "rejected",
    );
    assert.equal(appended.length, 1, JSON.stringify(results));
    assert.equal(rejected.length, 1, JSON.stringify(results));
    assert.ok(
      rejected[0]?.outcome?.issues?.some((issue) =>
        issue.message.includes("interest_already_exists"),
      ),
      JSON.stringify(results),
    );

    await Promise.all(racers.map((entry) => entry.worker.terminate()));

    const verify = new SqliteMoteInterestStore(dbPath);
    try {
      assert.equal(verify.readInterests().length, 1);
      assert.equal(verify.readInterests()[0]?.topic, "Shared race topic");
      assert.equal(verify.schemaVersion, 4);
    } finally {
      verify.close();
    }
  } finally {
    await Promise.all(
      racers.map(async (entry) => {
        try {
          await entry.worker.terminate();
        } catch {
          // already stopped
        }
      }),
    );
    rmSync(root, { recursive: true, force: true });
  }
});
