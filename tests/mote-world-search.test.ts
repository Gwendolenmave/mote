import assert from "node:assert/strict";
import test from "node:test";

import { MoteExplorer } from "../adapters/discovery/explorer.js";
import { SearxngMoteWorldSearch } from "../adapters/discovery/searxng-search.js";
import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";

test("SearXNG adapter maps bounded JSON results and rejects disabled JSON API", async () => {
  const requests: string[] = [];
  const search = new SearxngMoteWorldSearch({
    endpoint: "http://127.0.0.1:8080/search",
    fetchImpl: async (url) => {
      requests.push(url);
      return new Response(JSON.stringify({
        results: [
          {
            url: "https://example.test/article#fragment",
            title: "Example result",
            content: "A bounded result snippet.",
            publishedDate: "2026-12-01",
          },
        ],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const results = await search.search({
    query: "portable AI context",
    limit: 5,
  });
  assert.equal(results.length, 1);
  assert.equal(results[0]?.url, "https://example.test/article");
  assert.equal(results[0]?.title, "Example result");
  assert.match(requests[0]!, /format=json/u);
  assert.match(requests[0]!, /safesearch=1/u);

  const disabled = new SearxngMoteWorldSearch({
    endpoint: "https://search.example.test/search",
    fetchImpl: async () => new Response("forbidden", { status: 403 }),
  });
  await assert.rejects(
    () => disabled.search({ query: "x", limit: 3 }),
    /mote_search_http_403/u,
  );
});

test("WorldSearch discovery reserves one durable run and records candidates", async () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    const interest = createOwnerInterest("portable AI context");
    assert.equal(store.append([{
      schemaVersion: 1,
      eventId: "search-interest",
      occurredAt: "2026-12-03T00:00:00.000Z",
      event: {
        type: "interest_created",
        interestId: interest.id,
        topic: interest.topic,
        origin: interest.origin,
      },
    }]).status, "appended");

    const explorer = new MoteExplorer(
      store,
      "arti",
      undefined,
      {
        backend: "fixture-search",
        async search({ query, limit }) {
          assert.equal(query, "user-owned context");
          assert.equal(limit, 8);
          return [{
            id: "result-1",
            url: "https://example.test/context",
            title: "User-owned context",
            snippet: "Context should survive model changes.",
          }];
        },
      },
    );

    const found = await explorer.searchDiscover(
      interest.id,
      "user-owned context",
      "Find one grounded account of portable context.",
    );
    assert.equal(found.decision, "READ");
    if (!("candidates" in found) || !("runId" in found)) {
      throw new Error("expected READ discovery receipt");
    }
    assert.equal(found.candidates.length, 1);
    const run = store.getRun(found.runId, "arti");
    assert.equal(run.phase, "candidates");
    const payload = JSON.parse(run.payload) as {
      search: { backend: string; query: string };
      items: Array<{ originalUrl: string }>;
    };
    assert.deepEqual(payload.search, {
      backend: "fixture-search",
      query: "user-owned context",
    });
    assert.equal(
      payload.items[0]?.originalUrl,
      "https://example.test/context",
    );
  } finally {
    store.close();
  }
});
