import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { MoteExplorer } from "../adapters/discovery/explorer.js";
import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import type { FetchText } from "../adapters/discovery/public-html.js";
import { createOwnerInterest } from "../core/domain/interest.js";

test("Delos parity: interrupted article fetch resumes from durable selected source after restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agora-recovery-"));
  const db = join(root, "interests.sqlite");
  const feed = "https://example.org/feed";
  const article = "https://example.org/story";

  let store = new SqliteMoteInterestStore(db);
  const interest = createOwnerInterest("Bird migration");
  assert.equal(
    store.append([{
      schemaVersion: 1,
      eventId: "interest-created",
      occurredAt: "2026-12-02T00:00:00.000Z",
      event: {
        type: "interest_created",
        interestId: interest.id,
        topic: interest.topic,
        origin: interest.origin,
      },
    }]).status,
    "appended",
  );

  let failArticle = true;
  const firstFetch: FetchText = async (url) => {
    if (url === feed) {
      return {
        originalUrl: feed,
        finalUrl: feed,
        redirectChain: [],
        statusCode: 200,
        contentType: "application/rss+xml",
        contentEncoding: null,
        transferBytes: 100,
        decodedBytes: 100,
        text: `<rss><item><title>Migration story</title><link>${article}</link></item></rss>`,
        completeness: "complete",
      };
    }
    if (url === article && failArticle) {
      failArticle = false;
      throw new Error("synthetic_transport_failure");
    }
    throw new Error("unexpected_url");
  };

  let explorer = new MoteExplorer(store, "reader-a", firstFetch);
  const found = await explorer.discover(
    interest.id,
    feed,
    "Where do the birds migrate?",
  );
  assert.ok("runId" in found);
  if (!("runId" in found)) return;
  const sourceId = found.candidates[0]?.id;
  assert(sourceId);

  await assert.rejects(
    explorer.read(found.runId, sourceId),
    /synthetic_transport_failure/u,
  );
  assert.equal(store.getRun(found.runId, "reader-a").phase, "reading");

  store.close();

  const recoveredFetch: FetchText = async (url) => {
    assert.equal(url, article, "restart must re-fetch the persisted selected URL");
    return {
      originalUrl: article,
      finalUrl: article,
      redirectChain: [],
      statusCode: 200,
      contentType: "text/html",
      contentEncoding: null,
      transferBytes: 120,
      decodedBytes: 120,
      text: "<article><p>Birds migrate south in autumn.</p></article>",
      completeness: "complete",
    };
  };

  store = new SqliteMoteInterestStore(db);
  explorer = new MoteExplorer(store, "reader-a", recoveredFetch);
  try {
    const receipt = await explorer.read(found.runId, sourceId);
    assert.match(receipt.excerpt, /migrate south/u);
    assert.equal(receipt.sourceUrl, article);
    assert.equal(store.getRun(found.runId, "reader-a").phase, "delivered");

    const repeated = await explorer.read(found.runId, sourceId);
    assert.deepEqual(repeated, receipt, "delivered receipt is replay-idempotent");

    explorer.note(found.runId, receipt.windowId, "Birds migrate south in autumn.");
    assert.equal(store.readNotes().length, 1);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
