import { createHash } from "node:crypto";

import {
  createMoteInterest,
  type MoteInterestEntry,
  type MoteInterestOrigin,
  type MoteInterestStatus,
  type MotePresentedEvidence,
  type MoteReadingNote,
} from "../../core/domain/interest.js";
import type {
  MoteInterestEventEnvelope,
} from "../../core/domain/interest-ledger.js";
import type { SqliteMoteInterestStore } from "../interests/sqlite/mote-interest-store.js";
import {
  normalizeDelosMigrationAudit,
  type DelosMigrationAuditMetadata,
} from "./migration-audit.js";

export interface DelosAgoraMigrationOptions {
  readonly legacyAgentId: string;
  readonly ownerDefinedLabel?: string;
  readonly agentChosenLabel?: string;
  readonly conversationLinkLabel?: string;
}

export interface DelosAgoraMigrationSkipped {
  readonly operationId: string;
  readonly kind: string;
  readonly legacyId?: string;
  readonly reason: string;
}

export interface DelosAgoraMigrationReceipt extends DelosMigrationAuditMetadata {
  readonly sourceSha256: string;
  readonly projectedEvents: number;
  readonly interestIdMap: Readonly<Record<string, string>>;
  readonly noteIdMap: Readonly<Record<string, string>>;
  readonly skipped: readonly DelosAgoraMigrationSkipped[];
}

export interface ProjectedDelosAgoraMigration {
  readonly events: readonly MoteInterestEventEnvelope[];
  readonly receipt: DelosAgoraMigrationReceipt;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("delos_agora_invalid_" + label);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("delos_agora_invalid_" + label);
  }
  return value;
}

function array(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("delos_agora_invalid_" + label);
  }
  return value;
}

function stableSerialize(value: unknown): string {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(stableSerialize).join(",") + "]";
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + stableSerialize(record[key]))
      .join(",") + "}";
  }
  throw new Error("delos_agora_unsupported_value");
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function delosAgoraPayloadHash(payload: unknown): string {
  return hash(stableSerialize(payload));
}

function safeId(raw: string, namespace: string): string {
  if (/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u.test(raw)) return raw;
  return namespace + ":" + hash(raw).slice(0, 40);
}

function eventId(operationId: string, kind: string, legacyId: string): string {
  return "migration:" +
    hash([operationId, kind, legacyId].join("\u0000")).slice(0, 48);
}

function safeAgentId(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._:@/-]{0,127}$/u.test(normalized)
    ? normalized
    : "legacy-agent:" + hash(raw).slice(0, 32);
}

function boundedOtherLabel(raw: string): string {
  const value = "legacy:" + raw.trim();
  return Array.from(value).length <= 128
    ? value
    : "legacy-label:" + hash(raw).slice(0, 32);
}

function mapOrigin(
  raw: unknown,
  options: DelosAgoraMigrationOptions,
  noteIdMap: ReadonlyMap<string, string>,
): MoteInterestOrigin {
  const origin = object(raw, "interest_origin");
  const kind = text(origin["kind"], "interest_origin_kind");

  if (kind === "seed") {
    return {
      kind: "imported",
      source: "legacy-seed:" + text(origin["seedKey"], "seed_key"),
    };
  }
  if (kind === "reading_tangent") {
    const legacyNoteId = text(origin["noteId"], "tangent_note_id");
    const mappedNoteId = noteIdMap.get(legacyNoteId);
    if (mappedNoteId === undefined) {
      throw new Error("legacy_reading_tangent_note_missing");
    }
    return {
      kind: "agent_chosen",
      agentId: safeAgentId(options.legacyAgentId),
      fromNoteId: mappedNoteId,
    };
  }
  if (kind === "external") {
    const label = text(origin["label"], "external_label");
    if (
      options.ownerDefinedLabel !== undefined &&
      label === options.ownerDefinedLabel
    ) {
      return { kind: "owner_defined" };
    }
    if (
      options.agentChosenLabel !== undefined &&
      label === options.agentChosenLabel
    ) {
      return {
        kind: "agent_chosen",
        agentId: safeAgentId(options.legacyAgentId),
      };
    }
    if (
      options.conversationLinkLabel !== undefined &&
      label === options.conversationLinkLabel
    ) {
      return { kind: "conversation_link" };
    }
    return { kind: "other", label: boundedOtherLabel(label) };
  }

  return { kind: "other", label: boundedOtherLabel(kind) };
}

interface LegacyInterestSnapshot {
  readonly legacyId: string;
  readonly topic: string;
  readonly status: MoteInterestStatus;
  readonly origin: unknown;
  readonly sourceRefs: readonly string[];
  readonly noteRefs: readonly string[];
  readonly nextQuestion?: string;
}

function parseInterest(raw: unknown): LegacyInterestSnapshot {
  const value = object(raw, "interest");
  const status = text(value["status"], "interest_status");
  if (status !== "active" && status !== "paused" && status !== "abandoned") {
    throw new Error("delos_agora_invalid_interest_status");
  }
  return {
    legacyId: text(value["id"], "interest_id"),
    topic: text(value["topic"], "interest_topic"),
    status,
    origin: value["origin"],
    sourceRefs: array(value["sourceRefs"], "source_refs").map((item) =>
      text(item, "source_ref")
    ),
    noteRefs: array(value["noteRefs"], "note_refs").map((item) =>
      text(item, "note_ref")
    ),
    ...(typeof value["nextQuestion"] === "string" &&
      value["nextQuestion"].trim().length > 0
      ? { nextQuestion: value["nextQuestion"] }
      : {}),
  };
}

interface ParsedCommit {
  readonly operationId: string;
  readonly committedAt: string;
  readonly interests: readonly LegacyInterestSnapshot[];
  readonly readingNote?: Record<string, unknown>;
  readonly presentedEvidence: readonly Record<string, unknown>[];
  readonly worldItems: readonly Record<string, unknown>[];
  readonly sourcePayload: Record<string, unknown>;
}

function parseCommit(raw: unknown): ParsedCommit {
  const value = object(raw, "commit");
  if (value["schemaVersion"] !== 1) {
    throw new Error("delos_agora_unsupported_schema");
  }
  const payload = {
    operationId: text(value["operationId"], "operation_id"),
    committedAt: text(value["committedAt"], "committed_at"),
    worldItems: array(value["worldItems"], "world_items"),
    presentedEvidence: array(
      value["presentedEvidence"],
      "presented_evidence",
    ),
    interests: array(value["interests"], "interests"),
    ...(value["readingNote"] === undefined
      ? {}
      : { readingNote: value["readingNote"] }),
    ...(value["transactionInputHash"] === undefined
      ? {}
      : { transactionInputHash: value["transactionInputHash"] }),
  };
  const expected = text(value["payloadHash"], "payload_hash");
  if (delosAgoraPayloadHash(payload) !== expected) {
    throw new Error("delos_agora_payload_hash_mismatch");
  }

  return {
    operationId: payload.operationId,
    committedAt: payload.committedAt,
    interests: payload.interests.map(parseInterest),
    ...(payload.readingNote === undefined
      ? {}
      : { readingNote: object(payload.readingNote, "reading_note") }),
    presentedEvidence: payload.presentedEvidence.map((item) =>
      object(item, "presented_evidence_item")
    ),
    worldItems: payload.worldItems.map((item) =>
      object(item, "world_item")
    ),
    sourcePayload: payload,
  };
}

function mapNoteId(raw: string): string {
  return safeId(raw, "legacy-note");
}

function mapRunId(raw: string): string {
  return safeId(raw, "legacy-run");
}

function mapReadingNote(
  raw: Record<string, unknown>,
): MoteReadingNote {
  const legacyId = text(raw["id"], "reading_note_id");
  const disposition = raw["disposition"];
  const validDisposition =
    disposition === "continue" ||
    disposition === "pause" ||
    disposition === "fork" ||
    disposition === "abandon"
      ? disposition
      : undefined;

  return {
    id: mapNoteId(legacyId),
    runId: mapRunId(text(raw["runId"], "reading_run_id")),
    sourceVersionId: safeId(
      text(raw["sourceVersionId"], "source_version_id"),
      "legacy-source-version",
    ),
    windowIds: array(raw["windowIds"], "reading_window_ids").map((item) =>
      safeId(text(item, "window_id"), "legacy-window")
    ),
    committedAt: text(raw["committedAt"], "reading_committed_at"),
    body: text(raw["body"], "reading_body"),
    ...(typeof raw["unresolvedQuestion"] === "string" &&
      raw["unresolvedQuestion"].trim().length > 0
      ? { unresolvedQuestion: raw["unresolvedQuestion"] }
      : {}),
    ...(validDisposition === undefined
      ? {}
      : { disposition: validDisposition }),
  };
}

function mapEvidence(
  raw: readonly Record<string, unknown>[],
): readonly MotePresentedEvidence[] {
  return raw.map((item) => ({
    runId: mapRunId(text(item["runId"], "evidence_run_id")),
    sourceVersionId: safeId(
      text(item["sourceVersionId"], "evidence_source_version_id"),
      "legacy-source-version",
    ),
    windowIds: array(item["windowIds"], "evidence_window_ids").map((window) =>
      safeId(text(window, "evidence_window_id"), "legacy-window")
    ),
  }));
}

function sourceRefForNote(
  note: MoteReadingNote,
  worldItems: readonly Record<string, unknown>[],
): string {
  const found = worldItems.find(
    (item) =>
      safeId(
        text(item["versionId"], "world_version_id"),
        "legacy-source-version",
      ) === note.sourceVersionId,
  );
  if (found === undefined) {
    throw new Error("delos_agora_note_source_version_not_retained");
  }
  return text(found["originalUrl"], "world_original_url");
}

function readingTangentDependency(raw: unknown): string | null {
  const origin = object(raw, "interest_origin");
  const kind = text(origin["kind"], "interest_origin_kind");
  return kind === "reading_tangent"
    ? text(origin["noteId"], "tangent_note_id")
    : null;
}

export function projectDelosAgoraMigration(input: {
  readonly commits: readonly unknown[];
  readonly options: DelosAgoraMigrationOptions;
  readonly audit: DelosMigrationAuditMetadata;
}): ProjectedDelosAgoraMigration {
  const audit = normalizeDelosMigrationAudit(input.audit);
  const commits = input.commits.map(parseCommit);
  const sourceSha256 = hash(stableSerialize(input.commits));
  const events: MoteInterestEventEnvelope[] = [];
  const skipped: DelosAgoraMigrationSkipped[] = [];
  const interestIdMap = new Map<string, string>();
  const noteIdMap = new Map<string, string>();
  const previous = new Map<string, LegacyInterestSnapshot>();
  const currentStatus = new Map<string, MoteInterestStatus>();
  const seenNotes = new Set<string>();

  for (const commit of commits) {
    const snapshots = new Map(
      commit.interests.map((interest) => [interest.legacyId, interest]),
    );

    const deferredTangents: LegacyInterestSnapshot[] = [];
    const projectInterest = (interest: LegacyInterestSnapshot): void => {
      try {
        const origin = mapOrigin(
          interest.origin,
          input.options,
          noteIdMap,
        );
        const created = createMoteInterest({
          topic: interest.topic,
          origin,
          ...(interest.nextQuestion === undefined
            ? {}
            : { nextQuestion: interest.nextQuestion }),
        });
        const priorMapped = interestIdMap.get(interest.legacyId);

        if (priorMapped === undefined) {
          interestIdMap.set(interest.legacyId, created.id);
          events.push({
            schemaVersion: 1,
            eventId: eventId(
              commit.operationId,
              "interest-created",
              interest.legacyId,
            ),
            occurredAt: commit.committedAt,
            event: {
              type: "interest_created",
              interestId: created.id,
              topic: created.topic,
              origin: created.origin,
              ...(created.nextQuestion === undefined
                ? {}
                : { nextQuestion: created.nextQuestion }),
            },
          });
          currentStatus.set(interest.legacyId, "active");
        } else if (priorMapped !== created.id) {
          throw new Error("legacy_interest_identity_changed");
        }
      } catch (error) {
        skipped.push({
          operationId: commit.operationId,
          kind: "interest",
          legacyId: interest.legacyId,
          reason: error instanceof Error
            ? error.message
            : "interest_projection_failed",
        });
      }
    };

    for (const interest of commit.interests) {
      try {
        const dependency = readingTangentDependency(interest.origin);
        if (
          dependency !== null &&
          !noteIdMap.has(dependency)
        ) {
          deferredTangents.push(interest);
          continue;
        }
        projectInterest(interest);
      } catch (error) {
        skipped.push({
          operationId: commit.operationId,
          kind: "interest",
          legacyId: interest.legacyId,
          reason: error instanceof Error
            ? error.message
            : "interest_projection_failed",
        });
      }
    }

    if (commit.readingNote !== undefined) {
      const legacyNoteId = text(
        commit.readingNote["id"],
        "reading_note_id",
      );
      if (!seenNotes.has(legacyNoteId)) {
        try {
          const newlyReferencing = commit.interests.filter((interest) => {
            if (!interest.noteRefs.includes(legacyNoteId)) return false;
            return !(previous.get(interest.legacyId)?.noteRefs ?? [])
              .includes(legacyNoteId);
          });
          if (newlyReferencing.length !== 1) {
            throw new Error("legacy_reading_note_owner_ambiguous");
          }
          const owner = newlyReferencing[0]!;
          const mappedInterestId = interestIdMap.get(owner.legacyId);
          if (mappedInterestId === undefined) {
            throw new Error("legacy_reading_note_interest_unmapped");
          }
          if (currentStatus.get(owner.legacyId) !== "active") {
            throw new Error("legacy_reading_note_interest_not_active");
          }

          const note = mapReadingNote(commit.readingNote);
          noteIdMap.set(legacyNoteId, note.id);
          const presented = mapEvidence(commit.presentedEvidence);
          const sourceRef = sourceRefForNote(note, commit.worldItems);

          events.push({
            schemaVersion: 1,
            eventId: eventId(
              commit.operationId,
              "reading-attached",
              legacyNoteId,
            ),
            occurredAt: commit.committedAt,
            event: {
              type: "reading_attached",
              interestId: mappedInterestId,
              sourceRef,
              note,
              presentedEvidence: presented,
            },
          });
          seenNotes.add(legacyNoteId);
        } catch (error) {
          skipped.push({
            operationId: commit.operationId,
            kind: "reading_note",
            legacyId: legacyNoteId,
            reason: error instanceof Error
              ? error.message
              : "reading_note_projection_failed",
          });
        }
      }
    }

    for (const interest of deferredTangents) {
      projectInterest(interest);
    }

    for (const interest of commit.interests) {
      const mapped = interestIdMap.get(interest.legacyId);
      if (mapped === undefined) continue;
      const before = currentStatus.get(interest.legacyId) ?? "active";
      if (interest.status === before) continue;

      if (before === "abandoned" && interest.status !== "abandoned") {
        skipped.push({
          operationId: commit.operationId,
          kind: "interest_status",
          legacyId: interest.legacyId,
          reason: "legacy_abandoned_interest_revival_blocked",
        });
        continue;
      }

      events.push({
        schemaVersion: 1,
        eventId: eventId(
          commit.operationId,
          "interest-status",
          interest.legacyId + ":" + interest.status,
        ),
        occurredAt: commit.committedAt,
        event: {
          type: "interest_status_changed",
          interestId: mapped,
          status: interest.status,
        },
      });
      currentStatus.set(interest.legacyId, interest.status);
    }

    previous.clear();
    for (const [legacyId, snapshot] of snapshots) {
      previous.set(legacyId, snapshot);
    }
  }

  return {
    events,
    receipt: {
      ...audit,
      sourceSha256,
      projectedEvents: events.length,
      interestIdMap: Object.fromEntries(
        [...interestIdMap.entries()].sort(([a], [b]) => a.localeCompare(b)),
      ),
      noteIdMap: Object.fromEntries(
        [...noteIdMap.entries()].sort(([a], [b]) => a.localeCompare(b)),
      ),
      skipped,
    },
  };
}

export function importDelosAgoraMigration(input: {
  readonly store: Pick<SqliteMoteInterestStore, "append">;
  readonly commits: readonly unknown[];
  readonly options: DelosAgoraMigrationOptions;
  readonly audit: DelosMigrationAuditMetadata;
}) {
  const projected = projectDelosAgoraMigration(input);
  const outcome = input.store.append(projected.events);
  return {
    outcome,
    receipt: projected.receipt,
  };
}
