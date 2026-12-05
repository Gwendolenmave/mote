import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { SqliteMoteEpisodeStore } from "../adapters/episodes/sqlite/mote-episode-store.js";
import {
  importDelosEpisodeMigration,
  projectDelosEpisodeMigration,
  readDelosEpisodeProjectionDatabase,
} from "../adapters/migration/delos-episode-db.js";

const HASH = "a".repeat(64);
const SOURCE_HASH = "sha256:" + HASH;
const audit = {
  sourceRepository: "example/delos",
  sourceVersion: "b4d80c1325276580a703a3b1e5b7170b24a8308b",
  importedAt: "2026-12-04T12:00:00.000Z",
} as const;

function payload(input: {
  readonly title: string;
  readonly summary: string;
  readonly domain: string;
  readonly sourceBasis: "model" | "owner_override";
  readonly evidence?: readonly string[];
}) {
  return {
    payload_version: "pl-v1",
    title: input.title,
    summary: input.summary,
    claims: [{
      text: input.summary,
      ...(input.evidence === undefined
        ? {}
        : { evidence_message_ids: [...input.evidence] }),
      ...(input.sourceBasis === "model"
        ? { kind: "decision" }
        : {}),
    }],
    temporal_hints: [],
    entities_model: [],
    uncertain_flags: [],
    summary_confidence: input.sourceBasis === "model" ? 0.9 : null,
    domain_suggestion: null,
    sensitivity: "normal",
    provenance: {
      source_hash: SOURCE_HASH,
      effective_realm: "reality",
      effective_au_id: null,
      effective_domain: input.domain,
      generator:
        input.sourceBasis === "model"
          ? {
              model: "fixture-model",
              summary_version: "summary-v1",
              projection_version: "index-v1",
            }
          : null,
      created_at: "2026-12-04T20:00:00+08:00",
      source_basis: input.sourceBasis,
    },
    ...(input.sourceBasis === "owner_override"
      ? { message_evidence_coverage: "complete" }
      : {}),
  };
}

function createSource(
  path: string,
  options: { readonly gap?: boolean; readonly schemaVersion?: number } = {},
): void {
  const db = new DatabaseSync(path);
  try {
    db.exec([
      "CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);",
      "CREATE TABLE episodes (",
      " episode_id TEXT PRIMARY KEY, channel TEXT NOT NULL, thread TEXT NOT NULL,",
      " realm TEXT NOT NULL, realm_basis TEXT NOT NULL, au_id TEXT, domain TEXT NOT NULL,",
      " start_message_id TEXT NOT NULL, end_message_id TEXT NOT NULL,",
      " started_at_utc TEXT NOT NULL, ended_at_utc TEXT NOT NULL,",
      " started_at_local TEXT NOT NULL, ended_at_local TEXT NOT NULL,",
      " participants TEXT NOT NULL, initiator TEXT NOT NULL, title TEXT NOT NULL,",
      " entities_lexical TEXT NOT NULL, status TEXT NOT NULL, continuation_links TEXT NOT NULL,",
      " has_continuation INTEGER NOT NULL, source_hash TEXT NOT NULL, index_version TEXT NOT NULL,",
      " summary_version TEXT NOT NULL, confidence REAL NOT NULL, sensitivity TEXT NOT NULL,",
      " generated_payload TEXT, generated_pending_reason TEXT, generated_pending_detail TEXT,",
      " published_payload TEXT, overrides_applied_ids TEXT NOT NULL,",
      " message_count INTEGER NOT NULL, proactive_count INTEGER NOT NULL",
      ");",
      "CREATE TABLE episode_messages (",
      " conversation_id TEXT NOT NULL, message_id TEXT NOT NULL, episode_id TEXT NOT NULL,",
      " seq INTEGER NOT NULL, PRIMARY KEY(conversation_id,message_id)",
      ");",
      "CREATE TABLE history_payloads (",
      " episode_id TEXT NOT NULL, seq INTEGER NOT NULL, payload TEXT NOT NULL,",
      " superseded_reason TEXT NOT NULL, superseded_at TEXT NOT NULL,",
      " PRIMARY KEY(episode_id,seq)",
      ");",
      "CREATE TABLE overrides_applied (",
      " override_id TEXT PRIMARY KEY, kind TEXT NOT NULL, op TEXT NOT NULL,",
      " target TEXT NOT NULL, state TEXT NOT NULL, detail TEXT",
      ");",
    ].join("\n"));
    db.prepare("INSERT INTO meta VALUES ('schema_version', ?)").run(
      String(options.schemaVersion ?? 2),
    );

    const insert = db.prepare(
      "INSERT INTO episodes (" +
        "episode_id,channel,thread,realm,realm_basis,au_id,domain," +
        "start_message_id,end_message_id,started_at_utc,ended_at_utc," +
        "started_at_local,ended_at_local,participants,initiator,title," +
        "entities_lexical,status,continuation_links,has_continuation," +
        "source_hash,index_version,summary_version,confidence,sensitivity," +
        "generated_payload,generated_pending_reason,generated_pending_detail," +
        "published_payload,overrides_applied_ids,message_count,proactive_count" +
        ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    );

    insert.run(
      "ep-legacy-model",
      "telegram",
      "conversation-1",
      "reality",
      "no_evidence",
      null,
      "project",
      "message-1",
      "message-2",
      "2026-12-04T11:00:00.000Z",
      "2026-12-04T11:05:00.000Z",
      "2026-12-04T19:00:00+08:00",
      "2026-12-04T19:05:00+08:00",
      JSON.stringify(["owner", "agent"]),
      "owner",
      "Finch",
      "[]",
      "closed",
      "[]",
      0,
      SOURCE_HASH,
      "index-v1",
      "summary-v1",
      0.9,
      "normal",
      null,
      null,
      null,
      JSON.stringify(payload({
        title: "Finch",
        summary: "Printed Finch maps use teal.",
        domain: "project",
        sourceBasis: "model",
        evidence: ["message-2"],
      })),
      "[]",
      2,
      0,
    );

    insert.run(
      "ep-legacy-owner",
      "telegram",
      "conversation-2",
      "reality",
      "no_evidence",
      null,
      "daily",
      "message-3",
      "message-4",
      "2026-12-04T11:10:00.000Z",
      "2026-12-04T11:15:00.000Z",
      "2026-12-04T19:10:00+08:00",
      "2026-12-04T19:15:00+08:00",
      JSON.stringify(["owner", "agent"]),
      "owner",
      "Owner correction",
      "[]",
      "closed",
      "[]",
      0,
      SOURCE_HASH,
      "index-v1",
      "summary-v1",
      1,
      "normal",
      null,
      null,
      null,
      JSON.stringify(payload({
        title: "Owner correction",
        summary: "The owner corrected this episode.",
        domain: "daily",
        sourceBasis: "owner_override",
        evidence: ["message-4"],
      })),
      JSON.stringify(["ov-01"]),
      2,
      0,
    );

    insert.run(
      "ep-legacy-pending",
      "telegram",
      "conversation-3",
      "reality",
      "no_evidence",
      null,
      "daily",
      "message-5",
      "message-5",
      "2026-12-04T11:20:00.000Z",
      "2026-12-04T11:20:00.000Z",
      "2026-12-04T19:20:00+08:00",
      "2026-12-04T19:20:00+08:00",
      JSON.stringify(["owner", "agent"]),
      "owner",
      "Pending",
      "[]",
      "closed",
      "[]",
      0,
      SOURCE_HASH,
      "index-v1",
      "summary-v1",
      0,
      "normal",
      null,
      "not_run",
      null,
      null,
      "[]",
      1,
      0,
    );

    const map = db.prepare(
      "INSERT INTO episode_messages VALUES (?,?,?,?)",
    );
    map.run("conversation-1", "message-1", "ep-legacy-model", 0);
    map.run(
      "conversation-1",
      "message-2",
      "ep-legacy-model",
      options.gap ? 2 : 1,
    );
    map.run("conversation-2", "message-3", "ep-legacy-owner", 0);
    map.run("conversation-2", "message-4", "ep-legacy-owner", 1);
    map.run("conversation-3", "message-5", "ep-legacy-pending", 0);

    db.prepare("INSERT INTO history_payloads VALUES (?,?,?,?,?)").run(
      "ep-legacy-owner",
      0,
      JSON.stringify(payload({
        title: "Before correction",
        summary: "Earlier model summary.",
        domain: "daily",
        sourceBasis: "model",
        evidence: ["message-4"],
      })),
      "owner_override",
      "2026-12-04T11:59:00.000Z",
    );
    db.prepare("INSERT INTO overrides_applied VALUES (?,?,?,?,?,?)").run(
      "ov-01",
      "field",
      "replace_summary",
      "ep-legacy-owner",
      "applied",
      null,
    );
  } finally {
    db.close();
  }
}

test("Delos episodes.db imports validated published state and preserves final owner authority", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-migrate-"));
  const source = join(root, "episodes.db");
  createSource(source);

  try {
    const snapshot = readDelosEpisodeProjectionDatabase(source);
    const projected = projectDelosEpisodeMigration({
      snapshot,
      audit,
    });
    assert.equal(projected.receipt.sourceSchemaVersion, 2);
    assert.equal(projected.receipt.sourceRowCount, 3);
    assert.equal(projected.receipt.publishedRowCount, 2);
    assert.equal(projected.receipt.projectedEvents, 2);
    assert.equal(projected.receipt.historyPayloadCount, 1);
    assert.equal(projected.receipt.overrideReceiptCount, 1);
    assert.equal(projected.receipt.historyMode, "published_snapshot");
    assert.deepEqual(projected.receipt.skipped, [{
      legacyEpisodeId: "ep-legacy-pending",
      reason: "published_payload_missing",
    }]);

    const store = new SqliteMoteEpisodeStore(":memory:");
    try {
      assert.equal(store.append(projected.events).status, "appended");
      const records = store.readAll();
      assert.equal(records.length, 2);

      const model = records.find(
        (record) => record.snapshot.summary ===
          "Printed Finch maps use teal.",
      );
      assert.equal(model?.authority, "projection");
      assert.deepEqual(model?.snapshot.scope, {
        kind: "domain",
        id: "project",
      });
      assert.equal(
        model?.snapshot.source.kind,
        "conversation_span",
      );
      if (model?.snapshot.source.kind === "conversation_span") {
        assert.deepEqual(
          model.snapshot.source.messageIds,
          ["message-1", "message-2"],
        );
        assert.equal(model.snapshot.source.sourceHash, HASH);
      }

      const owner = records.find(
        (record) =>
          record.snapshot.summary ===
          "The owner corrected this episode.",
      );
      assert.equal(owner?.authority, "owner");
      assert.deepEqual(owner?.snapshot.provenance, {
        kind: "owner_authored",
      });
    } finally {
      store.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Delos Episode import is exact-replay idempotent and changed frozen payload fails closed", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-replay-"));
  const source = join(root, "episodes.db");
  createSource(source);
  const snapshot = readDelosEpisodeProjectionDatabase(source);
  const store = new SqliteMoteEpisodeStore(":memory:");

  try {
    const first = importDelosEpisodeMigration({
      store,
      snapshot,
      audit,
    });
    assert.equal(first.outcome.status, "appended");

    const replay = importDelosEpisodeMigration({
      store,
      snapshot,
      audit,
    });
    assert.equal(replay.outcome.status, "already_appended");

    const changed = {
      ...snapshot,
      rows: snapshot.rows.map((row) =>
        row.legacyEpisodeId === "ep-legacy-model"
          ? {
              ...row,
              publishedPayload: {
                ...(row.publishedPayload as Record<string, unknown>),
                summary: "Tampered summary under the same frozen source.",
              },
            }
          : row
      ),
    };
    const conflict = importDelosEpisodeMigration({
      store,
      snapshot: changed,
      audit,
    });
    assert.equal(conflict.outcome.status, "rejected");
    if (conflict.outcome.status === "rejected") {
      assert.match(
        conflict.outcome.issues.map((issue) => issue.message).join("\n"),
        /mote_episode_event_id_payload_conflict/u,
      );
    }
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("malformed Delos Episode membership quarantines only that Episode", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-membership-"));
  const source = join(root, "episodes.db");
  createSource(source, { gap: true });

  try {
    const snapshot = readDelosEpisodeProjectionDatabase(source);
    const projected = projectDelosEpisodeMigration({
      snapshot,
      audit,
    });
    assert.equal(
      projected.events.some((event) =>
        event.event.type === "episode_created" &&
        event.event.snapshot.summary === "Printed Finch maps use teal."
      ),
      false,
    );
    assert.ok(
      projected.receipt.skipped.some(
        (item) =>
          item.legacyEpisodeId === "ep-legacy-model" &&
          item.reason === "delos_episode_membership_invalid",
      ),
    );
    assert.equal(projected.events.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("unsupported Delos Episode projection schema fails closed before row migration", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-schema-"));
  const source = join(root, "episodes.db");
  createSource(source, { schemaVersion: 3 });

  try {
    assert.throws(
      () => readDelosEpisodeProjectionDatabase(source),
      /delos_episode_schema_unsupported:3/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
