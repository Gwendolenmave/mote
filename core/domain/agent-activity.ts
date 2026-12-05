import { createHash } from "node:crypto";

export const AGENT_ACTIVITY_SCHEMA_VERSION = 1 as const;
export const AGENT_ACTIVITY_ID_PREFIX = "act-" as const;
export const AGENT_ACTIVITY_ID_DOMAIN = "mote-agent-activity/v1" as const;

export type AgentActivityScope =
  | { readonly kind: "global" }
  | { readonly kind: "project"; readonly id: string }
  | { readonly kind: "domain"; readonly id: string };

export type AgentActivityKind =
  | "no_change"
  | "recall"
  | "read"
  | "write"
  | "reflect";

export type AgentActivityContinuationState = "continue" | "pause" | "close";

export interface AgentActivityContinuation {
  readonly state: AgentActivityContinuationState;
  readonly text: string;
  readonly from: string | null;
}

export type AgentActivityDelivery =
  | { readonly kind: "no_send"; readonly reason: string; readonly text: null }
  | { readonly kind: "send"; readonly reason: null; readonly text: string };

export interface AgentActivityIdentity {
  readonly activityId: string;
  readonly agentId: string;
  readonly source: string;
  readonly conversationId: string;
  readonly externalTurnKey: string;
  readonly jobId: string;
}

export type AgentActivityContextRef =
  | { readonly kind: "memory"; readonly id: string; readonly versionHash?: string }
  | { readonly kind: "episode"; readonly id: string; readonly versionHash?: string }
  | { readonly kind: "transcript"; readonly conversationId: string; readonly turnId: string }
  | {
      readonly kind: "interest-reading";
      readonly interestId: string;
      readonly noteId: string;
      readonly sourceId: string;
      readonly sourceVersionId: string;
    }
  | { readonly kind: "activity"; readonly id: string }
  | { readonly kind: "other"; readonly namespace: string; readonly id: string };

export interface AgentActivityOperationReceipt {
  readonly operationId: string;
  readonly status: string;
  readonly noteId: string | null;
  readonly interestId: string | null;
  readonly sourceId: string | null;
  readonly sourceVersionId: string | null;
  readonly committedAt: string | null;
}

export interface AgentActivityRecord {
  readonly schemaVersion: typeof AGENT_ACTIVITY_SCHEMA_VERSION;
  /**
   * Optional immutable source-system record id when this activity was imported.
   * It preserves provenance without forcing Mote to reuse another system's
   * identity/hash domain.
   */
  readonly sourceRecordId?: string;
  readonly identity: AgentActivityIdentity;
  readonly occurredAt: string;
  readonly kind: AgentActivityKind;
  readonly scope?: AgentActivityScope;
  readonly note: string | null;
  readonly continuation: AgentActivityContinuation | null;
  readonly delivery: AgentActivityDelivery;
  readonly contextRefs: readonly AgentActivityContextRef[];
  readonly operationRefs: readonly string[];
  readonly operationReceipts?: readonly AgentActivityOperationReceipt[];
}

const IDENTIFIER = /^[a-z0-9][a-z0-9._:@/-]{0,511}$/iu;

function canonicalInstant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_activity_time_invalid");
  return new Date(ms).toISOString();
}

function requiredIdentifier(value: string, code: string): string {
  const trimmed = value.trim();
  if (!IDENTIFIER.test(trimmed)) throw new Error(code);
  return trimmed;
}

export function deriveAgentActivityId(input: {
  readonly agentId: string;
  readonly source: string;
  readonly externalTurnKey: string;
}): string {
  const agentId = requiredIdentifier(input.agentId, "mote_activity_agent_invalid");
  const source = requiredIdentifier(input.source, "mote_activity_source_invalid");
  const turnKey = input.externalTurnKey.trim();
  if (turnKey.length === 0 || Array.from(turnKey).length > 2048) {
    throw new Error("mote_activity_turn_key_invalid");
  }
  const digest = createHash("sha256")
    .update(
      [
        AGENT_ACTIVITY_ID_DOMAIN,
        agentId,
        source,
        turnKey,
      ].join("\u0000"),
      "utf8",
    )
    .digest("hex");
  return `${AGENT_ACTIVITY_ID_PREFIX}${digest}`;
}

export function buildAgentActivityIdentity(input: {
  readonly agentId: string;
  readonly source: string;
  readonly conversationId: string;
  readonly externalTurnKey: string;
  readonly jobId: string;
}): AgentActivityIdentity {
  const agentId = requiredIdentifier(input.agentId, "mote_activity_agent_invalid");
  const source = requiredIdentifier(input.source, "mote_activity_source_invalid");
  const conversationId = requiredIdentifier(
    input.conversationId,
    "mote_activity_conversation_invalid",
  );
  const jobId = requiredIdentifier(input.jobId, "mote_activity_job_invalid");
  return {
    activityId: deriveAgentActivityId({
      agentId,
      source,
      externalTurnKey: input.externalTurnKey,
    }),
    agentId,
    source,
    conversationId,
    externalTurnKey: input.externalTurnKey,
    jobId,
  };
}

function normalizeScope(
  scope: AgentActivityScope | undefined,
): AgentActivityScope | undefined {
  if (scope === undefined) return undefined;
  if (scope.kind === "global") return { kind: "global" };
  return {
    kind: scope.kind,
    id: requiredIdentifier(scope.id, "mote_activity_scope_invalid"),
  };
}

function normalizeOperationReceipt(
  receipt: AgentActivityOperationReceipt,
): AgentActivityOperationReceipt {
  const operationId = requiredIdentifier(
    receipt.operationId,
    "mote_activity_operation_receipt_id_invalid",
  );
  const status = requiredIdentifier(
    receipt.status,
    "mote_activity_operation_receipt_status_invalid",
  );
  const optionalId = (
    value: string | null,
    code: string,
  ): string | null =>
    value === null ? null : requiredIdentifier(value, code);
  const committedAt =
    receipt.committedAt === null
      ? null
      : canonicalInstant(receipt.committedAt);
  const normalized = {
    operationId,
    status,
    noteId: optionalId(
      receipt.noteId,
      "mote_activity_operation_receipt_note_invalid",
    ),
    interestId: optionalId(
      receipt.interestId,
      "mote_activity_operation_receipt_interest_invalid",
    ),
    sourceId: optionalId(
      receipt.sourceId,
      "mote_activity_operation_receipt_source_invalid",
    ),
    sourceVersionId: optionalId(
      receipt.sourceVersionId,
      "mote_activity_operation_receipt_source_version_invalid",
    ),
    committedAt,
  };
  if (
    status === "read_saved" &&
    (
      normalized.noteId === null ||
      normalized.interestId === null ||
      normalized.sourceId === null ||
      normalized.sourceVersionId === null ||
      normalized.committedAt === null
    )
  ) {
    throw new Error(
      "mote_activity_operation_receipt_read_saved_incomplete",
    );
  }
  return normalized;
}

export function normalizeAgentActivityRecord(
  record: AgentActivityRecord,
): AgentActivityRecord {
  const occurredAt = canonicalInstant(record.occurredAt);
  const expectedId = deriveAgentActivityId({
    agentId: record.identity.agentId,
    source: record.identity.source,
    externalTurnKey: record.identity.externalTurnKey,
  });
  if (record.identity.activityId !== expectedId) {
    throw new Error("mote_activity_identity_mismatch");
  }
  const operationRefs = record.operationRefs.map((operationId) =>
    requiredIdentifier(
      operationId,
      "mote_activity_operation_ref_invalid",
    )
  );
  if (new Set(operationRefs).size !== operationRefs.length) {
    throw new Error("mote_activity_operation_ref_duplicate");
  }

  let operationReceipts:
    readonly AgentActivityOperationReceipt[] | undefined;
  if (record.operationReceipts !== undefined) {
    operationReceipts = record.operationReceipts.map(
      normalizeOperationReceipt,
    );
    const receiptIds = operationReceipts.map(
      (receipt) => receipt.operationId,
    );
    if (
      new Set(receiptIds).size !== receiptIds.length ||
      receiptIds.length !== operationRefs.length ||
      receiptIds.some((id) => !operationRefs.includes(id)) ||
      operationRefs.some((id) => !receiptIds.includes(id))
    ) {
      throw new Error(
        "mote_activity_operation_receipt_ref_mismatch",
      );
    }
  }

  return {
    ...record,
    occurredAt,
    identity: { ...record.identity },
    ...(record.scope === undefined
      ? {}
      : { scope: normalizeScope(record.scope) }),
    continuation:
      record.continuation === null ? null : { ...record.continuation },
    delivery: { ...record.delivery },
    contextRefs: record.contextRefs.map((entry) => ({ ...entry })),
    operationRefs,
    ...(operationReceipts === undefined
      ? {}
      : { operationReceipts }),
  };
}


export type AgentActivityTerminalStatus =
  | "completed"
  | "no_action"
  | "interrupted"
  | "failed";

export interface AgentActivityTerminalLifecycleEvent {
  readonly type: "activity_terminal_recorded";
  readonly activityId: string;
  readonly status: AgentActivityTerminalStatus;
  readonly reason: string;
  readonly sourcePayloadHash?: string | null;
}

export interface AgentActivityVisibilityLifecycleEvent {
  readonly type: "activity_visibility_changed";
  readonly activityId: string;
  readonly hidden: boolean;
  readonly operationId: string;
}

export type AgentActivityLifecycleEvent =
  | AgentActivityTerminalLifecycleEvent
  | AgentActivityVisibilityLifecycleEvent;

export interface AgentActivityLifecycleEnvelope {
  readonly schemaVersion: 1;
  readonly eventId: string;
  readonly occurredAt: string;
  readonly actor: { readonly kind: "owner" | "system" };
  readonly event: AgentActivityLifecycleEvent;
}

export interface AgentActivityLifecycleState {
  readonly activityId: string;
  readonly terminal:
    | {
        readonly status: AgentActivityTerminalStatus;
        readonly reason: string;
        readonly sourcePayloadHash: string | null;
        readonly occurredAt: string;
      }
    | null;
  readonly hidden: boolean;
  readonly history: readonly AgentActivityLifecycleEnvelope[];
}

function lifecycleIdentifier(value: string, code: string): string {
  const normalized = value.trim();
  if (
    normalized.length === 0 ||
    Array.from(normalized).length > 512 ||
    /[\u0000-\u001F\u007F]/u.test(normalized)
  ) {
    throw new Error(code);
  }
  return normalized;
}

function lifecycleHash(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  if (!/^[a-f0-9]{64}$/u.test(value)) {
    throw new Error("mote_activity_terminal_hash_invalid");
  }
  return value;
}

export function foldAgentActivityLifecycle(
  activityIds: ReadonlySet<string>,
  events: readonly AgentActivityLifecycleEnvelope[],
): ReadonlyMap<string, AgentActivityLifecycleState> {
  const states = new Map<string, AgentActivityLifecycleState>();
  const eventIds = new Set<string>();

  for (const raw of events) {
    if (raw.schemaVersion !== 1) {
      throw new Error("mote_activity_lifecycle_schema_invalid");
    }
    const eventId = lifecycleIdentifier(
      raw.eventId,
      "mote_activity_lifecycle_event_id_invalid",
    );
    if (eventIds.has(eventId)) {
      throw new Error("mote_activity_lifecycle_event_id_duplicate");
    }
    eventIds.add(eventId);
    const occurredAt = canonicalInstant(raw.occurredAt);
    const activityId = lifecycleIdentifier(
      raw.event.activityId,
      "mote_activity_lifecycle_activity_invalid",
    );
    if (!activityIds.has(activityId)) {
      throw new Error("mote_activity_lifecycle_activity_missing");
    }
    const prior = states.get(activityId) ?? {
      activityId,
      terminal: null,
      hidden: false,
      history: [],
    };

    if (raw.event.type === "activity_terminal_recorded") {
      if (raw.actor.kind !== "system") {
        throw new Error("mote_activity_terminal_actor_invalid");
      }
      if (
        raw.event.status !== "completed" &&
        raw.event.status !== "no_action" &&
        raw.event.status !== "interrupted" &&
        raw.event.status !== "failed"
      ) {
        throw new Error("mote_activity_terminal_status_invalid");
      }
      const reason = raw.event.reason.trim();
      if (
        reason.length === 0 ||
        Array.from(reason).length > 512
      ) {
        throw new Error("mote_activity_terminal_reason_invalid");
      }
      const nextTerminal = {
        status: raw.event.status,
        reason,
        sourcePayloadHash: lifecycleHash(
          raw.event.sourcePayloadHash,
        ),
        occurredAt,
      };
      if (prior.terminal !== null) {
        if (
          prior.terminal.status !== nextTerminal.status ||
          prior.terminal.reason !== nextTerminal.reason ||
          prior.terminal.sourcePayloadHash !==
            nextTerminal.sourcePayloadHash
        ) {
          throw new Error("mote_activity_terminal_conflict");
        }
      }
      states.set(activityId, {
        ...prior,
        terminal: prior.terminal ?? nextTerminal,
        history: [...prior.history, structuredClone(raw)],
      });
      continue;
    }

    if (raw.actor.kind !== "owner") {
      throw new Error("mote_activity_visibility_actor_invalid");
    }
    const operationId = lifecycleIdentifier(
      raw.event.operationId,
      "mote_activity_visibility_operation_invalid",
    );
    void operationId;
    states.set(activityId, {
      ...prior,
      hidden: raw.event.hidden,
      history: [...prior.history, structuredClone(raw)],
    });
  }

  return states;
}
