import { createHash } from "node:crypto";

export const MOTE_EPISODE_SCHEMA_VERSION = 1 as const;

export type MoteEpisodeScope =
  | { readonly kind: "global" }
  | { readonly kind: "project"; readonly id: string }
  | { readonly kind: "domain"; readonly id: string };

export type MoteEpisodeSource =
  | {
      readonly kind: "conversation_span";
      readonly conversationId: string;
      readonly firstTurnId: string;
      readonly lastTurnId: string;
      readonly messageIds: readonly string[];
      readonly sourceHash: string;
    }
  | {
      readonly kind: "imported_record";
      readonly source: string;
      readonly recordId: string;
      readonly sourceHash: string;
    }
  | {
      readonly kind: "manual_entry";
      readonly entryId: string;
      readonly sourceHash: string;
    };

export interface MoteEpisodeClaim {
  readonly text: string;
  readonly evidenceRefs: readonly string[];
}

export type MoteEpisodeProvenance =
  | {
      readonly kind: "model_projection";
      readonly modelIdentity: string;
      readonly promptSha256: string;
    }
  | { readonly kind: "owner_authored" }
  | {
      readonly kind: "imported";
      readonly source: string;
    };

export interface MoteEpisodeSnapshot {
  readonly episodeId: string;
  readonly title: string;
  readonly summary: string;
  readonly claims: readonly MoteEpisodeClaim[];
  readonly startedAt: string;
  readonly endedAt: string;
  readonly scope: MoteEpisodeScope;
  readonly source: MoteEpisodeSource;
  readonly provenance: MoteEpisodeProvenance;
  readonly revision: number;
}

export interface MoteEpisodeCreatedEvent {
  readonly type: "episode_created";
  readonly snapshot: MoteEpisodeSnapshot;
}

export interface MoteEpisodeRevisedEvent {
  readonly type: "episode_revised";
  readonly snapshot: MoteEpisodeSnapshot;
  readonly reason: "source_changed" | "correction" | "model_upgrade";
}

export interface MoteEpisodeOwnerCorrectedEvent {
  readonly type: "episode_owner_corrected";
  readonly snapshot: MoteEpisodeSnapshot;
  readonly reason?: string;
}

export interface MoteEpisodeDeactivatedEvent {
  readonly type: "episode_deactivated";
  readonly episodeId: string;
  readonly reason?: string;
}

export type MoteEpisodeEvent =
  | MoteEpisodeCreatedEvent
  | MoteEpisodeRevisedEvent
  | MoteEpisodeOwnerCorrectedEvent
  | MoteEpisodeDeactivatedEvent;

export interface MoteEpisodeEventEnvelope {
  readonly schemaVersion: typeof MOTE_EPISODE_SCHEMA_VERSION;
  readonly eventId: string;
  readonly occurredAt: string;
  readonly actor:
    | { readonly kind: "owner" }
    | { readonly kind: "agent"; readonly id: string }
    | { readonly kind: "system" };
  readonly event: MoteEpisodeEvent;
}

export interface MoteEpisodeRecord {
  readonly episodeId: string;
  readonly snapshot: MoteEpisodeSnapshot;
  readonly lifecycle: "active" | "inactive";
  readonly authority: "owner" | "projection";
  readonly history: readonly MoteEpisodeEventEnvelope[];
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;

function canonicalInstant(value: string, code: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(code);
  const canonical = new Date(ms).toISOString();
  if (canonical !== value) throw new Error(code);
  return canonical;
}

function bounded(value: string, max: number, code: string): string {
  const text = value.trim();
  if (text.length === 0 || Array.from(text).length > max) {
    throw new Error(code);
  }
  return text;
}

function identifier(value: string, code: string): string {
  const id = value.trim();
  if (!SAFE_ID.test(id)) throw new Error(code);
  return id;
}

function sourceHash(source: MoteEpisodeSource): string {
  if (!SHA256.test(source.sourceHash)) {
    throw new Error("mote_episode_source_hash_invalid");
  }
  return source.sourceHash;
}

function validateScope(scope: MoteEpisodeScope): MoteEpisodeScope {
  if (scope.kind === "global") return { kind: "global" };
  return {
    kind: scope.kind,
    id: identifier(scope.id, "mote_episode_scope_invalid"),
  };
}

function validateSource(source: MoteEpisodeSource): MoteEpisodeSource {
  sourceHash(source);
  switch (source.kind) {
    case "manual_entry":
      return {
        kind: "manual_entry",
        entryId: identifier(source.entryId, "mote_episode_entry_invalid"),
        sourceHash: source.sourceHash,
      };
    case "imported_record":
      return {
        kind: "imported_record",
        source: bounded(source.source, 256, "mote_episode_import_source_invalid"),
        recordId: bounded(source.recordId, 1024, "mote_episode_record_invalid"),
        sourceHash: source.sourceHash,
      };
    case "conversation_span": {
      const messageIds = source.messageIds.map((id) =>
        identifier(id, "mote_episode_message_invalid")
      );
      if (
        messageIds.length === 0 ||
        messageIds.length > 512 ||
        new Set(messageIds).size !== messageIds.length
      ) {
        throw new Error("mote_episode_messages_invalid");
      }
      return {
        kind: "conversation_span",
        conversationId: identifier(
          source.conversationId,
          "mote_episode_conversation_invalid",
        ),
        firstTurnId: identifier(
          source.firstTurnId,
          "mote_episode_turn_invalid",
        ),
        lastTurnId: identifier(
          source.lastTurnId,
          "mote_episode_turn_invalid",
        ),
        messageIds,
        sourceHash: source.sourceHash,
      };
    }
  }
}

export function deriveMoteEpisodeId(source: MoteEpisodeSource): string {
  const valid = validateSource(source);
  const identity =
    valid.kind === "conversation_span"
      ? [
          valid.kind,
          valid.conversationId,
          valid.firstTurnId,
          valid.messageIds[0],
        ].join("\u0000")
      : valid.kind === "imported_record"
        ? [valid.kind, valid.source, valid.recordId].join("\u0000")
        : [valid.kind, valid.entryId].join("\u0000");
  return "ep-" +
    createHash("sha256").update(identity, "utf8").digest("hex").slice(0, 32);
}

export function validateMoteEpisodeSnapshot(
  snapshot: MoteEpisodeSnapshot,
): MoteEpisodeSnapshot {
  const source = validateSource(snapshot.source);
  const expectedId = deriveMoteEpisodeId(source);
  if (snapshot.episodeId !== expectedId) {
    throw new Error("mote_episode_identity_mismatch");
  }
  const startedAt = canonicalInstant(
    snapshot.startedAt,
    "mote_episode_started_at_invalid",
  );
  const endedAt = canonicalInstant(
    snapshot.endedAt,
    "mote_episode_ended_at_invalid",
  );
  if (Date.parse(endedAt) < Date.parse(startedAt)) {
    throw new Error("mote_episode_interval_invalid");
  }
  if (
    !Number.isSafeInteger(snapshot.revision) ||
    snapshot.revision < 0
  ) {
    throw new Error("mote_episode_revision_invalid");
  }
  const claims = snapshot.claims.map((claim) => {
    const refs = claim.evidenceRefs.map((ref) =>
      bounded(ref, 1024, "mote_episode_evidence_ref_invalid")
    );
    if (refs.length > 64 || new Set(refs).size !== refs.length) {
      throw new Error("mote_episode_evidence_refs_invalid");
    }
    return {
      text: bounded(claim.text, 2000, "mote_episode_claim_invalid"),
      evidenceRefs: refs,
    };
  });
  if (claims.length > 64) throw new Error("mote_episode_claims_invalid");

  let provenance: MoteEpisodeProvenance;
  switch (snapshot.provenance.kind) {
    case "owner_authored":
      provenance = { kind: "owner_authored" };
      break;
    case "imported":
      provenance = {
        kind: "imported",
        source: bounded(
          snapshot.provenance.source,
          256,
          "mote_episode_provenance_invalid",
        ),
      };
      break;
    case "model_projection":
      if (!SHA256.test(snapshot.provenance.promptSha256)) {
        throw new Error("mote_episode_prompt_hash_invalid");
      }
      provenance = {
        kind: "model_projection",
        modelIdentity: bounded(
          snapshot.provenance.modelIdentity,
          256,
          "mote_episode_model_invalid",
        ),
        promptSha256: snapshot.provenance.promptSha256,
      };
      break;
  }

  return {
    episodeId: expectedId,
    title: bounded(snapshot.title, 200, "mote_episode_title_invalid"),
    summary: bounded(snapshot.summary, 8000, "mote_episode_summary_invalid"),
    claims,
    startedAt,
    endedAt,
    scope: validateScope(snapshot.scope),
    source,
    provenance,
    revision: snapshot.revision,
  };
}

function episodeIdOf(event: MoteEpisodeEvent): string {
  return event.type === "episode_deactivated"
    ? event.episodeId
    : event.snapshot.episodeId;
}

export function foldMoteEpisodeEvents(
  events: readonly MoteEpisodeEventEnvelope[],
): readonly MoteEpisodeRecord[] {
  const records = new Map<string, MoteEpisodeRecord>();

  for (const raw of events) {
    if (raw.schemaVersion !== MOTE_EPISODE_SCHEMA_VERSION) {
      throw new Error("mote_episode_schema_invalid");
    }
    canonicalInstant(raw.occurredAt, "mote_episode_event_time_invalid");
    const episodeId = identifier(
      episodeIdOf(raw.event),
      "mote_episode_id_invalid",
    );
    const current = records.get(episodeId);

    switch (raw.event.type) {
      case "episode_created": {
        if (current !== undefined) throw new Error("mote_episode_duplicate");
        const snapshot = validateMoteEpisodeSnapshot(raw.event.snapshot);
        if (snapshot.revision !== 0) {
          throw new Error("mote_episode_initial_revision_invalid");
        }
        records.set(episodeId, {
          episodeId,
          snapshot,
          lifecycle: "active",
          authority:
            raw.actor.kind === "owner" ||
            snapshot.provenance.kind === "owner_authored"
              ? "owner"
              : "projection",
          history: [structuredClone(raw)],
        });
        break;
      }
      case "episode_revised":
      case "episode_owner_corrected": {
        if (current === undefined) throw new Error("mote_episode_missing");
        if (current.lifecycle !== "active") {
          throw new Error("mote_episode_inactive");
        }
        const snapshot = validateMoteEpisodeSnapshot(raw.event.snapshot);
        if (
          snapshot.episodeId !== current.episodeId ||
          snapshot.revision !== current.snapshot.revision + 1
        ) {
          throw new Error("mote_episode_revision_conflict");
        }
        if (
          raw.event.type === "episode_owner_corrected" &&
          raw.actor.kind !== "owner"
        ) {
          throw new Error("mote_episode_owner_authority_required");
        }
        if (
          current.authority === "owner" &&
          raw.event.type === "episode_revised" &&
          raw.actor.kind !== "owner"
        ) {
          throw new Error("mote_episode_owner_override_protected");
        }
        records.set(episodeId, {
          episodeId,
          snapshot,
          lifecycle: "active",
          authority:
            raw.event.type === "episode_owner_corrected" ||
            raw.actor.kind === "owner"
              ? "owner"
              : current.authority,
          history: [...current.history, structuredClone(raw)],
        });
        break;
      }
      case "episode_deactivated": {
        if (current === undefined) throw new Error("mote_episode_missing");
        if (current.lifecycle !== "active") {
          throw new Error("mote_episode_inactive");
        }
        if (raw.actor.kind !== "owner") {
          throw new Error("mote_episode_owner_authority_required");
        }
        records.set(episodeId, {
          ...current,
          lifecycle: "inactive",
          history: [...current.history, structuredClone(raw)],
        });
        break;
      }
    }
  }

  return [...records.values()]
    .map((record) => structuredClone(record))
    .sort(
      (left, right) =>
        right.snapshot.endedAt.localeCompare(left.snapshot.endedAt) ||
        left.episodeId.localeCompare(right.episodeId),
    );
}
