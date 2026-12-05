import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MoteExplorer } from "../adapters/discovery/explorer.js";
import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";
import type { FetchText } from "../adapters/discovery/public-html.js";

test("discovery is budgeted across restarts; only delivered reading windows can become notes", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-reading-"));
  const db = join(root, "interests.sqlite");
  let store = new SqliteMoteInterestStore(db);
  const interest = createOwnerInterest("Birds");
  const feed = "https://example.org/feed";
  const fetchText: FetchText = async url => ({
    originalUrl: url, finalUrl: url, redirectChain: [], statusCode: 200,
    contentEncoding: null, transferBytes: 120, decodedBytes: 120, completeness: "complete",
    contentType: url === feed ? "application/atom+xml" : "text/html",
    text: url === feed ? '<entry><title>Migration</title><link href="/migration"/></entry>' : "<p>Birds migrate in spring.</p>",
  });
  try {
    store.append([{ eventId: "follow", schemaVersion: 1, occurredAt: new Date().toISOString(),
      event: { type: "interest_created", interestId: interest.id, topic: interest.topic, origin: interest.origin } }]);
    let explorer = new MoteExplorer(store, "reader", fetchText);
    const found = await explorer.discover(interest.id, feed, "Where do birds go?");
    assert.ok("runId" in found);
    const run = found.runId!;
    await assert.rejects(explorer.read(run, "not-a-candidate"), /not_discovered/);
    const page = await explorer.read(run, found.candidates![0]!.id);
    assert.match(page.excerpt, /spring/);
    store.close();
    store = new SqliteMoteInterestStore(db);
    explorer = new MoteExplorer(store, "reader", fetchText);
    await assert.rejects(new MoteExplorer(store, "other", fetchText).read(run, page.sourceId), /unknown/);
    assert.throws(() => explorer.note(run, "not-delivered", "Birds migrate."), /not_delivered/);
    explorer.note(run, page.windowId, "Birds migrate in spring.");
    explorer.note(run, page.windowId, "Birds migrate in spring.");
    const fork = explorer.fork(run, "Migration timing", "How does daylight affect timing?");
    assert.deepEqual(store.readInterests().find(i => i.id === fork.id)?.origin,
      { kind: "agent_chosen", agentId: "reader", fromNoteId: "reading:" + run });
    assert.equal(store.readNotes().length, 1);
    assert.equal(store.readInterests().find(i => i.id === interest.id)?.sourceRefs[0], "https://example.org/migration");
    assert.equal((await explorer.discover(interest.id, feed, "More birds?")).decision, "DEFER");
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test("a wake chooses a source, reads a discovered item, records evidence and defers the next wake", async () => {
  const store = new SqliteMoteInterestStore(":memory:");
  let fetches = 0;
  const fetchText: FetchText = async url => {
    fetches++;
    const isFeed = url.endsWith("/rss");
    return { originalUrl: url, finalUrl: url, redirectChain: [], statusCode: 200,
      contentEncoding: null, transferBytes: 100, decodedBytes: 100, completeness: "complete",
      contentType: isFeed ? "application/rss+xml" : "text/html",
      text: isFeed ? "<rss><item><title>Swifts return</title><link>https://example.org/swifts</link></item></rss>" : "<p>Swifts returned in April.</p>" };
  };
  const explorer = new MoteExplorer(store, "birdwatcher", fetchText);
  let calls = 0;
  async function ask(_instruction: string, data: unknown): Promise<Record<string, unknown>> {
    calls++;
    if (calls === 1) return { decision: "READ", feed: "https://example.org/rss", question: "When did swifts return?" };
    if (calls === 2) return { id: (data as {candidates: {id: string}[]}).candidates[0]!.id };
    assert.match((data as {excerpt: string}).excerpt, /April/);
    return { body: "Swifts returned in April." };
  }
  try {
    assert.equal(await explorer.wake(ask), "NO_ACTION");
    const interest = createOwnerInterest("Swifts");
    store.append([{ eventId: "follow", occurredAt: new Date().toISOString(), schemaVersion: 1,
      event: { type: "interest_created", topic: interest.topic, origin: interest.origin, interestId: interest.id } }]);
    assert.equal(await explorer.wake(ask), "READ");
    assert.equal(await explorer.wake(ask), "DEFER");
    assert.equal(calls, 3);
    assert.equal(fetches, 2);
    assert.equal(store.readNotes()[0]?.body, "Swifts returned in April.");
  } finally { store.close(); }
});
