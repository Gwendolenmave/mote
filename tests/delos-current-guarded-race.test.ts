import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import test from "node:test";

import { SqliteMoteCurrentStore } from "../adapters/current/sqlite/mote-current-store.js";

interface RacerResult {
  readonly type: "result" | "error";
  readonly outcome?: {
    readonly status: string;
    readonly issues?: readonly { readonly message: string }[];
  };
  readonly currentId?: string;
  readonly error?: string;
}

function spawnRacer(dbPath: string, index: number) {
  const worker = new Worker(
    new URL("./delos-current-race-worker.js", import.meta.url),
    { workerData: { dbPath, index } },
  );

  let resolveReady: (() => void) | undefined;
  let resolveDone: ((value: RacerResult) => void) | undefined;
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
    readonly currentId?: string;
    readonly error?: string;
  }) => {
    if (message.type === "ready") {
      resolveReady?.();
      return;
    }
    resolveDone?.({
      type: message.type === "result" ? "result" : "error",
      ...(message.outcome === undefined ? {} : { outcome: message.outcome }),
      ...(message.currentId === undefined ? {} : { currentId: message.currentId }),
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

test("Delos parity: two SQLite clients superseding one state produce exactly one winner", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-current-race-"));
  const dbPath = join(root, "current.sqlite");

  const seed = new SqliteMoteCurrentStore(dbPath);
  try {
    assert.equal(seed.append([{
      schemaVersion: 1,
      eventId: "base-event",
      occurredAt: "2026-12-02T00:00:00.000Z",
      event: {
        type: "current_state_created",
        currentId: "current-base",
        value: "base",
        validFrom: "2026-12-02T00:00:00.000Z",
        validUntil: null,
        source: { kind: "manual_entry", entryId: "base-manual" },
      },
    }]).status, "appended");
  } finally {
    seed.close();
  }

  const racers = [spawnRacer(dbPath, 1), spawnRacer(dbPath, 2)];
  try {
    await Promise.all(racers.map((racer) => racer.ready));
    racers.forEach((racer) => racer.worker.postMessage("go"));
    const results = await Promise.all(racers.map((racer) => racer.done));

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
        issue.message.includes("current_state_precondition_conflict"),
      ),
      JSON.stringify(results),
    );

    await Promise.all(racers.map((racer) => racer.worker.terminate()));

    const verify = new SqliteMoteCurrentStore(dbPath);
    try {
      const records = verify.readAll();
      assert.equal(records.length, 2);
      const base = records.find(
        (record) => record.currentId === "current-base",
      );
      assert.equal(base?.lifecycle, "active");
      assert.equal(base?.revision, 1);
      assert.equal(base?.validUntil, "2026-12-02T12:00:00.000Z");

      const successors = records.filter((record) =>
        record.currentId.startsWith("current-race-")
      );
      assert.equal(successors.length, 1);
      assert.equal(successors[0]?.lifecycle, "active");

      assert.deepEqual(
        verify
          .read("2026-12-02T11:59:59.999Z")
          .map((record) => record.id),
        ["current-base"],
      );
      assert.deepEqual(
        verify
          .read("2026-12-02T12:00:00.000Z")
          .map((record) => record.id),
        [successors[0]!.currentId],
      );
    } finally {
      verify.close();
    }
  } finally {
    await Promise.all(
      racers.map(async (racer) => {
        try {
          await racer.worker.terminate();
        } catch {
          // already terminated
        }
      }),
    );
    rmSync(root, { recursive: true, force: true });
  }
});
