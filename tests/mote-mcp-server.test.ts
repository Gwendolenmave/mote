import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import {
  MOTE_CONTEXT_TOOL,
  createMoteMcpServer,
  parseMoteContextToolArguments,
} from "../adapters/runtime/mote/mcp-server.js";
import { MoteLocalRuntime } from "../adapters/runtime/mote/local-runtime.js";

test("MCP surface exposes one bounded provider-neutral context tool", () => {
  assert.equal(MOTE_CONTEXT_TOOL.name, "mote_context");
  assert.equal(MOTE_CONTEXT_TOOL.inputSchema.type, "object");
  assert.deepEqual(MOTE_CONTEXT_TOOL.inputSchema.required, ["query"]);
  assert.equal(MOTE_CONTEXT_TOOL.inputSchema.additionalProperties, false);
});

test("MCP callers cannot override the authority clock", () => {
  assert.throws(() => parseMoteContextToolArguments({
    query: "today", nowIso: "2026-12-02T00:00:00Z",
  }), /unknown_field/u);
});

test("MCP arguments use the injected clock when time is omitted", () => {
  const parsed = parseMoteContextToolArguments(
    { query: "portable context" },
    () => new Date("2026-12-02T12:34:56.000Z"),
  );
  assert.equal(parsed.nowIso, "2026-12-02T12:34:56.000Z");
  assert.deepEqual(parsed.activeScopes, []);
});

test("MCP arguments fail closed on unknown fields and malformed modes", () => {
  assert.throws(
    () => parseMoteContextToolArguments({ query: "x", surprise: true }),
    /mote_mcp_arguments_unknown_field/u,
  );
  assert.throws(
    () => parseMoteContextToolArguments({
      query: "x",
      activeModes: ["study-mode", "study-mode"],
    }),
    /mote_mcp_modes_duplicate/u,
  );
  assert.throws(
    () => parseMoteContextToolArguments({
      query: "x",
      activeModes: ["../../escape"],
    }),
    /mote_mcp_modes_invalid/u,
  );
});


test("MCP active scopes are explicit, bounded, and deduplicated", () => {
  const parsed = parseMoteContextToolArguments(
    {
      query: "portable context",
      activeScopes: [
        { kind: "project", id: "mote" },
        { kind: "domain", id: "research" },
      ],
    },
    () => new Date("2026-12-02T12:34:56.000Z"),
  );
  assert.deepEqual(parsed.activeScopes, [
    { kind: "project", id: "mote" },
    { kind: "domain", id: "research" },
  ]);

  assert.throws(
    () => parseMoteContextToolArguments({
      query: "x",
      activeScopes: [{ kind: "domain" }],
    }),
    /mote_mcp_scopes_invalid/u,
  );
  assert.throws(
    () => parseMoteContextToolArguments({
      query: "x",
      activeScopes: [
        { kind: "project", id: "mote" },
        { kind: "project", id: "mote" },
      ],
    }),
    /mote_mcp_scopes_duplicate/u,
  );
  assert.throws(
    () => parseMoteContextToolArguments({
      query: "x",
      activeScopes: [{ kind: "global" }],
    }),
    /mote_mcp_scopes_invalid/u,
  );
});

async function callContext(runtime: MoteLocalRuntime): Promise<void> {
  const server = createMoteMcpServer(runtime);
  const client = new Client({ name: "mote-restart-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const result = await client.callTool({
      name: "mote_context",
      arguments: { query: "restart continuity" },
    });
    assert.equal(result.isError, undefined);
  } finally {
    await client.close();
    await server.close();
  }
}

function runtimeOptions(root: string) {
  return {
    memoryDbPath: join(root, "memory.sqlite"),
    currentDbPath: join(root, "current.sqlite"),
    interestDbPath: join(root, "interests.sqlite"),
    episodeDbPath: join(root, "episodes.sqlite"),
    continuityDbPath: join(root, "continuity.sqlite"),
    personaRoot: resolve("personas", "arti"),
    agentId: "arti",
  } as const;
}

test("MCP context survives a server restart in the same vault", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-mcp-restart-"));
  try {
    const first = new MoteLocalRuntime(runtimeOptions(root));
    await callContext(first);
    first.close();

    const second = new MoteLocalRuntime(runtimeOptions(root));
    try {
      await callContext(second);
    } finally {
      second.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("independent MCP hosts can both execute their local first turn", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-mcp-hosts-"));
  const first = new MoteLocalRuntime(runtimeOptions(root));
  const second = new MoteLocalRuntime(runtimeOptions(root));
  try {
    await Promise.all([callContext(first), callContext(second)]);
  } finally {
    first.close();
    second.close();
    rmSync(root, { recursive: true, force: true });
  }
});
