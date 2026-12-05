import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { readDelosAgoraArchive } from "../adapters/migration/delos-agora-archive.js";
import { delosAgoraPayloadHash } from "../adapters/migration/delos-agora.js";

const mainPath = resolve(
  import.meta.dirname,
  "..",
  "adapters",
  "migration",
  "delos-agora-main.js",
);

function legacyCommit(input: {
  readonly operationId: string;
  readonly committedAt: string;
  readonly status: "active" | "paused";
}) {
  const payload = {
    operationId: input.operationId,
    committedAt: input.committedAt,
    worldItems: [],
    presentedEvidence: [],
    interests: [{
      id: "legacy-interest-1",
      topic: "portable context",
      origin: { kind: "external", label: "owner_defined" },
      status: input.status,
      sourceRefs: [],
      noteRefs: [],
      nextQuestion: "How should state move across clients?",
    }],
  };
  return {
    schemaVersion: 1,
    payloadHash: delosAgoraPayloadHash(payload),
    ...payload,
  };
}

function runCli(archive: string, vault: string) {
  return spawnSync(
    process.execPath,
    [
      mainPath,
      "--archive",
      archive,
      "--vault",
      vault,
      "--agent-id",
      "legacy-reader",
      "--source-repository",
      "example/delos",
      "--source-version",
      "frozen-agora-cli",
      "--owner-label",
      "owner_defined",
    ],
    { encoding: "utf8" },
  );
}

test("archive reader follows Delos filename replay order and ignores derived files", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agora-archive-"));
  const commitsDir = join(root, "commits");
  mkdirSync(commitsDir, { recursive: true });
  mkdirSync(join(root, "derived"), { recursive: true });

  const first = legacyCommit({
    operationId: "001",
    committedAt: "2026-12-01T00:00:00.000Z",
    status: "active",
  });
  const second = legacyCommit({
    operationId: "002",
    committedAt: "2026-12-01T01:00:00.000Z",
    status: "paused",
  });
  writeFileSync(join(commitsDir, "002.json"), JSON.stringify(second));
  writeFileSync(join(commitsDir, "001.json"), JSON.stringify(first));
  writeFileSync(
    join(root, "derived", "index.json"),
    JSON.stringify({ intentionally: "ignored" }),
  );

  try {
    const archive = readDelosAgoraArchive(root);
    assert.deepEqual(archive.commitFiles, ["001.json", "002.json"]);
    assert.deepEqual(
      archive.commits.map(
        (value) => (value as { operationId: string }).operationId,
      ),
      ["001", "002"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Agora archive CLI imports lifecycle and exact replay is idempotent", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agora-cli-"));
  const archiveRoot = join(root, "legacy-agora");
  const commitsDir = join(archiveRoot, "commits");
  const vault = join(root, "vault");
  mkdirSync(commitsDir, { recursive: true });

  writeFileSync(
    join(commitsDir, "001.json"),
    JSON.stringify(legacyCommit({
      operationId: "001",
      committedAt: "2026-12-01T00:00:00.000Z",
      status: "active",
    })),
  );
  writeFileSync(
    join(commitsDir, "002.json"),
    JSON.stringify(legacyCommit({
      operationId: "002",
      committedAt: "2026-12-01T01:00:00.000Z",
      status: "paused",
    })),
  );

  try {
    const first = runCli(archiveRoot, vault);
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const receipt = JSON.parse(first.stdout) as {
      commitFiles: string[];
      outcome: { status: string };
      receipt: {
        projectedEvents: number;
        sourceRepository: string;
        sourceVersion: string;
        importedAt: string;
      };
    };
    assert.deepEqual(receipt.commitFiles, ["001.json", "002.json"]);
    assert.equal(receipt.outcome.status, "appended");
    assert.equal(receipt.receipt.projectedEvents, 2);
    assert.equal(receipt.receipt.sourceRepository, "example/delos");
    assert.equal(receipt.receipt.sourceVersion, "frozen-agora-cli");
    assert.ok(Number.isFinite(Date.parse(receipt.receipt.importedAt)));

    const store = new SqliteMoteInterestStore(
      join(vault, "interests.sqlite"),
    );
    try {
      const interests = store.readInterests();
      assert.equal(interests.length, 1);
      assert.equal(interests[0]?.status, "paused");
    } finally {
      store.close();
    }

    const replay = runCli(archiveRoot, vault);
    assert.equal(replay.status, 0, replay.stderr || replay.stdout);
    const replayReceipt = JSON.parse(replay.stdout) as {
      outcome: { status: string };
    };
    assert.equal(replayReceipt.outcome.status, "already_appended");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
