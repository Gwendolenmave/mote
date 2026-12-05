import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { SqliteMoteEvidenceStore } from "../adapters/evidence/sqlite/mote-evidence-store.js";
import { SqliteMoteEpisodeStore } from "../adapters/episodes/sqlite/mote-episode-store.js";
import {
  MOTE_EPISODE_PROJECTION_PROMPT_SHA256,
  parseMoteEpisodeProjectionArguments,
} from "../adapters/runtime/mote/episode-mcp.js";
import { projectMoteEpisode } from "../core/services/episode-projection.js";
import {
  buildMoteContextReceipt,
  buildMoteInteractionSnapshot,
} from "../core/domain/interaction-evidence.js";

const SOURCE_HASH = "a".repeat(64);
const NOW = "2026-12-03T12:00:00.000Z";

const TEST_SOURCE_QUALIFICATION = {
  sourceHash: SOURCE_HASH,
  sourceRevision: "test-source-v1",
  qualificationDigest: "test-qualification-v1",
  messageIds: ["message-1", "message-2"],
  scope: { kind: "project" as const, id: "finch" },
};

const TEST_SOURCE_QUALIFIER = {
  qualify(span: {
    readonly conversationId: string;
    readonly firstTurnId: string;
    readonly lastTurnId: string;
    readonly messageIds: readonly string[];
    readonly sourceHash: string;
    readonly scope: { readonly kind: "global" | "project" | "domain"; readonly id?: string };
  }) {
    return span.sourceHash === TEST_SOURCE_QUALIFICATION.sourceHash &&
      JSON.stringify(span.messageIds) === JSON.stringify(TEST_SOURCE_QUALIFICATION.messageIds) &&
      JSON.stringify(span.scope) === JSON.stringify(TEST_SOURCE_QUALIFICATION.scope)
      ? TEST_SOURCE_QUALIFICATION
      : null;
  },
};

function input(summary = "Project Finch chose teal maps.") {
  return {
    modelIdentity: "arti",
    promptSha256: MOTE_EPISODE_PROJECTION_PROMPT_SHA256,
    occurredAt: NOW,
    conversationId: "conversation-1",
    firstTurnId: "turn-1",
    lastTurnId: "turn-2",
    messageIds: ["message-1", "message-2"],
    sourceHash: SOURCE_HASH,
    title: "Finch map decision",
    summary,
    claims: [{
      text: "Printed Finch maps use teal.",
      evidenceRefs: ["message-2"],
    }],
    startedAt: "2026-12-03T11:00:00.000Z",
    endedAt: "2026-12-03T11:05:00.000Z",
    scope: { kind: "project" as const, id: "finch" },
    sourceQualifier: TEST_SOURCE_QUALIFIER,
  };
}

test("Episode projection creates, exact-replays and revises one deterministic source span", () => {
  const store = new SqliteMoteEpisodeStore(":memory:");
  try {
    assert.throws(
      () => projectMoteEpisode(store, { ...input(), sourceQualifier: undefined }),
      /source_qualifier_required/u,
    );
    const first = projectMoteEpisode(store, input());
    assert.equal(first.status, "created");
    assert.equal(first.revision, 0);

    const replay = projectMoteEpisode(store, input());
    assert.deepEqual(replay, {
      episodeId: first.episodeId,
      status: "already_recorded",
      revision: 0,
    });

    const changed = projectMoteEpisode(
      store,
      input("Project Finch chose teal only for printed maps."),
    );
    assert.equal(changed.episodeId, first.episodeId);
    assert.equal(changed.status, "revised");
    assert.equal(changed.revision, 1);

    const record = store.readAll()[0];
    assert.equal(record?.authority, "projection");
    assert.equal(record?.history.length, 2);
    assert.equal(record?.snapshot.revision, 1);
  } finally {
    store.close();
  }
});

test("Episode projection claims must cite the supplied source span", () => {
  const store = new SqliteMoteEpisodeStore(":memory:");
  try {
    assert.throws(
      () => projectMoteEpisode(store, {
        ...input(),
        claims: [{
          text: "Unsupported claim",
          evidenceRefs: ["message-not-in-span"],
        }],
      }),
      /projection_evidence_invalid/u,
    );
    assert.deepEqual(store.readAll(), []);
  } finally {
    store.close();
  }
});

test("owner correction permanently prevents a later agent projection overwrite", () => {
  const store = new SqliteMoteEpisodeStore(":memory:");
  try {
    const first = projectMoteEpisode(store, input());
    const current = store.readAll()[0]!;
    assert.equal(store.append([{
      schemaVersion: 1,
      eventId: "owner-correction",
      occurredAt: "2026-12-03T12:10:00.000Z",
      actor: { kind: "owner" },
      event: {
        type: "episode_owner_corrected",
        snapshot: {
          ...structuredClone(current.snapshot),
          summary: "Owner: only printed Finch maps use teal.",
          provenance: { kind: "owner_authored" },
          revision: 1,
        },
        reason: "owner clarification",
      },
    }]).status, "appended");

    assert.throws(
      () => projectMoteEpisode(
        store,
        input("Agent tries to overwrite the owner's correction."),
      ),
      /owner_override_protected/u,
    );
    assert.equal(store.readAll()[0]?.authority, "owner");
    assert.equal(store.readAll()[0]?.snapshot.revision, 1);
    assert.equal(first.revision, 0);
  } finally {
    store.close();
  }
});

test("MCP Episode parser defaults to the bound project and forbids cross-project writes", () => {
  const raw = {
    source: {
      conversationId: "conversation-1",
      firstTurnId: "turn-1",
      lastTurnId: "turn-2",
      messageIds: ["message-1", "message-2"],
      sourceHash: SOURCE_HASH,
    },
    title: "Finch map decision",
    summary: "Printed Finch maps use teal.",
    claims: [{
      text: "Printed Finch maps use teal.",
      evidenceRefs: ["message-2"],
    }],
    startedAt: "2026-12-03T11:00:00.000Z",
    endedAt: "2026-12-03T11:05:00.000Z",
  };

  const parsed = parseMoteEpisodeProjectionArguments(
    raw,
    [{ kind: "project", id: "finch" }],
    () => new Date(NOW),
  );
  assert.deepEqual(parsed.scope, { kind: "project", id: "finch" });
  assert.equal(parsed.occurredAt, NOW);

  assert.throws(
    () => parseMoteEpisodeProjectionArguments(
      {
        ...raw,
        scope: { kind: "project", id: "other" },
      },
      [{ kind: "project", id: "finch" }],
      () => new Date(NOW),
    ),
    /scope_outside_client/u,
  );
});

function evidenceText(role: "user" | "assistant", messageId: string, content: string, at: string) {
  return {
    messageId,
    role,
    kind: "text" as const,
    content,
    occurredAt: at,
    contentSha256: createHash("sha256").update(content, "utf8").digest("hex"),
  };
}

function qualifiedEvidence(): {
  readonly store: SqliteMoteEvidenceStore;
  readonly root: string;
  readonly sourceHash: string;
  readonly messageIds: readonly string[];
} {
  const root = mkdtempSync(join(tmpdir(), "mote-episode-source-"));
  const store = new SqliteMoteEvidenceStore(join(root, "evidence.sqlite"));
  for (const turn of [
    { id: "turn-1", at: "2026-12-04T00:00:00.000Z", user: "We chose a color.", assistant: "Teal." },
    { id: "turn-2", at: "2026-12-04T00:01:00.000Z", user: "Keep the choice.", assistant: "Keep teal." },
  ]) {
    const context = buildMoteContextReceipt({
      source: "trusted-episode-fixture",
      conversationId: "episode-conversation",
      turnId: turn.id,
      requestedAt: turn.at,
      query: "episode",
      scope: { kind: "project", id: "finch" },
      references: [],
    });
    const snapshot = buildMoteInteractionSnapshot({
      source: context.source,
      conversationId: context.conversationId,
      turnId: context.turnId,
      userMessage: evidenceText("user", `${turn.id}-user`, turn.user, turn.at),
      assistantMessage: evidenceText("assistant", `${turn.id}-assistant`, turn.assistant, turn.at),
      scope: context.scope,
      sourceRevision: "fixture-v1",
      contextReceipt: context,
    });
    assert.equal(store.appendContextReceipt(context).status, "appended");
    assert.equal(store.appendInteraction([{
      schemaVersion: 1,
      eventId: `interaction-${turn.id}`,
      occurredAt: turn.at,
      event: { type: "interaction_created", snapshot },
    }]).status, "appended");
  }
  const source = store.deriveConversationSpan({
    conversationId: "episode-conversation",
    firstTurnId: "turn-1",
    lastTurnId: "turn-2",
    messageIds: ["turn-1-user", "turn-1-assistant", "turn-2-user", "turn-2-assistant"],
    scope: { kind: "project", id: "finch" },
  });
  assert.ok(source);
  return {
    store,
    root,
    sourceHash: source.sourceHash,
    messageIds: source.messageIds,
  };
}

test("Episode projection rejects fake, missing, reordered and cross-project source claims", () => {
  const fixture = qualifiedEvidence();
  const episodes = new SqliteMoteEpisodeStore(":memory:");
  try {
    const base = {
      ...input(),
      conversationId: "episode-conversation",
      firstTurnId: "turn-1",
      lastTurnId: "turn-2",
      messageIds: fixture.messageIds,
      sourceHash: fixture.sourceHash,
      scope: { kind: "project" as const, id: "finch" },
      claims: [{ text: "teal was selected", evidenceRefs: [fixture.messageIds[1]!] }],
      sourceQualifier: fixture.store,
    };
    assert.equal(projectMoteEpisode(episodes, base).status, "created");
    assert.throws(() => projectMoteEpisode(episodes, { ...base, sourceHash: "f".repeat(64) }), /source_unqualified/u);
    assert.throws(() => projectMoteEpisode(episodes, { ...base, messageIds: ["turn-1-user", "turn-2-user"] }), /source_unqualified/u);
    assert.throws(() => projectMoteEpisode(episodes, { ...base, scope: { kind: "project", id: "other" } }), /source_unqualified/u);
  } finally {
    episodes.close();
    fixture.store.close();
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("Episode publication rejects a source withdrawal after qualification", () => {
  const fixture = qualifiedEvidence();
  const episodes = new SqliteMoteEpisodeStore(":memory:");
  try {
    const qualification = fixture.store.deriveConversationSpan({
      conversationId: "episode-conversation",
      firstTurnId: "turn-1",
      lastTurnId: "turn-2",
      messageIds: fixture.messageIds,
      scope: { kind: "project", id: "finch" },
    });
    assert.ok(qualification);
    let calls = 0;
    const qualifier = {
      qualify: (span: Parameters<SqliteMoteEvidenceStore["qualify"]>[0]) => {
        calls += 1;
        if (calls === 1) {
          const record = fixture.store.readInteractions().find((entry) => entry.snapshot.identity.turnId === "turn-2");
          assert.ok(record);
          fixture.store.appendInteraction([{
            schemaVersion: 1,
            eventId: "withdraw-during-publication",
            occurredAt: "2026-12-04T00:02:00.000Z",
            event: { type: "interaction_withdrawn", interactionId: record.interactionId, reason: "owner_withdrew_source" },
          }]);
        }
        return fixture.store.qualify(span);
      },
    };
    assert.throws(() => projectMoteEpisode(episodes, {
      ...input(),
      conversationId: "episode-conversation",
      firstTurnId: "turn-1",
      lastTurnId: "turn-2",
      messageIds: fixture.messageIds,
      sourceHash: fixture.sourceHash,
      scope: { kind: "project", id: "finch" },
      sourceQualification: qualification,
      sourceQualifier: qualifier,
    }), /source_stale/u);
    assert.deepEqual(episodes.readAll(), []);
  } finally {
    episodes.close();
    fixture.store.close();
    rmSync(fixture.root, { recursive: true, force: true });
  }
});
