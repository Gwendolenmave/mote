import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { startMoteWebServer } from "../adapters/runtime/mote/web-server.js";

test("local owner console exposes the vault without opening a remote listener", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-web-"));
  const handle = await startMoteWebServer({
    vaultPath: join(root, "vault"),
    personaRoot: resolve("personas", "arti"),
    agentId: "test-owner",
    port: 0,
  });
  const base = `http://${handle.host}:${handle.port}`;

  try {
    assert.equal(handle.host, "127.0.0.1");
    const page = await fetch(base + "/");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /owner console/u);
    const csp = page.headers.get("content-security-policy") ?? "";
    assert.match(csp, /frame-ancestors 'none'/u);
    assert.match(csp, /style-src 'self' https:\/\/fonts\.googleapis\.com/u);
    assert.match(csp, /font-src 'self' https:\/\/fonts\.gstatic\.com data:/u);

    const mascot = await fetch(base + "/assets/mascot/mote-neutral.svg");
    assert.equal(mascot.status, 200);
    assert.match(mascot.headers.get("content-type") ?? "", /image\/svg\+xml/u);
    assert.match(await mascot.text(), /<svg/u);

    const traversal = await fetch(base + "/assets/%2e%2e/%2e%2e/package.json");
    assert.equal(traversal.status, 404);

    const session = await fetch(base + "/api/session");
    assert.equal(session.status, 200);
    const sessionBody = await session.json() as { token: string; localOnly: boolean };
    assert.equal(sessionBody.localOnly, true);
    assert.ok(sessionBody.token.length > 20);

    const forbidden = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ domain: "memory", action: "remember", body: "must not write" }),
    });
    assert.equal(forbidden.status, 403);

    const write = await fetch(base + "/api/action", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-mote-console-token": sessionBody.token,
        origin: base,
      },
      body: JSON.stringify({
        domain: "memory",
        action: "remember",
        body: "The owner console writes through the governed memory authority.",
      }),
    });
    assert.equal(write.status, 200);

    const post = (payload: Record<string, unknown>) => fetch(base + "/api/action", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-mote-console-token": sessionBody.token,
        origin: base,
      },
      body: JSON.stringify(payload),
    });
    assert.equal((await post({ domain: "projects", action: "create", projectId: "finch", name: "Project Finch" })).status, 200);
    assert.equal((await post({ domain: "current", action: "add", value: "Preparing the public demo" })).status, 200);
    assert.equal((await post({ domain: "interests", action: "follow", topic: "Portable context" })).status, 200);
    assert.equal((await post({ domain: "episodes", action: "add", title: "First console check", summary: "The local owner console was exercised." })).status, 200);
    const context = await fetch(base + "/api/context?query=portable%20context");
    assert.equal(context.status, 200);

    const state = await fetch(base + "/api/state");
    assert.equal(state.status, 200);
    const stateBody = await state.json() as {
      counts: { memories: number; retrievableMemories: number; projects: number; activities: number; episodes: number };
      memory: { records: Array<{ body: string; approvalState: string }> };
      continuity: { activities: Array<{ activityId?: string }> };
    };
    assert.equal(stateBody.counts.memories, 1);
    assert.equal(stateBody.counts.retrievableMemories, 1);
    assert.equal(stateBody.counts.projects, 1);
    assert.equal(stateBody.counts.episodes, 1);
    assert.ok(stateBody.counts.activities >= 1);
    assert.equal(stateBody.memory.records[0]?.approvalState, "owner_confirmed");
    assert.match(stateBody.memory.records[0]?.body ?? "", /governed memory authority/u);
    const activityId = stateBody.continuity.activities[0]?.activityId;
    assert.ok(activityId);
    assert.equal((await post({ domain: "continuity", action: "hide", activityId })).status, 200);
    assert.equal((await post({ domain: "backup", action: "create" })).status, 200);
  } finally {
    await handle.close();
    rmSync(root, { recursive: true, force: true });
  }
});
