import assert from "node:assert/strict";
import test from "node:test";

import {
  moteDailyJournalKey,
  SqliteMoteContinuityStore,
} from "../adapters/continuity/sqlite/mote-continuity-store.js";
import {
  buildAgentActivityIdentity,
  type AgentActivityRecord,
} from "../core/domain/agent-activity.js";
import { buildDailyJournalEntry } from "../core/domain/daily-journal.js";
import { createMoteContinuityContextReader } from "../core/services/continuity-context.js";

function activity(input: {
  id: string;
  project?: string;
  occurredAt?: string;
}): AgentActivityRecord {
  const identity = buildAgentActivityIdentity({
    agentId: "arti",
    source: "mcp",
    conversationId: "session-1",
    externalTurnKey: input.id,
    jobId: "context",
  });
  return {
    schemaVersion: 1,
    identity,
    occurredAt: input.occurredAt ?? "2026-12-02T12:00:00.000Z",
    kind: "recall",
    ...(input.project === undefined
      ? { scope: { kind: "global" as const } }
      : { scope: { kind: "project" as const, id: input.project } }),
    note: "Mote assembled bounded context for this client turn.",
    continuation: null,
    delivery: {
      kind: "no_send",
      reason: "context_only",
      text: null,
    },
    contextRefs: [],
    operationRefs: [],
  };
}

test("continuity store keeps Activity exact-replay idempotent", () => {
  const store = new SqliteMoteContinuityStore(":memory:");
  try {
    const record = activity({ id: "turn-1", project: "finch" });
    assert.equal(store.appendActivity(record).status, "appended");
    assert.equal(store.appendActivity(record).status, "already_appended");

    const changed = { ...record, note: "Changed under the same id." };
    const conflict = store.appendActivity(changed);
    assert.equal(conflict.status, "rejected");
    if (conflict.status === "rejected") {
      assert.equal(conflict.reason, "mote_activity_id_payload_conflict");
    }
  } finally {
    store.close();
  }
});

test("continuity context never crosses project scope", async () => {
  const store = new SqliteMoteContinuityStore(":memory:");
  try {
    store.appendActivity(activity({
      id: "global-turn",
      occurredAt: "2026-12-02T10:00:00.000Z",
    }));
    store.appendActivity(activity({
      id: "finch-turn",
      project: "finch",
      occurredAt: "2026-12-02T11:00:00.000Z",
    }));
    store.appendActivity(activity({
      id: "other-turn",
      project: "other",
      occurredAt: "2026-12-02T12:00:00.000Z",
    }));

    const reader = createMoteContinuityContextReader({
      readActivities: () => store.readActivities({ limit: 20 }),
      readJournals: () => store.readLatestJournals(20),
    });
    const context = await reader.read({
      nowIso: "2026-12-03T00:00:00.000Z",
      activeScopes: [{ kind: "project", id: "finch" }],
    });
    assert.deepEqual(
      context.activities.map((entry) => entry.id),
      [
        activity({ id: "finch-turn", project: "finch" }).identity.activityId,
        activity({ id: "global-turn" }).identity.activityId,
      ],
    );
  } finally {
    store.close();
  }
});

test("Journal versions preserve Activity evidence and scope identity", () => {
  const store = new SqliteMoteContinuityStore(":memory:");
  try {
    const source = activity({ id: "journal-turn", project: "finch" });
    assert.equal(store.appendActivity(source).status, "appended");

    const entry = buildDailyJournalEntry({
      target: {
        date: "2026-12-02",
        timezone: "UTC",
        windowStart: "2026-12-02T00:00:00.000Z",
        windowEnd: "2026-12-03T00:00:00.000Z",
      },
      scope: { kind: "project", id: "finch" },
      body: "Continued Project Finch and preserved portable context.",
      sourceManifest: [{
        kind: "context-ref",
        ref: {
          kind: "activity",
          id: source.identity.activityId,
        },
      }],
      coverage: [{
        lane: "activity",
        inventoryCount: 1,
        includedCount: 1,
        omittedCount: 0,
      }],
      promptSha256: "a".repeat(64),
      modelIdentity: "fixture/model",
    });
    assert.equal(store.appendJournal(entry).status, "appended");
    assert.equal(store.appendJournal(entry).status, "already_appended");
    assert.match(moteDailyJournalKey(entry), /^journal-[0-9a-f]{64}$/u);

    const read = store.readLatestJournals(7);
    assert.equal(read.length, 1);
    assert.deepEqual(read[0]?.scope, { kind: "project", id: "finch" });
    assert.equal(read[0]?.sourceManifest[0]?.kind, "context-ref");
  } finally {
    store.close();
  }
});


test("Activity lifecycle keeps terminal immutable and owner visibility reversible", async () => {
  const store = new SqliteMoteContinuityStore(":memory:");
  try {
    const record = activity({
      id: "lifecycle-turn",
      project: "finch",
    });
    assert.equal(store.appendActivity(record).status, "appended");

    const terminal = {
      schemaVersion: 1 as const,
      eventId: "terminal-1",
      occurredAt: "2026-12-02T12:01:00.000Z",
      actor: { kind: "system" as const },
      event: {
        type: "activity_terminal_recorded" as const,
        activityId: record.identity.activityId,
        status: "completed" as const,
        reason: "context_completed",
        sourcePayloadHash: "a".repeat(64),
      },
    };
    assert.equal(
      store.appendActivityLifecycle([terminal]).status,
      "appended",
    );
    assert.equal(
      store.appendActivityLifecycle([terminal]).status,
      "already_appended",
    );

    const conflicting = store.appendActivityLifecycle([{
      ...terminal,
      eventId: "terminal-conflict",
      event: {
        ...terminal.event,
        status: "failed" as const,
        reason: "changed",
      },
    }]);
    assert.equal(conflicting.status, "rejected");
    if (conflicting.status === "rejected") {
      assert.equal(
        conflicting.reason,
        "mote_activity_terminal_conflict",
      );
    }

    const hide = {
      schemaVersion: 1 as const,
      eventId: "hide-1",
      occurredAt: "2026-12-02T12:02:00.000Z",
      actor: { kind: "owner" as const },
      event: {
        type: "activity_visibility_changed" as const,
        activityId: record.identity.activityId,
        hidden: true,
        operationId: "owner-hide-1",
      },
    };
    assert.equal(
      store.appendActivityLifecycle([hide]).status,
      "appended",
    );
    assert.deepEqual(store.readActivities({ limit: 20 }), []);
    assert.equal(
      store.readActivityViews({
        limit: 20,
        includeHidden: true,
      })[0]?.lifecycle.hidden,
      true,
    );

    const reader = createMoteContinuityContextReader({
      readActivities: () => store.readActivities({ limit: 20 }),
      readJournals: () => store.readLatestJournals(20),
    });
    const hiddenContext = await reader.read({
      nowIso: "2026-12-03T00:00:00.000Z",
      activeScopes: [{ kind: "project", id: "finch" }],
    });
    assert.deepEqual(hiddenContext.activities, []);

    assert.equal(
      store.appendActivityLifecycle([{
        schemaVersion: 1,
        eventId: "restore-1",
        occurredAt: "2026-12-02T12:03:00.000Z",
        actor: { kind: "owner" },
        event: {
          type: "activity_visibility_changed",
          activityId: record.identity.activityId,
          hidden: false,
          operationId: "owner-restore-1",
        },
      }]).status,
      "appended",
    );

    const restored = store.readActivityViews({ limit: 20 });
    assert.equal(restored.length, 1);
    assert.equal(restored[0]?.lifecycle.hidden, false);
    assert.equal(restored[0]?.lifecycle.terminal?.status, "completed");
    assert.equal(restored[0]?.lifecycle.history.length, 3);
  } finally {
    store.close();
  }
});

test("Activity lifecycle rejects missing activity and wrong authority actor", () => {
  const store = new SqliteMoteContinuityStore(":memory:");
  try {
    const missing = store.appendActivityLifecycle([{
      schemaVersion: 1,
      eventId: "missing-life",
      occurredAt: "2026-12-02T12:00:00.000Z",
      actor: { kind: "owner" },
      event: {
        type: "activity_visibility_changed",
        activityId: "act-" + "0".repeat(64),
        hidden: true,
        operationId: "owner-hide-missing",
      },
    }]);
    assert.equal(missing.status, "rejected");
    if (missing.status === "rejected") {
      assert.equal(
        missing.reason,
        "mote_activity_lifecycle_activity_missing",
      );
    }

    const record = activity({ id: "authority-turn" });
    store.appendActivity(record);
    const wrong = store.appendActivityLifecycle([{
      schemaVersion: 1,
      eventId: "terminal-by-owner",
      occurredAt: "2026-12-02T12:00:00.000Z",
      actor: { kind: "owner" },
      event: {
        type: "activity_terminal_recorded",
        activityId: record.identity.activityId,
        status: "completed",
        reason: "owner_should_not_decide_execution",
      },
    }]);
    assert.equal(wrong.status, "rejected");
    if (wrong.status === "rejected") {
      assert.equal(
        wrong.reason,
        "mote_activity_terminal_actor_invalid",
      );
    }
  } finally {
    store.close();
  }
});
