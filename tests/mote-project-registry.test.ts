import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { SqliteMoteProjectStore } from "../adapters/projects/sqlite/mote-project-store.js";

const projectMain = resolve(
  import.meta.dirname,
  "..",
  "adapters",
  "runtime",
  "mote",
  "project-main.js",
);

function runProject(dbPath: string, args: readonly string[]) {
  const result = spawnSync(
    process.execPath,
    [projectMain, "--db", dbPath, ...args],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

test("project registry preserves append-only rename archive and reopen lifecycle", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-project-registry-"));
  const dbPath = join(root, "projects.sqlite");
  try {
    const created = runProject(dbPath, ["create", "finch", "Project Finch"]);
    assert.equal(created["status"], "appended");

    runProject(dbPath, ["rename", "finch", "Finch Atlas"]);
    runProject(dbPath, ["archive", "finch"]);

    let store = new SqliteMoteProjectStore(dbPath);
    try {
      const project = store.readProjects()[0];
      assert.equal(project?.projectId, "finch");
      assert.equal(project?.name, "Finch Atlas");
      assert.equal(project?.status, "archived");
      assert.equal(project?.history.length, 3);
      assert.deepEqual(store.readActive(), []);
    } finally {
      store.close();
    }

    runProject(dbPath, ["reopen", "finch"]);
    store = new SqliteMoteProjectStore(dbPath);
    try {
      const project = store.readProjects()[0];
      assert.equal(project?.status, "active");
      assert.equal(project?.history.length, 4);
    } finally {
      store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("client-config can bind one MCP client to a default project", () => {
  const script = resolve(process.cwd(), "scripts", "client-config.mjs");
  const result = spawnSync(
    process.execPath,
    [script, "client-finch", "--project", "finch"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const config = JSON.parse(result.stdout) as {
    mcpServers: {
      mote: {
        args: string[];
      };
    };
  };
  const args = config.mcpServers.mote.args;
  const index = args.indexOf("--project");
  assert.ok(index >= 0);
  assert.equal(args[index + 1], "finch");
});

test("project event identity is exact-replay idempotent and changed payload fails closed", () => {
  const store = new SqliteMoteProjectStore(":memory:");
  try {
    const event = {
      schemaVersion: 1 as const,
      eventId: "project-event-1",
      occurredAt: "2026-12-03T00:00:00.000Z",
      event: {
        type: "project_created" as const,
        projectId: "mote",
        name: "Mote",
      },
    };
    assert.equal(store.append([event]).status, "appended");
    assert.equal(store.append([event]).status, "already_appended");

    const changed = {
      ...event,
      event: { ...event.event, name: "Changed" },
    };
    const outcome = store.append([changed]);
    assert.equal(outcome.status, "rejected");
    if (outcome.status === "rejected") {
      assert.match(
        outcome.issues.map((issue) => issue.message).join("\n"),
        /payload_conflict/u,
      );
    }
  } finally {
    store.close();
  }
});
