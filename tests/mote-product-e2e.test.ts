import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SqliteMoteContinuityStore } from "../adapters/continuity/sqlite/mote-continuity-store.js";

const root = resolve(import.meta.dirname, "..", "..");
const bin = join(root, "bin", "mote.mjs");
const runtime = resolve(import.meta.dirname, "..", "adapters", "runtime", "mote");
const ownerMain = join(runtime, "owner-main.js");
const timelineMain = join(runtime, "timeline-main.js");
const continuityMain = join(runtime, "continuity-main.js");

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function runJson(main: string, args: readonly string[], cwd = root): any {
  const result = spawnSync(process.execPath, [main, ...args], { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

function runBin(args: readonly string[], cwd = root): any {
  return runJson(bin, args, cwd);
}

function runJsonAsync(main: string, args: readonly string[], cwd = root): Promise<any> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [main, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("error", rejectRun);
    child.on("exit", (code) => {
      if (code !== 0) rejectRun(new Error(stderr || stdout || `process exited ${String(code)}`));
      else {
        try { resolveRun(JSON.parse(stdout)); } catch (error) { rejectRun(error); }
      }
    });
  });
}

function runBridge(bridge: { command: string; args: string[] }, requests: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  const result = spawnSync(bridge.command, bridge.args, {
    cwd: root,
    input: requests.map((request) => JSON.stringify(request)).join("\n") + "\n",
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim().split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

async function waitFor<T>(read: () => T | Promise<T>, ready: (value: T) => boolean, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let current = await read();
  while (!ready(current) && Date.now() < deadline) {
    await delay(500);
    current = await read();
  }
  assert.equal(ready(current), true, "product E2E timed out waiting for shipped lane output");
  return current;
}

async function fakeProvider(): Promise<{ readonly endpoint: string; readonly requests: string[]; readonly close: () => Promise<void> }> {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages?: Array<{ content?: string }> };
      const instruction = body.messages?.[1]?.content ?? "";
      requests.push(instruction);
      let output: Record<string, unknown>;
      if (instruction.includes("isolated Mote Memory")) {
        output = {
          decision: "propose",
          body: "Project Finch maps use teal.",
          basis: "explicit",
          claims: [{ claimText: "Project Finch maps use teal.", evidenceSide: "user", evidenceExcerpt: "Project Finch maps use teal." }],
        };
      } else if (instruction.includes("isolated Mote Episode")) {
        const marker = "\n\nDATA:\n";
        const data = JSON.parse(instruction.slice(instruction.indexOf(marker) + marker.length)) as { messageIds?: string[] };
        output = {
          decision: "publish",
          title: "Finch decision",
          summary: "The Finch map color was chosen.",
          claims: [{ text: "The Finch map color was chosen.", evidenceRefs: [data.messageIds?.[0] ?? "missing"] }],
        };
      } else if (instruction.includes("General Wake is not a user turn")) {
        output = { decision: "SEND", text: "Mote proactive delivery" };
      } else if (instruction.includes("Daily Journal")) {
        output = { body: "The product E2E recorded a daily journal." };
      } else if (instruction.includes("continuity projection")) {
        output = { body: "The product E2E preserved long continuity." };
      } else {
        output = { decision: "NO_ACTION" };
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
    });
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    endpoint: `http://127.0.0.1:${address.port}/v1/chat/completions`,
    requests,
    close: () => new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose())),
  };
}

async function callMcpContext(binding: { command: string; args: string[] }, query: string): Promise<{ context: Record<string, any>; history?: Record<string, any> }> {
  const client = new Client({ name: "product-e2e-client", version: "1.0.0" });
  const transport = new StdioClientTransport({ command: binding.command, args: binding.args });
  try {
    await client.connect(transport);
    const contextResult = await client.callTool({ name: "mote_context", arguments: { query } });
    assert.equal(contextResult.isError, undefined);
    const contextContent = contextResult.content as Array<{ type?: string; text?: string }>;
    const context = JSON.parse(String(contextContent[0]?.type === "text" ? contextContent[0].text : "{}")) as { context: Record<string, any> };
    const historyResult = await client.callTool({ name: "mote_history", arguments: { text: "Project Finch", scope: { kind: "global" }, maxTurns: 8, maxChars: 8000 } });
    assert.equal(historyResult.isError, undefined);
    const historyContent = historyResult.content as Array<{ type?: string; text?: string }>;
    const history = JSON.parse(String(historyContent[0]?.type === "text" ? historyContent[0].text : "{}")) as Record<string, any>;
    return { context: context.context, history };
  } finally {
    await client.close();
  }
}

test("clean package/bin and shipped product path complete one continuity loop", async () => {
  const rootTemp = mkdtempSync(join(tmpdir(), "mote-product-e2e-"));
  const vault = join(rootTemp, "vault");
  const restored = join(rootTemp, "restored");
  const packDir = join(rootTemp, "pack");
  const extractDir = join(rootTemp, "extract");
  mkdirSync(packDir);
  mkdirSync(extractDir);
  const provider = await fakeProvider();
  let started: ReturnType<typeof spawn> | null = null;
  try {
    const npmExecPath = process.env.npm_execpath;
    const npm = npmExecPath === undefined ? (process.platform === "win32" ? "npm.cmd" : "npm") : process.execPath;
    const npmArgs = npmExecPath === undefined ? ["pack", "--json", "--pack-destination", packDir] : [npmExecPath, "pack", "--json", "--pack-destination", packDir];
    const packed = spawnSync(npm, npmArgs, { cwd: root, encoding: "utf8", ...(process.platform === "win32" && npmExecPath === undefined ? { shell: true } : {}) });
    assert.equal(packed.status, 0, (packed.error?.message ?? packed.stderr) || packed.stdout);
    const packageInfo = JSON.parse(packed.stdout) as Array<{ filename: string; files: Array<{ path: string }> }>;
    assert.ok(packageInfo[0]?.files.some((file) => file.path === "bin/mote.mjs"));
    assert.ok(packageInfo[0]?.files.some((file) => file.path.endsWith("adapters/runtime/mote/mote-main.js")));
    const tarball = join(packDir, packageInfo[0]!.filename);
    const extracted = spawnSync("tar", ["-xzf", tarball, "-C", extractDir], { encoding: "utf8" });
    assert.equal(extracted.status, 0, extracted.stderr || extracted.stdout);
    const extractedBin = join(extractDir, "package", "bin", "mote.mjs");
    runJson(extractedBin, ["init", "--vault", join(rootTemp, "packed-vault")], extractDir);

    runBin(["init", "--vault", vault]);
    const clientA = runBin(["client", "add", "client-a", "--vault", vault]) as { trustedBridge: { command: string; args: string[] }; mcpServer: { command: string; args: string[] } };
    const now = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
    const begin = runBridge(clientA.trustedBridge, [{ op: "begin_turn", conversationId: "e2e-conversation", turnId: "e2e-turn", query: "Project Finch maps use teal.", requestedAt: now, scope: { kind: "global" } }])[0] as { receipt: Record<string, unknown> };
    runBridge(clientA.trustedBridge, [{
      op: "complete_turn",
      receipt: begin.receipt,
      userMessage: { messageId: "e2e-user", role: "user", kind: "text", content: "Project Finch maps use teal.", occurredAt: now, contentSha256: sha256("Project Finch maps use teal.") },
      assistantMessage: { messageId: "e2e-assistant", role: "assistant", kind: "text", content: "Recorded the Finch map color.", occurredAt: now, contentSha256: sha256("Recorded the Finch map color.") },
      sourceRevision: "e2e-v1",
      occurredAt: now,
    }]);

    const configPath = join(vault, "mote.config.json");
    const config = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, any>;
    const route = { endpoint: provider.endpoint, model: "fake", apiKeyEnv: "MOTE_FAKE_KEY" };
    config.providers = { shared: route, memory: route, episode: route, agora: route, generalWake: route, journal: route, continuity: route, learning: route };
    config.autonomy = { memory: true, episode: true, agora: false, generalWake: true, delivery: true, journal: true, continuity: true, learning: false };
    config.delivery = { kind: "file", path: join(vault, "outbox", "delivery.jsonl") };
    config.journal = { timezone: "UTC" };
    writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");

    started = spawn(process.execPath, [bin, "start", "--vault", vault], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    await waitFor(() => runJsonAsync(ownerMain, ["--vault", vault, "list"]), (memories) => Array.isArray(memories) && memories.some((memory) => memory.approval === "candidate"), 20_000);
    await waitFor(() => runJsonAsync(timelineMain, ["--db", join(vault, "episodes.sqlite"), "list"]), (episodes) => Array.isArray(episodes) && episodes.length >= 1, 20_000);
    await waitFor(() => existsSync(join(vault, "outbox", "delivery.jsonl")) ? readFileSync(join(vault, "outbox", "delivery.jsonl"), "utf8") : "", (outbox) => outbox.includes("Mote proactive delivery"), 20_000);
    await waitFor(() => runJsonAsync(continuityMain, ["--db", join(vault, "continuity.sqlite"), "journals"]), (journals) => Array.isArray(journals) && journals.length >= 1, 20_000);
    runJson(bin, ["stop", "--vault", vault]);
    await new Promise<void>((resolveExit) => started?.once("exit", () => resolveExit()));
    started = null;

    const memories = runJson(ownerMain, ["--vault", vault, "list"]);
    const candidate = memories.find((memory: any) => memory.approval === "candidate");
    assert.ok(candidate?.memoryId);
    runJson(ownerMain, ["--vault", vault, "confirm", candidate.memoryId]);
    const clientB = runBin(["client", "add", "client-b", "--vault", vault]) as { mcpServer: { command: string; args: string[] } };
    const recalled = await callMcpContext(clientB.mcpServer, "Project Finch maps");
    assert.ok(recalled.context.memory.memories.some((memory: any) => memory.body === "Project Finch maps use teal."));
    assert.equal(recalled.history?.excerpts.length, 1);
    assert.equal(runJson(timelineMain, ["--db", join(vault, "episodes.sqlite"), "list"]).length, 1);
    assert.ok(runJson(continuityMain, ["--db", join(vault, "continuity.sqlite"), "journals"]).length >= 1);
    const continuity = new SqliteMoteContinuityStore(join(vault, "continuity.sqlite"));
    try {
      const projections = continuity.readContinuityProjections(10);
      assert.ok(projections.length >= 2, JSON.stringify({ keys: projections.map((projection) => projection.key), providerRequests: provider.requests.map((request) => request.slice(0, 90)) }));
      assert.ok(projections.some((projection) => projection.key.startsWith("week:")));
      assert.ok(projections.some((projection) => projection.key.startsWith("month:")));
    } finally { continuity.close(); }
    assert.ok(readFileSync(join(vault, "outbox", "delivery.jsonl"), "utf8").includes("Mote proactive delivery"));

    const backup = join(rootTemp, "backup");
    runBin(["backup", "--vault", vault, "--to", backup]);
    runBin(["restore", "--from", backup, "--to", restored]);
    runBin(["init", "--vault", restored]);
    const doctor = runBin(["doctor", "--vault", restored]);
    assert.equal(doctor.backup.semanticAuthoritiesPresent, true);
    const clientC = runBin(["client", "add", "client-c", "--vault", restored]) as { mcpServer: { command: string; args: string[] } };
    const restoredContext = await callMcpContext(clientC.mcpServer, "Project Finch maps");
    assert.ok(restoredContext.context.memory.memories.some((memory: any) => memory.body === "Project Finch maps use teal."));
  } finally {
    if (started !== null) {
      started.kill("SIGTERM");
    }
    await provider.close();
    rmSync(rootTemp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
