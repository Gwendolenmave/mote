import { createHash } from "node:crypto";
import type {
  AgentActivityContextRef,
  AgentActivityScope,
} from "./agent-activity.js";

export const DAILY_JOURNAL_SCHEMA_VERSION = 1 as const;
export const DAILY_JOURNAL_BODY_MAX_CODE_POINTS = 6000;

export interface DailyJournalTarget {
  readonly date: string;
  readonly timezone: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly scheduledAt?: string;
}

export type DailyJournalSourceBinding =
  | {
      readonly kind: "context-ref";
      readonly ref: AgentActivityContextRef;
      readonly versionHash?: string;
    }
  | {
      readonly kind: "transcript-span";
      readonly conversationId: string;
      readonly turnId: string;
      readonly messageIds: readonly string[];
      readonly contentHash: string;
      readonly contextDomain?: string;
      readonly contextRealm?: string;
      readonly contextBranchId?: string | null;
    }
  | {
      readonly kind: "state-snapshot";
      readonly namespace: string;
      readonly observedAt: string;
      readonly snapshotHash: string;
    };

export interface DailyJournalCoverageInterval {
  readonly start: string;
  readonly end: string;
}

export interface DailyJournalCoverage {
  readonly lane: string;
  readonly inventoryCount: number;
  readonly includedCount: number;
  readonly omittedCount: number;
  readonly coveredIntervals?: readonly DailyJournalCoverageInterval[];
  readonly omittedIntervals?: readonly DailyJournalCoverageInterval[];
}

export interface DailyJournalEvidenceAudit {
  readonly inputFingerprint: string;
  readonly sourceReadsComplete: boolean;
  readonly manifestFingerprint: string;
}

export interface DailyJournalEntry {
  readonly schemaVersion: typeof DAILY_JOURNAL_SCHEMA_VERSION;
  readonly target: DailyJournalTarget;
  readonly scope?: AgentActivityScope;
  readonly body: string;
  readonly bodySha256: string;
  readonly sourceManifest: readonly DailyJournalSourceBinding[];
  readonly coverage: readonly DailyJournalCoverage[];
  readonly evidenceAudit?: DailyJournalEvidenceAudit;
  readonly promptSha256: string;
  readonly modelIdentity: string;
}

function digest(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function canonicalInstant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_journal_time_invalid");
  return new Date(ms).toISOString();
}

function validCivilDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export function validateDailyJournalTarget(
  value: DailyJournalTarget,
): DailyJournalTarget {
  if (!validCivilDate(value.date)) {
    throw new Error("mote_journal_date_invalid");
  }
  if (value.timezone.trim().length === 0 || value.timezone.length > 128) {
    throw new Error("mote_journal_timezone_invalid");
  }
  const start = canonicalInstant(value.windowStart);
  const end = canonicalInstant(value.windowEnd);
  if (Date.parse(end) <= Date.parse(start)) {
    throw new Error("mote_journal_window_invalid");
  }
  let scheduledAt: string | undefined;
  if (value.scheduledAt !== undefined) {
    scheduledAt = canonicalInstant(value.scheduledAt);
    if (
      Date.parse(scheduledAt) < Date.parse(start) ||
      Date.parse(scheduledAt) > Date.parse(end)
    ) {
      throw new Error("mote_journal_scheduled_at_invalid");
    }
  }
  return {
    date: value.date,
    timezone: value.timezone,
    windowStart: start,
    windowEnd: end,
    ...(scheduledAt === undefined ? {} : { scheduledAt }),
  };
}

function normalizeJournalScope(
  scope: AgentActivityScope | undefined,
): AgentActivityScope | undefined {
  if (scope === undefined) return undefined;
  if (scope.kind === "global") return { kind: "global" };
  if (
    typeof scope.id !== "string" ||
    scope.id.trim().length === 0 ||
    scope.id.length > 512
  ) {
    throw new Error("mote_journal_scope_invalid");
  }
  return { kind: scope.kind, id: scope.id.trim() };
}

function journalDigest(value: string, code: string): string {
  if (!/^[0-9a-f]{64}$/u.test(value)) {
    throw new Error(code);
  }
  return value;
}

function normalizeCoverageIntervals(
  entries: readonly DailyJournalCoverageInterval[] | undefined,
  target: DailyJournalTarget,
  code: string,
): readonly DailyJournalCoverageInterval[] | undefined {
  if (entries === undefined) return undefined;
  if (entries.length > 4096) throw new Error(code);
  const normalized: DailyJournalCoverageInterval[] = [];
  for (const entry of entries) {
    const start = canonicalInstant(entry.start);
    const end = canonicalInstant(entry.end);
    if (
      Date.parse(start) >= Date.parse(end) ||
      Date.parse(start) < Date.parse(target.windowStart) ||
      Date.parse(end) > Date.parse(target.windowEnd) ||
      (
        normalized.length > 0 &&
        Date.parse(normalized[normalized.length - 1]!.end) >
          Date.parse(start)
      )
    ) {
      throw new Error(code);
    }
    normalized.push({ start, end });
  }
  return normalized;
}

function normalizeCoverage(
  entries: readonly DailyJournalCoverage[],
  target: DailyJournalTarget,
): readonly DailyJournalCoverage[] {
  const lanes = new Set<string>();
  return entries.map((entry) => {
    const lane = entry.lane.trim();
    if (
      lane.length === 0 ||
      lane.length > 128 ||
      lanes.has(lane) ||
      !Number.isSafeInteger(entry.inventoryCount) ||
      !Number.isSafeInteger(entry.includedCount) ||
      !Number.isSafeInteger(entry.omittedCount) ||
      entry.inventoryCount < 0 ||
      entry.includedCount < 0 ||
      entry.omittedCount < 0 ||
      entry.inventoryCount !==
        entry.includedCount + entry.omittedCount
    ) {
      throw new Error("mote_journal_coverage_invalid");
    }
    lanes.add(lane);
    const coveredIntervals = normalizeCoverageIntervals(
      entry.coveredIntervals,
      target,
      "mote_journal_coverage_interval_invalid",
    );
    const omittedIntervals = normalizeCoverageIntervals(
      entry.omittedIntervals,
      target,
      "mote_journal_coverage_interval_invalid",
    );
    if (
      (entry.includedCount === 0 &&
        (coveredIntervals?.length ?? 0) > 0) ||
      (entry.omittedCount === 0 &&
        (omittedIntervals?.length ?? 0) > 0)
    ) {
      throw new Error("mote_journal_coverage_interval_invalid");
    }
    return {
      lane,
      inventoryCount: entry.inventoryCount,
      includedCount: entry.includedCount,
      omittedCount: entry.omittedCount,
      ...(coveredIntervals === undefined
        ? {}
        : { coveredIntervals }),
      ...(omittedIntervals === undefined
        ? {}
        : { omittedIntervals }),
    };
  });
}

function normalizeEvidenceAudit(
  value: DailyJournalEvidenceAudit | undefined,
): DailyJournalEvidenceAudit | undefined {
  if (value === undefined) return undefined;
  return {
    inputFingerprint: journalDigest(
      value.inputFingerprint,
      "mote_journal_input_fingerprint_invalid",
    ),
    sourceReadsComplete: value.sourceReadsComplete === true,
    manifestFingerprint: journalDigest(
      value.manifestFingerprint,
      "mote_journal_manifest_fingerprint_invalid",
    ),
  };
}

export function buildDailyJournalEntry(input: {
  readonly target: DailyJournalTarget;
  readonly scope?: AgentActivityScope;
  readonly body: string;
  readonly sourceManifest: readonly DailyJournalSourceBinding[];
  readonly coverage: readonly DailyJournalCoverage[];
  readonly evidenceAudit?: DailyJournalEvidenceAudit;
  readonly promptSha256: string;
  readonly modelIdentity: string;
}): DailyJournalEntry {
  const body = input.body.trim();
  if (
    body.length === 0 ||
    Array.from(body).length > DAILY_JOURNAL_BODY_MAX_CODE_POINTS ||
    /[\uD800-\uDFFF]/u.test(body)
  ) {
    throw new Error("mote_journal_body_invalid");
  }
  if (!/^[0-9a-f]{64}$/u.test(input.promptSha256)) {
    throw new Error("mote_journal_prompt_hash_invalid");
  }
  if (input.modelIdentity.trim().length === 0) {
    throw new Error("mote_journal_model_identity_invalid");
  }
  const target = validateDailyJournalTarget(input.target);
  const coverage = normalizeCoverage(input.coverage, target);
  const evidenceAudit = normalizeEvidenceAudit(input.evidenceAudit);
  return {
    schemaVersion: DAILY_JOURNAL_SCHEMA_VERSION,
    target,
    ...(input.scope === undefined
      ? {}
      : { scope: normalizeJournalScope(input.scope) }),
    body,
    bodySha256: digest(body),
    sourceManifest: input.sourceManifest.map((entry) => ({ ...entry })),
    coverage,
    ...(evidenceAudit === undefined ? {} : { evidenceAudit }),
    promptSha256: input.promptSha256,
    modelIdentity: input.modelIdentity,
  };
}
