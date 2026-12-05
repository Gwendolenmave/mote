import { randomUUID } from "node:crypto";

import {
  deriveMoteEpisodeId,
  type MoteEpisodeClaim,
  type MoteEpisodeEventEnvelope,
  type MoteEpisodeRecord,
  type MoteEpisodeScope,
} from "../domain/episode.js";

export interface MoteEpisodeProjectionStore {
  readAll(): readonly MoteEpisodeRecord[];
  append(events: readonly MoteEpisodeEventEnvelope[]):
    | { readonly status: "appended" | "already_appended"; readonly events: number }
    | {
        readonly status: "rejected";
        readonly issues: readonly { readonly path: string; readonly message: string }[];
      };
}

export interface MoteEpisodeProjectionInput {
  readonly modelIdentity: string;
  readonly promptSha256: string;
  readonly occurredAt: string;
  readonly conversationId: string;
  readonly firstTurnId: string;
  readonly lastTurnId: string;
  readonly messageIds: readonly string[];
  readonly sourceHash: string;
  readonly title: string;
  readonly summary: string;
  readonly claims: readonly MoteEpisodeClaim[];
  readonly startedAt: string;
  readonly endedAt: string;
  readonly scope: MoteEpisodeScope;
  readonly sourceQualification?: MoteEpisodeSourceQualification;
  readonly sourceQualifier?: MoteEpisodeSourceQualifier;
}

export interface MoteEpisodeSourceSpanInput {
  readonly conversationId: string;
  readonly firstTurnId: string;
  readonly lastTurnId: string;
  readonly messageIds: readonly string[];
  readonly scope: MoteEpisodeScope;
}

export interface MoteEpisodeSourceQualification {
  readonly sourceHash: string;
  readonly sourceRevision: string;
  readonly qualificationDigest: string;
  readonly messageIds: readonly string[];
  readonly scope: MoteEpisodeScope;
}

export interface MoteEpisodeSourceQualifier {
  deriveConversationSpan?(input: MoteEpisodeSourceSpanInput): MoteEpisodeSourceQualification | null;
  qualify(input: MoteEpisodeSourceSpanInput & { readonly sourceHash: string }):
    | MoteEpisodeSourceQualification
    | null;
}

function validateSourceQualification(
  input: MoteEpisodeProjectionInput,
  qualification: MoteEpisodeSourceQualification,
): void {
  if (
    qualification.sourceHash !== input.sourceHash ||
    JSON.stringify(qualification.messageIds) !== JSON.stringify(input.messageIds) ||
    JSON.stringify(qualification.scope) !== JSON.stringify(input.scope)
  ) {
    throw new Error("mote_episode_source_qualification_mismatch");
  }
}

export interface MoteEpisodeProjectionResult {
  readonly episodeId: string;
  readonly status: "created" | "revised" | "already_recorded";
  readonly revision: number;
}

function canonical(value: string, code: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(code);
  const result = new Date(ms).toISOString();
  if (result !== value) throw new Error(code);
  return result;
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record).sort().map((key) => [key, stable(record[key])]),
    );
  }
  return value;
}

function sameProjection(
  record: MoteEpisodeRecord,
  candidate: Omit<MoteEpisodeRecord["snapshot"], "revision">,
): boolean {
  return JSON.stringify(stable({
    ...record.snapshot,
    revision: undefined,
  })) === JSON.stringify(stable({
    ...candidate,
    revision: undefined,
  }));
}

export function projectMoteEpisode(
  store: MoteEpisodeProjectionStore,
  input: MoteEpisodeProjectionInput,
): MoteEpisodeProjectionResult {
  if (input.sourceQualifier === undefined) {
    throw new Error("mote_episode_source_qualifier_required");
  }
  const initial = input.sourceQualification ?? input.sourceQualifier.qualify({
    conversationId: input.conversationId,
    firstTurnId: input.firstTurnId,
    lastTurnId: input.lastTurnId,
    messageIds: input.messageIds,
    sourceHash: input.sourceHash,
    scope: input.scope,
  });
  if (initial === null) throw new Error("mote_episode_source_unqualified");
  validateSourceQualification(input, initial);
  const current = input.sourceQualifier.qualify({
    conversationId: input.conversationId,
    firstTurnId: input.firstTurnId,
    lastTurnId: input.lastTurnId,
    messageIds: input.messageIds,
    sourceHash: input.sourceHash,
    scope: input.scope,
  });
  if (current === null || current.qualificationDigest !== initial.qualificationDigest) {
    throw new Error("mote_episode_source_stale");
  }
  canonical(input.occurredAt, "mote_episode_projection_time_invalid");
  canonical(input.startedAt, "mote_episode_projection_started_at_invalid");
  canonical(input.endedAt, "mote_episode_projection_ended_at_invalid");

  const messageIds = input.messageIds.map((id) => id.trim());
  if (
    messageIds.length === 0 ||
    messageIds.length > 512 ||
    messageIds.some((id) => id.length === 0) ||
    new Set(messageIds).size !== messageIds.length
  ) {
    throw new Error("mote_episode_projection_messages_invalid");
  }
  const evidence = new Set(messageIds);
  for (const claim of input.claims) {
    if (
      claim.evidenceRefs.length === 0 ||
      claim.evidenceRefs.some((ref) => !evidence.has(ref))
    ) {
      throw new Error("mote_episode_projection_evidence_invalid");
    }
  }

  const source = {
    kind: "conversation_span" as const,
    conversationId: input.conversationId,
    firstTurnId: input.firstTurnId,
    lastTurnId: input.lastTurnId,
    messageIds,
    sourceHash: input.sourceHash,
  };
  const episodeId = deriveMoteEpisodeId(source);
  const prior = store.readAll().find(
    (record) => record.episodeId === episodeId,
  );
  if (prior?.lifecycle === "inactive") {
    throw new Error("mote_episode_projection_inactive");
  }
  if (prior?.authority === "owner") {
    throw new Error("mote_episode_owner_override_protected");
  }

  const base = {
    episodeId,
    title: input.title,
    summary: input.summary,
    claims: input.claims.map((claim) => ({
      text: claim.text,
      evidenceRefs: [...claim.evidenceRefs],
    })),
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    scope: structuredClone(input.scope),
    source,
    provenance: {
      kind: "model_projection" as const,
      modelIdentity: input.modelIdentity,
      promptSha256: input.promptSha256,
    },
  };

  if (prior !== undefined && sameProjection(prior, base)) {
    return {
      episodeId,
      status: "already_recorded",
      revision: prior.snapshot.revision,
    };
  }

  const revision = prior === undefined ? 0 : prior.snapshot.revision + 1;
  const event: MoteEpisodeEventEnvelope = {
    schemaVersion: 1,
    eventId: "event-" + randomUUID(),
    occurredAt: input.occurredAt,
    actor: { kind: "agent", id: input.modelIdentity },
    event: prior === undefined
      ? {
          type: "episode_created",
          snapshot: { ...base, revision },
        }
      : {
          type: "episode_revised",
          snapshot: { ...base, revision },
          reason:
            prior.snapshot.source.sourceHash === source.sourceHash
              ? "model_upgrade"
              : "source_changed",
        },
  };

  const outcome = store.append([event]);
  if (outcome.status === "rejected") {
    throw new Error(
      outcome.issues.map((issue) => issue.message).join("; "),
    );
  }
  return {
    episodeId,
    status: prior === undefined ? "created" : "revised",
    revision,
  };
}
