import { createHash } from "node:crypto";

import {
  buildAgentActivityIdentity,
  foldAgentActivityLifecycle,
  normalizeAgentActivityRecord,
  type AgentActivityContextRef,
  type AgentActivityKind,
  type AgentActivityLifecycleEnvelope,
  type AgentActivityOperationReceipt,
  type AgentActivityRecord,
  type AgentActivityScope,
  type AgentActivityTerminalStatus,
} from "../../core/domain/agent-activity.js";
import {
  buildDailyJournalEntry,
  type DailyJournalCoverage,
  type DailyJournalEvidenceAudit,
  type DailyJournalSourceBinding,
  type DailyJournalTarget,
} from "../../core/domain/daily-journal.js";
import type { SqliteMoteContinuityStore } from "../continuity/sqlite/mote-continuity-store.js";
import {
  normalizeDelosMigrationAudit,
  type DelosMigrationAuditMetadata,
} from "./migration-audit.js";

export const MOTE_CONTINUITY_IMPORT_SCHEMA_VERSION = 1 as const;

export type ContinuityImportContextRef =
  | Exclude<AgentActivityContextRef, { readonly kind: "activity" }>
  | {
      readonly kind: "activity-source";
      readonly sourceRecordId: string;
    };

export interface ContinuityImportActivity {
  readonly sourceRecordId: string;
  readonly agentId: string;
  readonly source: string;
  readonly conversationId: string;
  readonly externalTurnKey: string;
  readonly jobId: string;
  readonly occurredAt: string;
  readonly kind: AgentActivityKind;
  readonly scope?: AgentActivityScope;
  readonly note: string | null;
  readonly continuation: AgentActivityRecord["continuation"];
  readonly continuationFromSourceRecordId?: string;
  readonly delivery: AgentActivityRecord["delivery"];
  readonly contextRefs: readonly ContinuityImportContextRef[];
  readonly operationRefs: readonly string[];
  readonly operationReceipts?: readonly AgentActivityOperationReceipt[];
}

export interface ContinuityImportTerminal {
  readonly sourceRecordId: string;
  readonly sourceEventId: string;
  readonly occurredAt: string;
  readonly status: AgentActivityTerminalStatus;
  readonly reason: string;
  readonly sourcePayloadHash?: string | null;
}

export interface ContinuityImportVisibility {
  readonly sourceRecordId: string;
  readonly sourceEventId: string;
  readonly occurredAt: string;
  readonly hidden: boolean;
  readonly operationId: string;
}

export type ContinuityImportJournalSourceBinding =
  | Exclude<
      DailyJournalSourceBinding,
      { readonly kind: "context-ref" }
    >
  | {
      readonly kind: "context-ref";
      readonly ref: ContinuityImportContextRef;
      readonly versionHash?: string;
    };

export interface ContinuityImportJournal {
  readonly target: DailyJournalTarget;
  readonly scope?: AgentActivityScope;
  readonly body: string;
  readonly sourceManifest:
    readonly ContinuityImportJournalSourceBinding[];
  readonly coverage: readonly DailyJournalCoverage[];
  readonly evidenceAudit?: DailyJournalEvidenceAudit;
  readonly promptSha256: string;
  readonly modelIdentity: string;
}

export interface MoteContinuityImportBundle {
  readonly schemaVersion:
    typeof MOTE_CONTINUITY_IMPORT_SCHEMA_VERSION;
  readonly activities: readonly ContinuityImportActivity[];
  readonly terminals: readonly ContinuityImportTerminal[];
  readonly visibility: readonly ContinuityImportVisibility[];
  readonly journals: readonly ContinuityImportJournal[];
}

function importObject(
  value: unknown,
  code: string,
): Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new Error(code);
  }
  return value as Record<string, unknown>;
}

export function parseMoteContinuityImportBundle(
  raw: unknown,
): MoteContinuityImportBundle {
  const value = importObject(
    raw,
    "mote_continuity_import_bundle_invalid",
  );
  const allowed = new Set([
    "schemaVersion",
    "activities",
    "terminals",
    "visibility",
    "journals",
  ]);
  if (
    Object.keys(value).some((key) => !allowed.has(key)) ||
    value["schemaVersion"] !==
      MOTE_CONTINUITY_IMPORT_SCHEMA_VERSION ||
    !Array.isArray(value["activities"]) ||
    !Array.isArray(value["terminals"]) ||
    !Array.isArray(value["visibility"]) ||
    !Array.isArray(value["journals"])
  ) {
    throw new Error(
      "mote_continuity_import_bundle_invalid",
    );
  }
  if (
    value["activities"].length > 100_000 ||
    value["terminals"].length > 100_000 ||
    value["visibility"].length > 100_000 ||
    value["journals"].length > 10_000
  ) {
    throw new Error(
      "mote_continuity_import_bundle_too_large",
    );
  }
  return structuredClone(
    value as unknown as MoteContinuityImportBundle,
  );
}

export interface ContinuityReferenceIndex {
  readonly memoryIds: ReadonlySet<string>;
  readonly episodeIds: ReadonlySet<string>;
  readonly interestIds: ReadonlySet<string>;
  readonly noteIds: ReadonlySet<string>;
}

export interface ProjectedMoteContinuityImport {
  readonly activities: readonly AgentActivityRecord[];
  readonly lifecycle:
    readonly AgentActivityLifecycleEnvelope[];
  readonly journals: readonly ReturnType<
    typeof buildDailyJournalEntry
  >[];
  readonly receipt: {
    readonly sourceRepository: string;
    readonly sourceVersion: string;
    readonly importedAt: string;
    readonly sourceSha256: string;
    readonly sourceActivityCount: number;
    readonly projectedActivityCount: number;
    readonly projectedLifecycleEvents: number;
    readonly projectedJournals: number;
    readonly sourceRecordIdMap:
      Readonly<Record<string, string>>;
  };
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, stable(record[key])]),
    );
  }
  return value;
}

function sha256(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(stable(value)), "utf8")
    .digest("hex");
}

function required(
  value: string,
  code: string,
  max = 2048,
): string {
  const normalized = value.trim();
  if (
    normalized.length === 0 ||
    Array.from(normalized).length > max ||
    /[\u0000-\u001F\u007F]/u.test(normalized)
  ) {
    throw new Error(code);
  }
  return normalized;
}

function migrationEventId(
  audit: DelosMigrationAuditMetadata,
  sourceEventId: string,
  kind: string,
): string {
  return "migration-continuity:" +
    createHash("sha256")
      .update(
        [
          audit.sourceRepository,
          audit.sourceVersion,
          kind,
          sourceEventId,
        ].join("\u0000"),
        "utf8",
      )
      .digest("hex")
      .slice(0, 48);
}

function resolveContextRef(
  ref: ContinuityImportContextRef,
  activityMap: ReadonlyMap<string, string>,
  known: ContinuityReferenceIndex,
): AgentActivityContextRef {
  switch (ref.kind) {
    case "activity-source": {
      const id = activityMap.get(
        required(
          ref.sourceRecordId,
          "mote_continuity_import_activity_ref_invalid",
          512,
        ),
      );
      if (id === undefined) {
        throw new Error(
          "mote_continuity_import_activity_ref_missing",
        );
      }
      return { kind: "activity", id };
    }
    case "memory":
      if (!known.memoryIds.has(ref.id)) {
        throw new Error(
          "mote_continuity_import_memory_ref_missing",
        );
      }
      return { ...ref };
    case "episode":
      if (!known.episodeIds.has(ref.id)) {
        throw new Error(
          "mote_continuity_import_episode_ref_missing",
        );
      }
      return { ...ref };
    case "interest-reading":
      if (
        !known.interestIds.has(ref.interestId) ||
        !known.noteIds.has(ref.noteId)
      ) {
        throw new Error(
          "mote_continuity_import_interest_ref_missing",
        );
      }
      return { ...ref };
    case "transcript":
    case "other":
      return { ...ref };
  }
}

function mapJournalBinding(
  binding: ContinuityImportJournalSourceBinding,
  activityMap: ReadonlyMap<string, string>,
  known: ContinuityReferenceIndex,
): DailyJournalSourceBinding {
  if (binding.kind !== "context-ref") {
    return structuredClone(binding);
  }
  return {
    kind: "context-ref",
    ref: resolveContextRef(
      binding.ref,
      activityMap,
      known,
    ),
    ...(binding.versionHash === undefined
      ? {}
      : { versionHash: binding.versionHash }),
  };
}

export function projectMoteContinuityImport(input: {
  readonly bundle: MoteContinuityImportBundle;
  readonly audit: DelosMigrationAuditMetadata;
  readonly knownReferences: ContinuityReferenceIndex;
}): ProjectedMoteContinuityImport {
  const audit = normalizeDelosMigrationAudit(input.audit);
  if (
    input.bundle.schemaVersion !==
      MOTE_CONTINUITY_IMPORT_SCHEMA_VERSION
  ) {
    throw new Error(
      "mote_continuity_import_schema_unsupported",
    );
  }

  const activityMap = new Map<string, string>();
  const identities = new Map<
    string,
    ReturnType<typeof buildAgentActivityIdentity>
  >();

  for (const activity of input.bundle.activities) {
    const sourceRecordId = required(
      activity.sourceRecordId,
      "mote_continuity_import_source_record_invalid",
      512,
    );
    if (activityMap.has(sourceRecordId)) {
      throw new Error(
        "mote_continuity_import_source_record_duplicate",
      );
    }
    const identity = buildAgentActivityIdentity({
      agentId: activity.agentId,
      source: activity.source,
      conversationId: activity.conversationId,
      externalTurnKey: activity.externalTurnKey,
      jobId: activity.jobId,
    });
    if (
      [...activityMap.values()].includes(
        identity.activityId,
      )
    ) {
      throw new Error(
        "mote_continuity_import_activity_identity_collision",
      );
    }
    activityMap.set(
      sourceRecordId,
      identity.activityId,
    );
    identities.set(sourceRecordId, identity);
  }

  const activities = input.bundle.activities.map(
    (activity): AgentActivityRecord => {
      const sourceRecordId = activity.sourceRecordId.trim();
      const identity = identities.get(sourceRecordId);
      if (identity === undefined) {
        throw new Error(
          "mote_continuity_import_identity_missing",
        );
      }
      return normalizeAgentActivityRecord({
        schemaVersion: 1,
        sourceRecordId,
        identity,
        occurredAt: activity.occurredAt,
        kind: activity.kind,
        ...(activity.scope === undefined
          ? {}
          : { scope: structuredClone(activity.scope) }),
        note: activity.note,
        continuation:
          activity.continuation === null
            ? (
                activity.continuationFromSourceRecordId === undefined
                  ? null
                  : (() => {
                      throw new Error(
                        "mote_continuity_import_continuation_invalid",
                      );
                    })()
              )
            : {
                ...structuredClone(activity.continuation),
                ...(activity.continuationFromSourceRecordId === undefined
                  ? {}
                  : {
                      from:
                        activityMap.get(
                          activity.continuationFromSourceRecordId,
                        ) ??
                        (() => {
                          throw new Error(
                            "mote_continuity_import_continuation_activity_missing",
                          );
                        })(),
                    }),
              },
        delivery: structuredClone(activity.delivery),
        contextRefs: activity.contextRefs.map((ref) =>
          resolveContextRef(
            ref,
            activityMap,
            input.knownReferences,
          )
        ),
        operationRefs: [...activity.operationRefs],
        ...(activity.operationReceipts === undefined
          ? {}
          : {
              operationReceipts:
                activity.operationReceipts.map(
                  (receipt) => ({ ...receipt }),
                ),
            }),
      });
    },
  );

  const lifecycle: AgentActivityLifecycleEnvelope[] = [];
  for (const terminal of input.bundle.terminals) {
    const activityId = activityMap.get(
      terminal.sourceRecordId,
    );
    if (activityId === undefined) {
      throw new Error(
        "mote_continuity_import_terminal_activity_missing",
      );
    }
    lifecycle.push({
      schemaVersion: 1,
      eventId: migrationEventId(
        audit,
        terminal.sourceEventId,
        "terminal",
      ),
      occurredAt: terminal.occurredAt,
      actor: { kind: "system" },
      event: {
        type: "activity_terminal_recorded",
        activityId,
        status: terminal.status,
        reason: terminal.reason,
        ...(terminal.sourcePayloadHash === undefined
          ? {}
          : {
              sourcePayloadHash:
                terminal.sourcePayloadHash,
            }),
      },
    });
  }
  for (const visibility of input.bundle.visibility) {
    const activityId = activityMap.get(
      visibility.sourceRecordId,
    );
    if (activityId === undefined) {
      throw new Error(
        "mote_continuity_import_visibility_activity_missing",
      );
    }
    lifecycle.push({
      schemaVersion: 1,
      eventId: migrationEventId(
        audit,
        visibility.sourceEventId,
        "visibility",
      ),
      occurredAt: visibility.occurredAt,
      actor: { kind: "owner" },
      event: {
        type: "activity_visibility_changed",
        activityId,
        hidden: visibility.hidden,
        operationId: visibility.operationId,
      },
    });
  }

  foldAgentActivityLifecycle(
    new Set(
      activities.map(
        (activity) => activity.identity.activityId,
      ),
    ),
    lifecycle,
  );

  const journals = input.bundle.journals.map(
    (journal) =>
      buildDailyJournalEntry({
        target: journal.target,
        ...(journal.scope === undefined
          ? {}
          : { scope: journal.scope }),
        body: journal.body,
        sourceManifest: journal.sourceManifest.map(
          (binding) =>
            mapJournalBinding(
              binding,
              activityMap,
              input.knownReferences,
            ),
        ),
        coverage: journal.coverage,
        ...(journal.evidenceAudit === undefined
          ? {}
          : {
              evidenceAudit:
                journal.evidenceAudit,
            }),
        promptSha256: journal.promptSha256,
        modelIdentity: journal.modelIdentity,
      }),
  );

  const mappedIds = new Set(activityMap.values());
  for (const journal of journals) {
    for (const binding of journal.sourceManifest) {
      if (
        binding.kind === "context-ref" &&
        binding.ref.kind === "activity" &&
        !mappedIds.has(binding.ref.id)
      ) {
        throw new Error(
          "mote_continuity_import_journal_activity_missing",
        );
      }
    }
  }

  return {
    activities,
    lifecycle,
    journals,
    receipt: {
      ...audit,
      sourceSha256: sha256(input.bundle),
      sourceActivityCount:
        input.bundle.activities.length,
      projectedActivityCount: activities.length,
      projectedLifecycleEvents: lifecycle.length,
      projectedJournals: journals.length,
      sourceRecordIdMap: Object.fromEntries(activityMap),
    },
  };
}

export function importMoteContinuityBundle(input: {
  readonly store: Pick<
    SqliteMoteContinuityStore,
    | "appendActivity"
    | "appendActivityLifecycle"
    | "appendJournal"
  >;
  readonly bundle: MoteContinuityImportBundle;
  readonly audit: DelosMigrationAuditMetadata;
  readonly knownReferences: ContinuityReferenceIndex;
}) {
  const projected = projectMoteContinuityImport(input);

  let appended = 0;
  let replayed = 0;
  for (const activity of projected.activities) {
    const outcome = input.store.appendActivity(activity);
    if (outcome.status === "rejected") {
      throw new Error(outcome.reason);
    }
    if (outcome.status === "appended") appended += 1;
    else replayed += 1;
  }

  if (projected.lifecycle.length > 0) {
    const outcome = input.store.appendActivityLifecycle(
      projected.lifecycle,
    );
    if (outcome.status === "rejected") {
      throw new Error(outcome.reason);
    }
    if (outcome.status === "appended") {
      appended += projected.lifecycle.length;
    } else {
      replayed += projected.lifecycle.length;
    }
  }

  for (const journal of projected.journals) {
    const outcome = input.store.appendJournal(journal);
    if (outcome.status === "rejected") {
      throw new Error(outcome.reason);
    }
    if (outcome.status === "appended") appended += 1;
    else replayed += 1;
  }

  return {
    status:
      appended === 0 ? "already_imported" : "imported",
    appended,
    replayed,
    receipt: projected.receipt,
  } as const;
}
