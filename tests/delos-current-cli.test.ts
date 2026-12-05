import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { SqliteMoteCurrentStore } from "../adapters/current/sqlite/mote-current-store.js";

const mainPath = resolve(
  import.meta.dirname,
  "..",
  "adapters",
  "migration",
  "delos-current-main.js",
);

function buildLegacySource(path: string): void {
  const db = new DatabaseSync(path);
  try {
    db.exec([
      "CREATE TABLE current_situation (",
      "id TEXT PRIMARY KEY,",
      "value TEXT NOT NULL,",
      "source_message_id TEXT,",
      "source_turn_id TEXT,",
      "valid_from TEXT NOT NULL,",
      "valid_until TEXT,",
      "supersedes TEXT,",
      "status TEXT NOT NULL,",
      "created_at TEXT NOT NULL,",
      "revision INTEGER NOT NULL DEFAULT 0,",
      "temporal_metadata TEXT",
      ");",
      "CREATE TABLE current_situation_operations (",
      "operation_key TEXT PRIMARY KEY,",
      "request_hash TEXT NOT NULL,",
      "receipt_json TEXT NOT NULL,",
      "committed_at TEXT NOT NULL",
      ");",
      "INSERT INTO current_situation VALUES (",
      "'legacy-current-1',",
      "'A migrated current fact.',",
      "'legacy-message-1',",
      "'legacy-turn-1',",
      "'2026-12-01T00:00:00.000Z',",
      "NULL,",
      "NULL,",
      "'active',",
      "'2026-12-01T00:00:00.000Z',",
      "2,",
      "NULL",
      ");",
      "PRAGMA user_version=1;",
    ].join("\n"));
  } finally {
    db.close();
  }
}

function runCli(source: string, vault: string) {
  return spawnSync(
    process.execPath,
    [
      mainPath,
      "--source",
      source,
      "--vault",
      vault,
      "--source-repository",
      "example/delos",
      "--source-version",
      "frozen-current-cli",
    ],
    { encoding: "utf8" },
  );
}

test("Current migration CLI imports read-only legacy snapshot and exact replay is idempotent", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-current-cli-"));
  const source = join(root, "legacy-current.sqlite");
  const vault = join(root, "vault");
  buildLegacySource(source);

  try {
    const first = runCli(source, vault);
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const receipt = JSON.parse(first.stdout) as {
      outcome: { status: string };
      receipt: {
        historyMode: string;
        sourceRowCount: number;
        sourceReceiptCount: number;
        sourceRepository: string;
        sourceVersion: string;
        importedAt: string;
      };
    };
    assert.equal(receipt.outcome.status, "appended");
    assert.equal(receipt.receipt.historyMode, "final_snapshot");
    assert.equal(receipt.receipt.sourceRowCount, 1);
    assert.equal(receipt.receipt.sourceReceiptCount, 0);
    assert.equal(receipt.receipt.sourceRepository, "example/delos");
    assert.equal(receipt.receipt.sourceVersion, "frozen-current-cli");
    assert.ok(Number.isFinite(Date.parse(receipt.receipt.importedAt)));

    const store = new SqliteMoteCurrentStore(
      join(vault, "current.sqlite"),
    );
    try {
      const records = store.readAll();
      assert.equal(records.length, 1);
      assert.equal(records[0]?.currentId, "legacy-current-1");
      assert.equal(records[0]?.revision, 2);
      assert.equal(records[0]?.source.kind, "imported_record");
      if (records[0]?.source.kind === "imported_record") {
        assert.equal(
          records[0].source.sourceMessageId,
          "legacy-message-1",
        );
        assert.equal(
          records[0].source.sourceTurnId,
          "legacy-turn-1",
        );
      }
    } finally {
      store.close();
    }

    const replay = runCli(source, vault);
    assert.equal(replay.status, 0, replay.stderr || replay.stdout);
    const replayReceipt = JSON.parse(replay.stdout) as {
      outcome: { status: string };
    };
    assert.equal(replayReceipt.outcome.status, "already_appended");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
