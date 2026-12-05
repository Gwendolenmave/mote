import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import {
  deriveMoteEpisodeId,
  type MoteEpisodeClaim,
  type MoteEpisodeEventEnvelope,
  type MoteEpisodeScope,
} from "../../core/domain/episode.js";
import type { SqliteMoteEpisodeStore } from "../episodes/sqlite/mote-episode-store.js";
import {
  normalizeDelosMigrationAudit,
  type DelosMigrationAuditMetadata,
} from "./migration-audit.js";

const DELOS_EPISODE_SCHEMA_VERSION = 2;
const DELOS_DOMAINS = new Set([
  "relationship",
  "project",
  "planning",
  "daily",
  "scene",
  "proactive",
  "uncertain",
]);
const DELOS_REALMS = new Set(["reality", "au", "uncertain"]);
const SHA256_PREFIXED = /^sha256:([a-f0-9]{64})$/u;

export interface DelosEpisodeProjectionRow {
  readonly legacyEpisodeId: string;
  readonly conversationId: string;
  readonly realm: string;
  readonly auId: string | null;
  readonly domain: string;
  readonly startMessageId: string;
  readonly endMessageId: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly title: string;
  readonly status: string;
  readonly sourceHash: string;
  readonly indexVersion: string;
  readonly summaryVersion: string;
  readonly publishedPayload: unknown | null;
  readonly messageCount: number;
  readonly messageIds: readonly string[];
  readonly membershipValid: boolean;
}

export interface DelosEpisodeDatabaseSnapshot {
  readonly schemaVersion: number;
  readonly rows: readonly DelosEpisodeProjectionRow[];
  readonly historyPayloads: readonly {
    readonly episodeId: string;
    readonly seq: number;
    readonly payload: unknown;
    readonly supersededReason: string;
    readonly supersededAt: string;
  }[];
  readonly overridesApplied: readonly {
    readonly overrideId: string;
    readonly kind: string;
    readonly op: string;
    readonly target: string;
    readonly state: string;
    readonly detail: string | null;
  }[];
}

export interface DelosEpisodeMigrationSkipped {
  readonly legacyEpisodeId: string;
  readonly reason: string;
}

export interface DelosEpisodeMigrationReceipt
  extends DelosMigrationAuditMetadata {
  readonly sourceSchemaVersion: number;
  readonly sourceSha256: string;
  readonly sourceRowCount: number;
  readonly publishedRowCount: number;
  readonly projectedEvents: number;
  readonly historyPayloadCount: number;
  readonly overrideReceiptCount: number;
  readonly historyMode: "published_snapshot";
  readonly legacyIdMap: Readonly<Record<string, string>>;
  readonly skipped: readonly DelosEpisodeMigrationSkipped[];
}

export interface ProjectedDelosEpisodeMigration {
  readonly events: readonly MoteEpisodeEventEnvelope[];
  readonly receipt: DelosEpisodeMigrationReceipt;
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

function object(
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

function text(
  value: unknown,
  code: string,
): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(code);
  }
  return value.trim();
}

function canonicalInstant(
  value: string,
  code: string,
): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(code);
  return new Date(ms).toISOString();
}

function json(
  raw: string,
  code: string,
): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Error(code);
  }
}

function tableColumns(
  db: DatabaseSync,
  table: string,
): readonly string[] {
  return (
    db.prepare("PRAGMA table_info(" + table + ")").all() as Array<{
      name: string;
    }>
  ).map((column) => String(column.name));
}

function requireColumns(
  db: DatabaseSync,
  table: string,
  required: readonly string[],
): void {
  const found = new Set(tableColumns(db, table));
  if (!required.every((column) => found.has(column))) {
    throw new Error("delos_episode_schema_invalid:" + table);
  }
}

export function readDelosEpisodeProjectionDatabase(
  databasePath: string,
): DelosEpisodeDatabaseSnapshot {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const integrity = db
      .prepare("PRAGMA integrity_check")
      .get() as { integrity_check: string };
    if (integrity.integrity_check !== "ok") {
      throw new Error(
        "delos_episode_source_integrity_failed:" +
          integrity.integrity_check,
      );
    }

    const versionRow = db
      .prepare(
        "SELECT value FROM meta WHERE key='schema_version'",
      )
      .get() as { value: string } | undefined;
    if (
      versionRow === undefined ||
      !/^\d+$/u.test(versionRow.value)
    ) {
      throw new Error("delos_episode_schema_version_invalid");
    }
    const schemaVersion = Number(versionRow.value);
    if (schemaVersion !== DELOS_EPISODE_SCHEMA_VERSION) {
      throw new Error(
        "delos_episode_schema_unsupported:" + schemaVersion,
      );
    }

    requireColumns(db, "episodes", [
      "episode_id",
      "thread",
      "realm",
      "au_id",
      "domain",
      "start_message_id",
      "end_message_id",
      "started_at_utc",
      "ended_at_utc",
      "title",
      "status",
      "source_hash",
      "index_version",
      "summary_version",
      "published_payload",
      "message_count",
    ]);
    requireColumns(db, "episode_messages", [
      "conversation_id",
      "message_id",
      "episode_id",
      "seq",
    ]);
    requireColumns(db, "history_payloads", [
      "episode_id",
      "seq",
      "payload",
      "superseded_reason",
      "superseded_at",
    ]);
    requireColumns(db, "overrides_applied", [
      "override_id",
      "kind",
      "op",
      "target",
      "state",
      "detail",
    ]);

    const mappings = db
      .prepare(
        "SELECT conversation_id,message_id,episode_id,seq " +
          "FROM episode_messages ORDER BY episode_id,seq",
      )
      .all() as Array<{
        conversation_id: string;
        message_id: string;
        episode_id: string;
        seq: number;
      }>;
    const byEpisode = new Map<string, Array<{
      conversationId: string;
      messageId: string;
      seq: number;
    }>>();
    for (const row of mappings) {
      const list = byEpisode.get(String(row.episode_id)) ?? [];
      list.push({
        conversationId: String(row.conversation_id),
        messageId: String(row.message_id),
        seq: Number(row.seq),
      });
      byEpisode.set(String(row.episode_id), list);
    }

    const rawRows = db
      .prepare(
        "SELECT episode_id,thread,realm,au_id,domain,start_message_id," +
          "end_message_id,started_at_utc,ended_at_utc,title,status," +
          "source_hash,index_version,summary_version,published_payload," +
          "message_count FROM episodes ORDER BY started_at_utc,episode_id",
      )
      .all() as Array<{
        episode_id: string;
        thread: string;
        realm: string;
        au_id: string | null;
        domain: string;
        start_message_id: string;
        end_message_id: string;
        started_at_utc: string;
        ended_at_utc: string;
        title: string;
        status: string;
        source_hash: string;
        index_version: string;
        summary_version: string;
        published_payload: string | null;
        message_count: number;
      }>;

    const rows = rawRows.map((row) => ({
      legacyEpisodeId: String(row.episode_id),
      conversationId: String(row.thread),
      realm: String(row.realm),
      auId: row.au_id === null ? null : String(row.au_id),
      domain: String(row.domain),
      startMessageId: String(row.start_message_id),
      endMessageId: String(row.end_message_id),
      startedAt: canonicalInstant(
        String(row.started_at_utc),
        "delos_episode_started_at_invalid",
      ),
      endedAt: canonicalInstant(
        String(row.ended_at_utc),
        "delos_episode_ended_at_invalid",
      ),
      title: String(row.title),
      status: String(row.status),
      sourceHash: String(row.source_hash),
      indexVersion: String(row.index_version),
      summaryVersion: String(row.summary_version),
      publishedPayload:
        row.published_payload === null
          ? null
          : json(
              row.published_payload,
              "delos_episode_published_payload_invalid_json",
            ),
      messageCount: Number(row.message_count),
      messageIds: (byEpisode.get(String(row.episode_id)) ?? [])
        .map((mapping) => mapping.messageId),
      membershipValid:
        (byEpisode.get(String(row.episode_id)) ?? []).every(
          (entry, index) =>
            entry.seq === index &&
            entry.conversationId === String(row.thread),
        ),
    }));

    const historyPayloads = (
      db.prepare(
        "SELECT episode_id,seq,payload,superseded_reason,superseded_at " +
          "FROM history_payloads ORDER BY episode_id,seq",
      ).all() as Array<{
        episode_id: string;
        seq: number;
        payload: string;
        superseded_reason: string;
        superseded_at: string;
      }>
    ).map((row) => ({
      episodeId: String(row.episode_id),
      seq: Number(row.seq),
      payload: json(
        row.payload,
        "delos_episode_history_payload_invalid_json",
      ),
      supersededReason: String(row.superseded_reason),
      supersededAt: canonicalInstant(
        String(row.superseded_at),
        "delos_episode_history_time_invalid",
      ),
    }));

    const overridesApplied = (
      db.prepare(
        "SELECT override_id,kind,op,target,state,detail " +
          "FROM overrides_applied ORDER BY override_id",
      ).all() as Array<{
        override_id: string;
        kind: string;
        op: string;
        target: string;
        state: string;
        detail: string | null;
      }>
    ).map((row) => ({
      overrideId: String(row.override_id),
      kind: String(row.kind),
      op: String(row.op),
      target: String(row.target),
      state: String(row.state),
      detail: row.detail === null ? null : String(row.detail),
    }));

    return {
      schemaVersion,
      rows,
      historyPayloads,
      overridesApplied,
    };
  } finally {
    db.close();
  }
}

interface ParsedPayload {
  readonly title: string | null;
  readonly summary: string;
  readonly claims: readonly MoteEpisodeClaim[];
  readonly sourceHash: string;
  readonly realm: string;
  readonly auId: string | null;
  readonly domain: string;
  readonly sourceBasis: "model" | "owner_override";
  readonly createdAt: string;
}

function parsePayload(
  raw: unknown,
  membership: ReadonlySet<string>,
): ParsedPayload {
  const payload = object(
    raw,
    "delos_episode_payload_invalid",
  );
  if (payload["payload_version"] !== "pl-v1") {
    throw new Error("delos_episode_payload_version_unsupported");
  }
  const title =
    payload["title"] === null
      ? null
      : text(payload["title"], "delos_episode_payload_title_invalid");
  const summary = text(
    payload["summary"],
    "delos_episode_payload_summary_invalid",
  );
  if (!Array.isArray(payload["claims"])) {
    throw new Error("delos_episode_payload_claims_invalid");
  }

  const provenance = object(
    payload["provenance"],
    "delos_episode_payload_provenance_invalid",
  );
  const sourceHash = text(
    provenance["source_hash"],
    "delos_episode_payload_source_hash_invalid",
  );
  if (!SHA256_PREFIXED.test(sourceHash)) {
    throw new Error("delos_episode_payload_source_hash_invalid");
  }
  const realm = text(
    provenance["effective_realm"],
    "delos_episode_payload_realm_invalid",
  );
  if (!DELOS_REALMS.has(realm)) {
    throw new Error("delos_episode_payload_realm_invalid");
  }
  const auId =
    provenance["effective_au_id"] === null
      ? null
      : text(
          provenance["effective_au_id"],
          "delos_episode_payload_au_invalid",
        );
  if (
    (realm === "au" && auId === null) ||
    (realm !== "au" && auId !== null)
  ) {
    throw new Error("delos_episode_payload_au_invalid");
  }
  const domain = text(
    provenance["effective_domain"],
    "delos_episode_payload_domain_invalid",
  );
  if (!DELOS_DOMAINS.has(domain)) {
    throw new Error("delos_episode_payload_domain_invalid");
  }
  const sourceBasis = provenance["source_basis"];
  if (
    sourceBasis !== "model" &&
    sourceBasis !== "owner_override"
  ) {
    throw new Error("delos_episode_payload_source_basis_invalid");
  }
  if (
    sourceBasis === "model" &&
    (
      typeof provenance["generator"] !== "object" ||
      provenance["generator"] === null ||
      Array.isArray(provenance["generator"])
    )
  ) {
    throw new Error("delos_episode_payload_generator_invalid");
  }
  if (
    sourceBasis === "owner_override" &&
    provenance["generator"] !== null
  ) {
    throw new Error("delos_episode_payload_generator_invalid");
  }

  const claims = payload["claims"].map((rawClaim) => {
    const claim = object(
      rawClaim,
      "delos_episode_payload_claim_invalid",
    );
    const refs =
      claim["evidence_message_ids"] === undefined
        ? []
        : (() => {
            if (!Array.isArray(claim["evidence_message_ids"])) {
              throw new Error(
                "delos_episode_payload_claim_evidence_invalid",
              );
            }
            return claim["evidence_message_ids"].map((ref) =>
              text(
                ref,
                "delos_episode_payload_claim_evidence_invalid",
              )
            );
          })();
    for (const ref of refs) {
      const bare = ref.split("#", 1)[0]!;
      if (!membership.has(bare)) {
        throw new Error(
          "delos_episode_payload_claim_evidence_outside_membership",
        );
      }
    }
    if (sourceBasis === "model" && refs.length === 0) {
      throw new Error(
        "delos_episode_payload_model_claim_without_evidence",
      );
    }
    return {
      text: text(
        claim["text"],
        "delos_episode_payload_claim_text_invalid",
      ),
      evidenceRefs: refs,
    };
  });

  const createdAtRaw = text(
    provenance["created_at"],
    "delos_episode_payload_created_at_invalid",
  );
  if (!/[+-]08:00$/u.test(createdAtRaw)) {
    throw new Error(
      "delos_episode_payload_created_at_not_shanghai",
    );
  }

  return {
    title,
    summary,
    claims,
    sourceHash,
    realm,
    auId,
    domain,
    sourceBasis,
    createdAt: canonicalInstant(
      createdAtRaw,
      "delos_episode_payload_created_at_invalid",
    ),
  };
}

function scopeFor(domain: string): MoteEpisodeScope {
  return { kind: "domain", id: domain };
}

function eventId(
  audit: DelosMigrationAuditMetadata,
  legacyEpisodeId: string,
): string {
  return "migration-episode:" +
    createHash("sha256")
      .update(
        [
          audit.sourceRepository,
          audit.sourceVersion,
          legacyEpisodeId,
        ].join("\u0000"),
        "utf8",
      )
      .digest("hex")
      .slice(0, 48);
}

export function projectDelosEpisodeMigration(input: {
  readonly snapshot: DelosEpisodeDatabaseSnapshot;
  readonly audit: DelosMigrationAuditMetadata;
}): ProjectedDelosEpisodeMigration {
  const audit = normalizeDelosMigrationAudit(input.audit);
  if (input.snapshot.schemaVersion !== DELOS_EPISODE_SCHEMA_VERSION) {
    throw new Error(
      "delos_episode_schema_unsupported:" +
        input.snapshot.schemaVersion,
    );
  }

  const events: MoteEpisodeEventEnvelope[] = [];
  const skipped: DelosEpisodeMigrationSkipped[] = [];
  const legacyIdMap: Record<string, string> = {};
  let publishedRowCount = 0;

  for (const row of input.snapshot.rows) {
    if (row.publishedPayload === null) {
      skipped.push({
        legacyEpisodeId: row.legacyEpisodeId,
        reason: "published_payload_missing",
      });
      continue;
    }
    publishedRowCount += 1;

    try {
      if (
        !row.membershipValid ||
        !Number.isSafeInteger(row.messageCount) ||
        row.messageCount < 1 ||
        row.messageIds.length !== row.messageCount ||
        new Set(row.messageIds).size !== row.messageIds.length ||
        row.messageIds[0] !== row.startMessageId ||
        row.messageIds.at(-1) !== row.endMessageId
      ) {
        throw new Error("membership_invalid");
      }
      if (
        row.status !== "closed" &&
        row.status !== "open_at_archive_end"
      ) {
        throw new Error("status_invalid");
      }

      const membership = new Set(row.messageIds);
      const payload = parsePayload(
        row.publishedPayload,
        membership,
      );
      if (
        payload.sourceHash !== row.sourceHash ||
        payload.realm !== row.realm ||
        payload.auId !== row.auId ||
        payload.domain !== row.domain
      ) {
        throw new Error("published_identity_mismatch");
      }
      const hashMatch = SHA256_PREFIXED.exec(payload.sourceHash);
      if (hashMatch === null) {
        throw new Error("source_hash_invalid");
      }

      const source = {
        kind: "conversation_span" as const,
        conversationId: row.conversationId,
        firstTurnId: row.startMessageId,
        lastTurnId: row.endMessageId,
        messageIds: [...row.messageIds],
        sourceHash: hashMatch[1]!,
      };
      const moteEpisodeId = deriveMoteEpisodeId(source);
      legacyIdMap[row.legacyEpisodeId] = moteEpisodeId;

      const owner = payload.sourceBasis === "owner_override";
      events.push({
        schemaVersion: 1,
        eventId: eventId(
          audit,
          row.legacyEpisodeId,
        ),
        occurredAt: payload.createdAt,
        actor: owner
          ? { kind: "owner" }
          : { kind: "system" },
        event: {
          type: "episode_created",
          snapshot: {
            episodeId: moteEpisodeId,
            title: payload.title ?? text(
              row.title,
              "delos_episode_row_title_invalid",
            ),
            summary: payload.summary,
            claims: payload.claims,
            startedAt: row.startedAt,
            endedAt: row.endedAt,
            scope: scopeFor(payload.domain),
            source,
            provenance: owner
              ? { kind: "owner_authored" }
              : {
                  kind: "imported",
                  source:
                    "delos-episode-projection:" +
                    audit.sourceVersion,
                },
            revision: 0,
          },
        },
      });
    } catch (error) {
      skipped.push({
        legacyEpisodeId: row.legacyEpisodeId,
        reason:
          error instanceof Error
            ? "delos_episode_" + error.message
            : "delos_episode_projection_failed",
      });
    }
  }

  const sourceSha256 = sha256({
    schemaVersion: input.snapshot.schemaVersion,
    rows: input.snapshot.rows,
    historyPayloads: input.snapshot.historyPayloads,
    overridesApplied: input.snapshot.overridesApplied,
  });

  return {
    events,
    receipt: {
      ...audit,
      sourceSchemaVersion: input.snapshot.schemaVersion,
      sourceSha256,
      sourceRowCount: input.snapshot.rows.length,
      publishedRowCount,
      projectedEvents: events.length,
      historyPayloadCount:
        input.snapshot.historyPayloads.length,
      overrideReceiptCount:
        input.snapshot.overridesApplied.length,
      historyMode: "published_snapshot",
      legacyIdMap,
      skipped,
    },
  };
}

export function importDelosEpisodeMigration(input: {
  readonly store: Pick<SqliteMoteEpisodeStore, "append">;
  readonly snapshot: DelosEpisodeDatabaseSnapshot;
  readonly audit: DelosMigrationAuditMetadata;
}) {
  const projected = projectDelosEpisodeMigration({
    snapshot: input.snapshot,
    audit: input.audit,
  });
  const outcome = input.store.append(projected.events);
  return {
    outcome,
    receipt: projected.receipt,
  };
}
