import assert from "node:assert/strict";
import test from "node:test";

import {
  splitPublicReadingWindows,
  type FetchText,
} from "../adapters/discovery/public-html.js";
import { MoteExplorer } from "../adapters/discovery/explorer.js";
import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../core/domain/interest.js";
import {
  pickMoteReadingWindows,
} from "../core/services/interest-reading.js";

test("Delos parity: fetched text is split into stable bounded windows", () => {
  const text = [
    "A".repeat(4_000),
    "B".repeat(4_000),
    "C".repeat(4_000),
  ].join("\n");
  const first = splitPublicReadingWindows(text, "sv_test", 6_000);
  const second = splitPublicReadingWindows(text, "sv_test", 6_000);

  assert.deepEqual(first, second);
  assert.ok(first.length >= 2);
  assert.equal(first.map((window) => window.text).join(""), text);
  assert.ok(first.every((window) => window.text.length <= 6_000));
  assert.ok(first.every((window) => window.id === `sv_test:${window.start}-${window.end}`));
});

test("Delos parity: Reader prefers unread windows and respects the total character ceiling", () => {
  const windows = [
    { id: "w1", text: "a".repeat(10) },
    { id: "w2", text: "b".repeat(10) },
    { id: "w3", text: "c".repeat(10) },
  ];

  assert.deepEqual(
    pickMoteReadingWindows(windows, 21, new Set(["w1"])).map((w) => w.id),
    ["w2", "w3"],
  );
  assert.deepEqual(
    pickMoteReadingWindows(windows, 15, new Set(["w1"])).map((w) => w.id),
    ["w2"],
  );
});

test("Delos parity: once every window was read, rereading becomes eligible", () => {
  const windows = [
    { id: "w1", text: "alpha" },
    { id: "w2", text: "beta" },
  ];

  assert.deepEqual(
    pickMoteReadingWindows(
      windows,
      48_000,
      new Set(["w1", "w2"]),
    ).map((window) => window.id),
    ["w1", "w2"],
  );
});

test("Delos parity: the first window is never silently truncated to fit the aggregate budget", () => {
  const windows = [
    { id: "large", text: "x".repeat(100) },
    { id: "later", text: "y".repeat(10) },
  ];

  assert.deepEqual(
    pickMoteReadingWindows(windows, 20).map((window) => window.id),
    ["large"],
  );
});


test("multi-window delivery records the exact evidence windows shown to the reader", async () => {
  const store = new SqliteMoteInterestStore(":memory:");
  const interest = createOwnerInterest("Long-form reading");
  const feed = "https://example.org/feed";
  const article = "https://example.org/long";
  const longBody = "<article><p>" + "evidence ".repeat(2_200) + "</p></article>";

  const fetchText: FetchText = async (url) => ({
    originalUrl: url,
    finalUrl: url,
    redirectChain: [],
    statusCode: 200,
    contentType: url === feed ? "application/rss+xml" : "text/html",
    contentEncoding: null,
    transferBytes: 20_000,
    decodedBytes: 20_000,
    completeness: "complete",
    text: url === feed
      ? `<rss><item><title>Long source</title><link>${article}</link></item></rss>`
      : longBody,
  });

  try {
    assert.equal(store.append([{
      schemaVersion: 1,
      eventId: "long-interest",
      occurredAt: "2026-12-02T00:00:00.000Z",
      event: {
        type: "interest_created",
        interestId: interest.id,
        topic: interest.topic,
        origin: interest.origin,
      },
    }]).status, "appended");

    const explorer = new MoteExplorer(store, "reader", fetchText);
    const found = await explorer.discover(interest.id, feed, "What matters?");
    assert.ok("runId" in found);
    if (!("runId" in found)) return;

    const sourceId = found.candidates[0]?.id;
    assert(sourceId);
    const receipt = await explorer.read(found.runId, sourceId);

    assert.ok(receipt.windowIds.length > 1);
    assert.match(receipt.selectedSourceVersionId, /^discovery:/u);
    assert.match(receipt.sourceVersionId, /^sv_/u);
    assert.notEqual(
      receipt.selectedSourceVersionId,
      receipt.sourceVersionId,
      "candidate grant version and fetched body version are distinct receipts",
    );
    assert.equal(receipt.windowId, receipt.windowIds[0]);
    assert.ok(receipt.excerpt.length > 6_000);
    assert.ok(receipt.excerpt.length <= 48_000 + (receipt.windowIds.length - 1) * 2);

    explorer.note(
      found.runId,
      receipt.windowIds,
      "The delivered long-form evidence contains repeated evidence text.",
    );

    const note = store.readNotes()[0];
    assert(note);
    assert.deepEqual(note.windowIds, receipt.windowIds);
    assert.equal(note.sourceVersionId, receipt.sourceVersionId);
  } finally {
    store.close();
  }
});
