import type {
  AgentActivityRecord,
  AgentActivityScope,
} from "../domain/agent-activity.js";
import type { DailyJournalEntry } from "../domain/daily-journal.js";
import type { MoteMemoryActiveScope } from "../domain/memory-ledger.js";

export interface MoteContinuityActivityEntry {
  readonly id: string;
  readonly occurredAt: string;
  readonly agentId: string;
  readonly source: string;
  readonly conversationId: string;
  readonly kind: AgentActivityRecord["kind"];
  readonly note: string | null;
  readonly continuation: AgentActivityRecord["continuation"];
  readonly delivery: AgentActivityRecord["delivery"];
  readonly contextRefs: AgentActivityRecord["contextRefs"];
}

export interface MoteContinuityJournalEntry {
  readonly date: string;
  readonly timezone: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly body: string;
  readonly bodySha256: string;
  readonly modelIdentity: string;
  readonly sourceCount: number;
}

export interface MoteContinuityContext {
  readonly asOf: string;
  readonly activities: readonly MoteContinuityActivityEntry[];
  readonly journals: readonly MoteContinuityJournalEntry[];
}

export interface MoteContinuityContextReader {
  read(input: {
    readonly nowIso: string;
    readonly activeScopes: readonly MoteMemoryActiveScope[];
    readonly maxActivities?: number;
    readonly maxJournals?: number;
    readonly maxChars?: number;
  }): MoteContinuityContext | Promise<MoteContinuityContext>;
}

function scopeMatches(
  scope: AgentActivityScope | undefined,
  activeScopes: readonly MoteMemoryActiveScope[],
): boolean {
  if (scope === undefined || scope.kind === "global") return true;
  return activeScopes.some(
    (active) =>
      active.kind === scope.kind &&
      active.id === scope.id,
  );
}

function boundedNonNegative(
  value: number,
  max: number,
  code: string,
): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new Error(code);
  }
  return value;
}

export function createMoteContinuityContextReader(input: {
  readonly readActivities: () =>
    | readonly AgentActivityRecord[]
    | Promise<readonly AgentActivityRecord[]>;
  readonly readJournals: () =>
    | readonly DailyJournalEntry[]
    | Promise<readonly DailyJournalEntry[]>;
}): MoteContinuityContextReader {
  return {
    async read(request): Promise<MoteContinuityContext> {
      const nowMs = Date.parse(request.nowIso);
      if (!Number.isFinite(nowMs)) {
        throw new Error("mote_continuity_context_time_invalid");
      }
      const maxActivities = boundedNonNegative(
        request.maxActivities ?? 8,
        64,
        "mote_continuity_activity_limit_invalid",
      );
      const maxJournals = boundedNonNegative(
        request.maxJournals ?? 3,
        31,
        "mote_continuity_journal_limit_invalid",
      );
      let remaining = boundedNonNegative(
        request.maxChars ?? 12_000,
        100_000,
        "mote_continuity_char_budget_invalid",
      );

      const activities: MoteContinuityActivityEntry[] = [];
      const candidates = [...await input.readActivities()]
        .filter(
          (record) =>
            Date.parse(record.occurredAt) <= nowMs &&
            scopeMatches(record.scope, request.activeScopes),
        )
        .sort(
          (left, right) =>
            right.occurredAt.localeCompare(left.occurredAt) ||
            left.identity.activityId.localeCompare(right.identity.activityId),
        );
      for (const record of candidates) {
        const cost =
          (record.note?.length ?? 0) +
          (record.continuation?.text.length ?? 0) +
          (record.delivery.text?.length ?? 0);
        if (cost > remaining) continue;
        activities.push({
          id: record.identity.activityId,
          occurredAt: record.occurredAt,
          agentId: record.identity.agentId,
          source: record.identity.source,
          conversationId: record.identity.conversationId,
          kind: record.kind,
          note: record.note,
          continuation:
            record.continuation === null
              ? null
              : { ...record.continuation },
          delivery: { ...record.delivery },
          contextRefs: record.contextRefs.map((ref) => ({ ...ref })),
        });
        remaining -= cost;
        if (activities.length >= maxActivities) break;
      }

      const journals: MoteContinuityJournalEntry[] = [];
      const journalCandidates = [...await input.readJournals()]
        .filter(
          (entry) =>
            Date.parse(entry.target.windowEnd) <= nowMs &&
            scopeMatches(entry.scope, request.activeScopes),
        )
        .sort(
          (left, right) =>
            right.target.windowEnd.localeCompare(left.target.windowEnd) ||
            left.bodySha256.localeCompare(right.bodySha256),
        );
      for (const journal of journalCandidates) {
        if (journal.body.length > remaining) continue;
        journals.push({
          date: journal.target.date,
          timezone: journal.target.timezone,
          windowStart: journal.target.windowStart,
          windowEnd: journal.target.windowEnd,
          body: journal.body,
          bodySha256: journal.bodySha256,
          modelIdentity: journal.modelIdentity,
          sourceCount: journal.sourceManifest.length,
        });
        remaining -= journal.body.length;
        if (journals.length >= maxJournals) break;
      }

      return {
        asOf: new Date(nowMs).toISOString(),
        activities,
        journals,
      };
    },
  };
}
