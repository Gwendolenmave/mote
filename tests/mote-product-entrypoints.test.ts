import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { SqliteMoteCurrentStore } from "../adapters/current/sqlite/mote-current-store.js";

const runtimeRoot = resolve(import.meta.dirname, "..", "adapters", "runtime", "mote");
const ledgerMain = join(runtimeRoot, "ledger-main.js");
const contextMain = join(runtimeRoot, "context-main.js");
const memoryMain = join(runtimeRoot, "memory-main.js");
const episodeMain = join(runtimeRoot, "episode-main.js");
const runtimeMain = join(runtimeRoot, "runtime-main.js");
const moteMain = join(runtimeRoot, "mote-main.js");
const releaseScript = resolve(import.meta.dirname, "..", "..", "scripts", "release-mote.mjs");
const personaRoot = resolve(process.cwd(), "personas", "arti");
const BRIDGE_NOW = "2026-01-01T00:00:00.000Z";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function run(main: string, args: readonly string[]) {
  const result = spawnSync(process.execPath, [main, ...args], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

function runBridge(bridge: { command: string; args: string[] }, requests: readonly Record<string, unknown>[]) {
  const result = spawnSync(bridge.command, bridge.args, {
    input: requests.map((request) => JSON.stringify(request)).join("\n") + "\n",
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim().split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function waitFor(predicate: () => boolean, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 40));
  }
  throw new Error("mote_test_wait_timeout");
}

async function waitForExit(child: ReturnType<typeof spawn>, timeoutMs = 8_000): Promise<number | null> {
  if (child.exitCode !== null) return child.exitCode;
  return await new Promise<number | null>((resolveExit, rejectExit) => {
    const timer = setTimeout(() => rejectExit(new Error("mote_test_process_exit_timeout")), timeoutMs);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolveExit(code);
    });
  });
}

function sharedPaths(vault: string): string[] {
  return [
    "--memory-db",
    join(vault, "memory.sqlite"),
    "--current-db",
    join(vault, "current.sqlite"),
    "--interest-db",
    join(vault, "interests.sqlite"),
    "--persona",
    personaRoot,
  ];
}

test("owner Current CLI schedules future replacement without retiring predecessor early", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-product-current-"));
  const vault = join(root, "vault");
  try {
    const first = run(ledgerMain, [
      "current-add",
      ...sharedPaths(vault),
      "--value",
      "Current arrangement",
      "--valid-from",
      "2026-01-01T00:00:00.000Z",
    ]);
    const predecessorId = String(first["id"]);
    assert.equal(first["mode"], "created");

    const second = run(ledgerMain, [
      "current-add",
      ...sharedPaths(vault),
      "--value",
      "Future arrangement",
      "--valid-from",
      "2030-01-01T00:00:00.000Z",
      "--supersedes",
      predecessorId,
    ]);
    const successorId = String(second["id"]);
    assert.equal(second["mode"], "scheduled_transition");

    const store = new SqliteMoteCurrentStore(join(vault, "current.sqlite"));
    try {
      const predecessor = store.readAll().find(
        (record) => record.currentId === predecessorId,
      );
      assert.equal(predecessor?.lifecycle, "active");
      assert.equal(predecessor?.revision, 1);
      assert.equal(predecessor?.validUntil, "2030-01-01T00:00:00.000Z");

      assert.deepEqual(
        store.read("2029-12-31T23:59:59.999Z").map((entry) => entry.id),
        [predecessorId],
      );
      assert.deepEqual(
        store.read("2030-01-01T00:00:00.000Z").map((entry) => entry.id),
        [successorId],
      );
    } finally {
      store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("official context CLI can activate project scope and refuses cross-project recall", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-product-scope-"));
  const vault = join(root, "vault");
  try {
    const created = run(ledgerMain, [
      "memory-add",
      ...sharedPaths(vault),
      "--content",
      "Project Finch maps use teal ink.",
      "--title",
      "Finch map color",
      "--project",
      "finch",
    ]);
    assert.equal(created["status"], "created");

    const noScope = run(contextMain, [
      ...sharedPaths(vault),
      "--query",
      "Finch maps teal",
    ]) as {
      context: { memory: { memories: unknown[] } };
    };
    assert.deepEqual(noScope.context.memory.memories, []);

    const wrongScope = run(contextMain, [
      ...sharedPaths(vault),
      "--query",
      "Finch maps teal",
      "--project",
      "other",
    ]) as {
      context: { memory: { memories: unknown[] } };
    };
    assert.deepEqual(wrongScope.context.memory.memories, []);

    const finch = run(contextMain, [
      ...sharedPaths(vault),
      "--query",
      "Finch maps teal",
      "--project",
      "finch",
    ]) as {
      context: {
        memory: {
          memories: Array<{ id: string; body: string }>;
        };
      };
    };
    assert.equal(finch.context.memory.memories.length, 1);
    assert.equal(
      finch.context.memory.memories[0]?.body,
      "Project Finch maps use teal ink.",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("automatic Memory maintenance CLI reports a bounded provider-free lane", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-product-memory-maintenance-"));
  const vault = join(root, "vault");
  try {
    const status = run(memoryMain, ["status", "--vault", vault]);
    assert.equal(status["command"], "status");
    const lane = status["status"] as Record<string, unknown>;
    assert.equal(lane["providerReady"], false);
    assert.equal(lane["deferred"], 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("automatic Episode production CLI reports a bounded provider-free lane", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-product-episode-production-"));
  const vault = join(root, "vault");
  try {
    const status = run(episodeMain, ["status", "--vault", vault]);
    assert.equal(status["command"], "status");
    const lane = status["status"] as Record<string, unknown>;
    assert.equal(lane["providerReady"], false);
    assert.equal(lane["deferred"], 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("canonical mote start enforces one live runtime owner and safely recovers stale locks", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-product-runtime-lock-"));
  const vault = join(root, "vault");
  const lockPath = join(vault, "mote-runtime.lock");
  const pidPath = join(vault, "mote-runtime.pid");
  let running: ReturnType<typeof spawn> | null = null;
  try {
    run(moteMain, ["init", "--vault", vault]);
    const configPath = join(vault, "mote.config.json");
    const config = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, any>;
    config.autonomy = {
      memory: false,
      episode: false,
      agora: false,
      generalWake: false,
      delivery: false,
      journal: false,
      continuity: false,
    };
    writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");

    running = spawn(process.execPath, [moteMain, "start", "--vault", vault], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitFor(() => existsSync(lockPath) && existsSync(pidPath));

    const second = spawnSync(process.execPath, [moteMain, "start", "--vault", vault], {
      encoding: "utf8",
    });
    assert.notEqual(second.status, 0);
    assert.match(second.stderr, /mote_runtime_lock_held/u);

    const stop = spawnSync(process.execPath, [moteMain, "stop", "--vault", vault], {
      encoding: "utf8",
    });
    assert.equal(stop.status, 0, stop.stderr || stop.stdout);
    await waitForExit(running);
    running = null;
    await waitFor(() => !existsSync(lockPath));

    writeFileSync(lockPath, "{malformed", "utf8");
    writeFileSync(pidPath, String(process.pid), "utf8");
    const malformedStop = spawnSync(process.execPath, [moteMain, "stop", "--vault", vault], {
      encoding: "utf8",
    });
    assert.notEqual(malformedStop.status, 0);
    assert.match(malformedStop.stderr, /mote_runtime_not_running/u);
    rmSync(lockPath, { force: true });
    rmSync(pidPath, { force: true });

    writeFileSync(lockPath, JSON.stringify({ pid: 2_147_483_647, acquiredAt: BRIDGE_NOW }), "utf8");
    writeFileSync(pidPath, "2147483647", "utf8");
    running = spawn(process.execPath, [moteMain, "start", "--vault", vault], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitFor(() => {
      if (!existsSync(lockPath)) return false;
      try {
        const value = JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: number };
        return typeof value.pid === "number" && value.pid !== 2_147_483_647;
      } catch {
        return false;
      }
    });
    const recoveredStop = spawnSync(process.execPath, [moteMain, "stop", "--vault", vault], {
      encoding: "utf8",
    });
    assert.equal(recoveredStop.status, 0, recoveredStop.stderr || recoveredStop.stdout);
    await waitForExit(running);
    running = null;
  } finally {
    if (running !== null && running.exitCode === null) running.kill("SIGTERM");
    rmSync(root, { recursive: true, force: true });
  }
});

test("runtime host status opens the shared authorities without starting workers", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-product-runtime-host-"));
  const vault = join(root, "vault");
  try {
    const status = run(runtimeMain, ["status", "--vault", vault]);
    assert.equal(status["state"], "open");
    assert.equal(status["agentId"], "arti");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("product lifecycle init/status/doctor/client add uses a vault outside the source checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-product-lifecycle-"));
  const vault = join(root, "vault");
  try {
    const initialized = run(moteMain, ["init", "--vault", vault]);
    assert.equal(initialized["status"], "ready");
    const status = run(moteMain, ["status", "--vault", vault]);
    assert.equal((status["runtime"] as Record<string, unknown>)["state"], "open");
    const doctor = run(moteMain, ["doctor", "--vault", vault]);
    assert.equal(doctor["vault"], vault);
    const client = run(moteMain, ["client", "add", "client-a", "--vault", vault]);
    assert.equal(client["clientId"], "client-a");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("client add emits a privileged trusted-turn bridge with exact retry semantics", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-trusted-client-bridge-"));
  const vault = join(root, "vault");
  try {
    run(moteMain, ["init", "--vault", vault]);
    const client = run(moteMain, ["client", "add", "client-a", "--vault", vault]) as {
      capabilities: string[];
      trustedBridge: { command: string; args: string[]; protocol: string; operations: string[] };
    };
    assert.deepEqual(client.capabilities, ["context", "trusted_turn_ingestion"]);
    assert.equal(client.trustedBridge.protocol, "jsonl-stdio");
    assert.ok(client.trustedBridge.operations.includes("complete_turn"));

    const begin = runBridge(client.trustedBridge, [{
      op: "begin_turn",
      conversationId: "conversation-bridge",
      turnId: "turn-1",
      query: "Remember the bridge turn.",
      requestedAt: BRIDGE_NOW,
      scope: { kind: "global" },
    }])[0] as { ok: boolean; receipt: Record<string, unknown> };
    assert.equal(begin.ok, true);
    const receipt = begin.receipt;
    const userMessage = {
      messageId: "user-bridge-1",
      role: "user",
      kind: "text",
      content: "Remember the bridge turn.",
      occurredAt: BRIDGE_NOW,
      contentSha256: sha256("Remember the bridge turn."),
    };
    const assistantMessage = {
      messageId: "assistant-bridge-1",
      role: "assistant",
      kind: "text",
      content: "The trusted bridge recorded it.",
      occurredAt: BRIDGE_NOW,
      contentSha256: sha256("The trusted bridge recorded it."),
    };
    const completeRequest = {
      op: "complete_turn",
      receipt,
      userMessage,
      assistantMessage,
      sourceRevision: "bridge-v1",
      occurredAt: BRIDGE_NOW,
    };
    const first = runBridge(client.trustedBridge, [completeRequest])[0] as Record<string, unknown>;
    assert.equal(first.status, "appended");
    const retry = runBridge(client.trustedBridge, [completeRequest])[0] as Record<string, unknown>;
    assert.equal(retry.status, "already_appended");

    const changed = runBridge(client.trustedBridge, [{
      ...completeRequest,
      assistantMessage: {
        ...assistantMessage,
        content: "The bridge recorded a changed payload.",
        contentSha256: sha256("The bridge recorded a changed payload."),
      },
    }])[0] as { ok: boolean; error?: string };
    assert.equal(changed.ok, false);
    assert.match(changed.error ?? "", /already_created|conflict/u);

    const correctedAssistant = {
      ...assistantMessage,
      content: "The trusted bridge recorded the corrected turn.",
      contentSha256: sha256("The trusted bridge recorded the corrected turn."),
    };
    const revised = runBridge(client.trustedBridge, [{
      op: "revise_turn",
      receipt,
      userMessage,
      assistantMessage: correctedAssistant,
      sourceRevision: "bridge-v2",
      occurredAt: BRIDGE_NOW,
      reason: "source_correction",
    }])[0] as Record<string, unknown>;
    assert.equal(revised.status, "appended");
    const revisedRetry = runBridge(client.trustedBridge, [{
      op: "revise_turn",
      receipt,
      userMessage,
      assistantMessage: correctedAssistant,
      sourceRevision: "bridge-v2",
      occurredAt: BRIDGE_NOW,
      reason: "source_correction",
    }])[0] as Record<string, unknown>;
    assert.equal(revisedRetry.status, "already_appended");
    const withdrawn = runBridge(client.trustedBridge, [{
      op: "withdraw",
      interactionId: first.interactionId,
      reason: "owner correction",
      occurredAt: BRIDGE_NOW,
    }])[0] as Record<string, unknown>;
    assert.equal(withdrawn.status, "appended");

    const contextOnly = run(moteMain, ["client", "add", "readonly", "--context-only", "--vault", vault]) as {
      capabilities: string[];
      trustedBridge: unknown;
    };
    assert.deepEqual(contextOnly.capabilities, ["context"]);
    assert.equal(contextOnly.trustedBridge, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("product runtime wiring honors autonomy switches, migrates config, and diagnoses every lane", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-runtime-wiring-"));
  const vault = join(root, "vault");
  const configPath = join(vault, "mote.config.json");
  try {
    run(moteMain, ["init", "--vault", vault]);
    const initial = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, any>;
    const legacy = { ...initial, schemaVersion: 1 } as Record<string, any>;
    delete legacy.providers.generalWake;
    delete legacy.discovery;
    delete legacy.delivery;
    writeFileSync(configPath, JSON.stringify(legacy, null, 2) + "\n", "utf8");
    run(moteMain, ["status", "--vault", vault]);
    const migrated = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, any>;
    assert.equal(migrated.schemaVersion, 3);
    assert.equal(migrated.delivery.kind, "file");

    migrated.autonomy = { memory: false, episode: false, agora: false, generalWake: false, delivery: false, journal: false, continuity: false, learning: false };
    writeFileSync(configPath, JSON.stringify(migrated, null, 2) + "\n", "utf8");
    const disabled = run(moteMain, ["status", "--vault", vault]) as { runtime: Record<string, any> };
    assert.equal(disabled.runtime.memory.enabled, false);
    assert.equal(disabled.runtime.episode.enabled, false);
    assert.equal(disabled.runtime.agora.enabled, false);
    assert.equal(disabled.runtime.generalWake.enabled, false);
    assert.equal(disabled.runtime.delivery.enabled, false);

    const fakeRoute = { endpoint: "http://127.0.0.1:9/v1", model: "fake", apiKeyEnv: "MOTE_FAKE_KEY" };
    const enabledConfig = {
      ...migrated,
      providers: {
        shared: fakeRoute,
        memory: fakeRoute,
        episode: fakeRoute,
        agora: fakeRoute,
        generalWake: fakeRoute,
      },
      autonomy: { memory: true, episode: true, agora: true, generalWake: true, delivery: true, journal: true, continuity: true, learning: false },
      discovery: { searxngEndpoint: "http://127.0.0.1:9/search" },
      delivery: { kind: "file", path: join(vault, "outbox", "delivery.jsonl") },
    };
    writeFileSync(configPath, JSON.stringify(enabledConfig, null, 2) + "\n", "utf8");
    const enabled = run(moteMain, ["status", "--vault", vault]) as { runtime: Record<string, any> };
    assert.equal(enabled.runtime.memory.enabled, true);
    assert.equal(enabled.runtime.episode.enabled, true);
    assert.equal(enabled.runtime.agora.available, true);
    assert.equal(enabled.runtime.generalWake.available, true);
    assert.equal(enabled.runtime.delivery.available, true);

    const doctor = run(moteMain, ["doctor", "--vault", vault]) as { providers: Record<string, any>; clients: unknown; lanes: Record<string, any> };
    assert.equal(doctor.providers.memory.apiKeyConfigured, false);
    assert.equal(doctor.lanes["delivery.sqlite"].status, "ok");
    assert.doesNotMatch(JSON.stringify(doctor), /fake-secret/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("doctor fails the Learning lane when SQLite is intact but the authority schema is invalid", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-learning-doctor-"));
  const vault = join(root, "vault");
  try {
    run(moteMain, ["init", "--vault", vault]);
    const db = new DatabaseSync(join(vault, "learning.sqlite"));
    try {
      db.exec("CREATE TABLE wrong_schema(value TEXT)");
    } finally {
      db.close();
    }
    const doctor = run(moteMain, ["doctor", "--vault", vault]) as {
      lanes: Record<string, { status?: string; error?: string }>;
    };
    assert.equal(doctor.lanes["learning.sqlite"]?.status, "failed");
    assert.match(
      doctor.lanes["learning.sqlite"]?.error ?? "",
      /mote_learning_schema_invalid|no such table/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("release audit is self-consistent in both engineering and clean snapshot repositories", () => {
  const audit = spawnSync(process.execPath, [releaseScript, "audit"], { encoding: "utf8" });
  const report = JSON.parse(audit.stdout) as {
    repositoryBlockers: Array<{ code: string }>;
    snapshotBlockers: Array<{ code: string }>;
    classifications: {
      internal: string[];
      generatedPublicMetadata: string[];
      unknown: string[];
    };
  };
  const hasEngineeringOnlyFiles = report.classifications.internal.length > 0;
  assert.deepEqual(report.classifications.unknown, []);
  assert.equal(audit.status === 0, !hasEngineeringOnlyFiles);
  if (hasEngineeringOnlyFiles) {
    assert.ok(
      report.repositoryBlockers.some((entry) => entry.code === "internal_tracked_files"),
    );
  } else {
    assert.deepEqual(report.repositoryBlockers, []);
  }
  assert.deepEqual(report.snapshotBlockers, []);

  const root = mkdtempSync(join(tmpdir(), "mote-public-snapshot-"));
  try {
    const snapshotDir = join(root, "snapshot");
    const snapshot = spawnSync(process.execPath, [releaseScript, "snapshot", snapshotDir], { encoding: "utf8" });
    assert.equal(snapshot.status, 0, snapshot.stderr);
    const design = readFileSync(join(snapshotDir, "docs", "design", "visual-direction-exploration.md"), "utf8");
    assert.doesNotMatch(design, /private Delos source|frozen private Delos baseline/iu);
    const release = readFileSync(join(snapshotDir, "scripts", "release-mote.mjs"), "utf8");
    assert.doesNotMatch(release, /dolenmave|bot-mvp|private Delos source/iu);
    const snapshotReport = JSON.parse(readFileSync(join(snapshotDir, "PUBLIC-SNAPSHOT-REPORT.json"), "utf8")) as {
      fileCount: number;
      files: string[];
      preflight: { blockers: unknown[]; snapshotDecision: string };
    };
    assert.equal(snapshotReport.fileCount, snapshotReport.files.length);
    assert.deepEqual(snapshotReport.preflight.blockers, []);
    assert.equal(snapshotReport.preflight.snapshotDecision, "candidate_pass");
    assert.ok(snapshotReport.files.includes("docs/design/visual-direction-exploration.md"));

    assert.equal(spawnSync("git", ["init"], { cwd: snapshotDir, encoding: "utf8" }).status, 0);
    assert.equal(spawnSync("git", ["add", "."], { cwd: snapshotDir, encoding: "utf8" }).status, 0);
    const selfAudit = spawnSync(
      process.execPath,
      [join(snapshotDir, "scripts", "release-mote.mjs"), "audit"],
      { cwd: snapshotDir, encoding: "utf8" },
    );
    assert.equal(selfAudit.status, 0, selfAudit.stderr || selfAudit.stdout);
    const selfReport = JSON.parse(selfAudit.stdout) as {
      repositoryBlockers: unknown[];
      classifications: { generatedPublicMetadata: string[] };
    };
    assert.deepEqual(selfReport.repositoryBlockers, []);
    assert.deepEqual(
      selfReport.classifications.generatedPublicMetadata,
      ["PUBLIC-SNAPSHOT-REPORT.json"],
    );

    const occupied = join(root, "occupied");
    mkdirSync(occupied);
    writeFileSync(join(occupied, "stale.txt"), "stale", "utf8");
    const refused = spawnSync(process.execPath, [releaseScript, "snapshot", occupied], { encoding: "utf8" });
    assert.notEqual(refused.status, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("snapshot refuses a sensitive allowlisted file even when repository history is irrelevant", () => {
  const fixture = mkdtempSync(join(tmpdir(), "mote-release-fixture-"));
  const output = mkdtempSync(join(tmpdir(), "mote-release-output-"));
  try {
    mkdirSync(join(fixture, "scripts"), { recursive: true });
    writeFileSync(
      join(fixture, "scripts", "release-mote.mjs"),
      readFileSync(releaseScript, "utf8"),
      "utf8",
    );
    writeFileSync(
      join(fixture, "mote-public-surface.json"),
      JSON.stringify({
        schemaVersion: 1,
        files: ["README.md", "scripts/release-mote.mjs"],
      }),
      "utf8",
    );
    writeFileSync(
      join(fixture, "README.md"),
      "fixture secret " + "sk-" + "proj-" + "publication-gate-regression",
      "utf8",
    );
    assert.equal(spawnSync("git", ["init"], { cwd: fixture, encoding: "utf8" }).status, 0);
    assert.equal(spawnSync("git", ["add", "."], { cwd: fixture, encoding: "utf8" }).status, 0);

    const snapshot = spawnSync(
      process.execPath,
      [join(fixture, "scripts", "release-mote.mjs"), "snapshot", output],
      { encoding: "utf8" },
    );
    assert.notEqual(snapshot.status, 0);
    assert.match(snapshot.stderr, /snapshot blocked by public-surface preflight: private_key:README\.md/u);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
    rmSync(output, { recursive: true, force: true });
  }
});
