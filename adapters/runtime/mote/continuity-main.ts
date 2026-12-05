import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import {
  buildAgentActivityIdentity,
  type AgentActivityKind,
  type AgentActivityScope,
} from "../../../core/domain/agent-activity.js";
import { buildDailyJournalEntry } from "../../../core/domain/daily-journal.js";
import { SqliteMoteContinuityStore } from "../../continuity/sqlite/mote-continuity-store.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run continuity -- [--db PATH] activities",
    "  npm run continuity -- [--db PATH] activity-hide ACTIVITY_ID",
    "  npm run continuity -- [--db PATH] activity-restore ACTIVITY_ID",
    "  npm run continuity -- [--db PATH] journals",
    "  npm run continuity -- [--db PATH] activity-add --agent ID --source ID --conversation ID --turn KEY --job ID --kind KIND [--note TEXT] [--project ID | --domain ID]",
    "  npm run continuity -- [--db PATH] journal-add --date YYYY-MM-DD --timezone TZ --window-start ISO --window-end ISO --body TEXT --model ID --prompt-sha SHA256 --activity ACTIVITY_ID [--activity ...] [--project ID | --domain ID]",
  ].join("\n");
}

function values(argv: readonly string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!flag?.startsWith("--") || value === undefined || value.startsWith("--")) {
      throw new Error(usage());
    }
    const current = result.get(flag) ?? [];
    current.push(value);
    result.set(flag, current);
    index += 1;
  }
  return result;
}

function one(
  input: ReadonlyMap<string, readonly string[]>,
  flag: string,
  required = false,
): string | undefined {
  const entries = input.get(flag) ?? [];
  if (entries.length > 1 && flag !== "--activity") {
    throw new Error(flag + " may be specified only once");
  }
  const value = entries[0]?.trim();
  if (required && !value) throw new Error(flag + " is required");
  return value || undefined;
}

function scope(
  input: ReadonlyMap<string, readonly string[]>,
): AgentActivityScope {
  const project = one(input, "--project");
  const domain = one(input, "--domain");
  if (project !== undefined && domain !== undefined) {
    throw new Error("--project and --domain are mutually exclusive");
  }
  return project !== undefined
    ? { kind: "project", id: project }
    : domain !== undefined
      ? { kind: "domain", id: domain }
      : { kind: "global" };
}

function scopeAllows(
  journal: AgentActivityScope,
  activity: AgentActivityScope | undefined,
): boolean {
  const actual = activity ?? { kind: "global" as const };
  if (actual.kind === "global") return true;
  if (journal.kind === "global") return false;
  return journal.kind === actual.kind && journal.id === actual.id;
}

function main(argv: string[]): void {
  let dbPath = resolve(process.cwd(), ".mote", "continuity.sqlite");
  if (argv[0] === "--db") {
    const path = argv[1];
    if (!path?.trim()) throw new Error(usage());
    dbPath = resolve(path);
    argv = argv.slice(2);
  }

  const command = argv[0];
  if (command === undefined || command === "--help" || command === "-h") {
    console.log(usage());
    return;
  }

  const store = new SqliteMoteContinuityStore(dbPath);
  try {
    if (command === "activities") {
      if (argv.length !== 1) throw new Error(usage());
      console.log(JSON.stringify(
        store.readActivityViews({
          limit: 100,
          includeHidden: true,
        }),
        null,
        2,
      ));
      return;
    }

    if (
      command === "activity-hide" ||
      command === "activity-restore"
    ) {
      if (argv.length !== 2 || !argv[1]?.trim()) {
        throw new Error(usage());
      }
      const activityId = argv[1].trim();
      if (store.readActivityLifecycle(activityId) === null) {
        throw new Error("unknown_activity:" + activityId);
      }
      const hidden = command === "activity-hide";
      const outcome = store.appendActivityLifecycle([{
        schemaVersion: 1,
        eventId: "event-" + randomUUID(),
        occurredAt: new Date().toISOString(),
        actor: { kind: "owner" },
        event: {
          type: "activity_visibility_changed",
          activityId,
          hidden,
          operationId: "operation-" + randomUUID(),
        },
      }]);
      if (outcome.status === "rejected") {
        throw new Error(outcome.reason);
      }
      console.log(JSON.stringify({
        command,
        activityId,
        hidden,
        status: outcome.status,
      }));
      return;
    }
    if (command === "journals") {
      if (argv.length !== 1) throw new Error(usage());
      console.log(JSON.stringify(store.readLatestJournals(31), null, 2));
      return;
    }

    const input = values(argv.slice(1));
    if (command === "activity-add") {
      const allowed = new Set([
        "--agent",
        "--source",
        "--conversation",
        "--turn",
        "--job",
        "--kind",
        "--note",
        "--project",
        "--domain",
      ]);
      if ([...input.keys()].some((key) => !allowed.has(key))) {
        throw new Error(usage());
      }
      const kind = one(input, "--kind", true) as AgentActivityKind;
      if (
        kind !== "no_change" &&
        kind !== "recall" &&
        kind !== "read" &&
        kind !== "write" &&
        kind !== "reflect"
      ) {
        throw new Error("--kind is invalid");
      }
      const identity = buildAgentActivityIdentity({
        agentId: one(input, "--agent", true)!,
        source: one(input, "--source", true)!,
        conversationId: one(input, "--conversation", true)!,
        externalTurnKey: one(input, "--turn", true)!,
        jobId: one(input, "--job", true)!,
      });
      const outcome = store.appendActivity({
        schemaVersion: 1,
        identity,
        occurredAt: new Date().toISOString(),
        kind,
        scope: scope(input),
        note: one(input, "--note") ?? null,
        continuation: null,
        delivery: {
          kind: "no_send",
          reason: "record_only",
          text: null,
        },
        contextRefs: [],
        operationRefs: [],
      });
      if (outcome.status === "rejected") throw new Error(outcome.reason);
      console.log(JSON.stringify({
        command,
        activityId: identity.activityId,
        status: outcome.status,
      }));
      return;
    }

    if (command === "journal-add") {
      const allowed = new Set([
        "--date",
        "--timezone",
        "--window-start",
        "--window-end",
        "--body",
        "--model",
        "--prompt-sha",
        "--activity",
        "--project",
        "--domain",
      ]);
      if ([...input.keys()].some((key) => !allowed.has(key))) {
        throw new Error(usage());
      }
      const activityIds = (input.get("--activity") ?? [])
        .map((id) => id.trim())
        .filter(Boolean);
      if (activityIds.length === 0 || new Set(activityIds).size !== activityIds.length) {
        throw new Error("journal requires unique --activity evidence");
      }
      const journalScope = scope(input);
      const activities = new Map(
        store
          .readActivities({ limit: 500 })
          .map((activity) => [activity.identity.activityId, activity]),
      );
      for (const id of activityIds) {
        const activity = activities.get(id);
        if (activity === undefined) {
          throw new Error("unknown_activity:" + id);
        }
        if (!scopeAllows(journalScope, activity.scope)) {
          throw new Error("activity_scope_mismatch:" + id);
        }
      }

      const entry = buildDailyJournalEntry({
        target: {
          date: one(input, "--date", true)!,
          timezone: one(input, "--timezone", true)!,
          windowStart: one(input, "--window-start", true)!,
          windowEnd: one(input, "--window-end", true)!,
        },
        scope: journalScope,
        body: one(input, "--body", true)!,
        sourceManifest: activityIds.map((id) => ({
          kind: "context-ref" as const,
          ref: { kind: "activity" as const, id },
        })),
        coverage: [{
          lane: "activity",
          inventoryCount: activityIds.length,
          includedCount: activityIds.length,
          omittedCount: 0,
        }],
        promptSha256: one(input, "--prompt-sha", true)!,
        modelIdentity: one(input, "--model", true)!,
      });
      const outcome = store.appendJournal(entry);
      if (outcome.status === "rejected") throw new Error(outcome.reason);
      console.log(JSON.stringify({
        command,
        bodySha256: entry.bodySha256,
        status: outcome.status,
      }));
      return;
    }

    throw new Error(usage());
  } finally {
    store.close();
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
