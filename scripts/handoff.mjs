import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = resolve(import.meta.dirname, "..");
const runtime = join(root, "mote-build/adapters/runtime/mote");
const vault = mkdtempSync(join(tmpdir(), "mote-handoff-"));
const note = process.argv[2] ?? "Project Finch uses mint green labels.";
const query = process.argv[3] ?? note;
const paths = ["--memory-db", join(vault, "memory.sqlite"), "--interest-db",
  join(vault, "interests.sqlite"), "--current-db", join(vault, "current.sqlite"),
  "--episode-db", join(vault, "episodes.sqlite"),
  "--continuity-db", join(vault, "continuity.sqlite"),
  "--evidence-db", join(vault, "evidence.sqlite"),
  "--persona", join(root, "personas/arti")];

function local(program, args) {
  return JSON.parse(execFileSync(process.execPath, [join(runtime, program), ...args], { encoding: "utf8" }));
}

const client = new Client({ name: "client-b", version: "1.0" });
try {
  const owner = (command, value) => local("owner-main.js", ["--vault", vault, command, value]);
  const first = new Client({ name: "client-a", version: "1.0" });
  let memoryId;
  try {
    await first.connect(new StdioClientTransport({ command: process.execPath,
      args: [join(runtime, "mcp-main.js"), ...paths, "--agent", "client-a", "--allow-proposals"] }));
    const proposed = await first.callTool({ name: "mote_propose_memory", arguments: { text: note } });
    assert.ok(!proposed.isError);
    const receipt = JSON.parse(proposed.content[0].text);
    assert.equal(receipt.status, "pending");
    memoryId = receipt.memoryId;
    console.log("Client A proposed:", note);
  } finally { await first.close(); }
  const before = local("context-main.js", [...paths, "--agent", "client-b", "--query", query]);
  assert.equal(before.context.memory.status, "ok");
  assert.equal(before.context.memory.memories.length, 0);
  const pending = local("owner-main.js", ["--vault", vault, "list"]);
  assert.ok(pending.some(m => m.memoryId === memoryId && m.text === note && m.approval === "candidate"));
  owner("confirm", memoryId);
  console.log("Owner confirmed the exact pending note.");
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [join(runtime, "mcp-main.js"), ...paths, "--agent", "client-b"] }));
  async function recall() {
    const reply = await client.callTool({ name: "mote_context", arguments: { query } });
    assert.ok(!reply.isError && reply.content[0]?.type === "text");
    const context = JSON.parse(reply.content[0].text).context;
    assert.equal(context.memory.status, "ok");
    return context;
  }
  const b = await recall();
  const activities = local("continuity-main.js", [
    "--db",
    join(vault, "continuity.sqlite"),
    "activities",
  ]);
  assert.ok(
    activities.some(
      view =>
        view.record?.kind === "recall" &&
        view.record?.identity?.agentId === "client-b" &&
        view.lifecycle?.hidden === false,
    ),
    "a successful MCP context handoff must leave a recall Activity receipt",
  );
  assert.deepEqual((await client.listTools()).tools.map(t => t.name), ["mote_context", "mote_history"]);
  assert.ok(b.memory.memories.some(m => m.id === memoryId && m.body === note));
  const cli = local("context-main.js", [...paths, "--agent", "client-b", "--query", query]);
  assert.deepEqual(b.memory.memories, cli.context.memory.memories);
  console.log("Client B (MCP):", b.memory.memories[0].body);
  const { interestId } = owner("follow", "Bird migration");
  assert.ok((await recall()).interests.records.some(i => i.id === interestId));
  owner("pause", interestId);
  assert.ok(!(await recall()).interests.records.some(i => i.id === interestId));
  owner("resume", interestId);
  assert.ok((await recall()).interests.records.some(i => i.id === interestId));
  owner("retire", memoryId);
  assert.ok(!(await recall()).memory.memories.some(m => m.id === memoryId));
  console.log("Owner retired the note. Client B verified it left recall.");
} finally {
  try { await client.close(); } finally { rmSync(vault, { recursive: true, force: true }); }
}
