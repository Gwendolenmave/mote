export const MOTE_MEMORY_SCHEMA_VERSION = 1 as const;

export type MoteMemoryScope =
  | { readonly kind: "global" }
  | { readonly kind: "project"; readonly id?: string }
  | { readonly kind: "session"; readonly id?: string }
  | { readonly kind: "domain"; readonly id: string };

export type MoteMemoryActiveScope =
  | { readonly kind: "project"; readonly id: string }
  | { readonly kind: "domain"; readonly id: string };

export type MoteMemoryVisibility =
  | { readonly kind: "shared" }
  | { readonly kind: "agent_private"; readonly agentId: string };

export type MoteMemorySourceRef =
  | {
      readonly kind: "conversation_message";
      readonly conversationId: string;
      readonly messageId: string;
      readonly role: "owner" | "agent";
      readonly agentId?: string;
    }
  | { readonly kind: "manual_entry"; readonly entryId: string }
  | {
      readonly kind: "imported_record";
      readonly source: string;
      readonly recordId: string;
      readonly author: "owner" | "agent" | "unknown";
      readonly agentId?: string;
    };

export type MoteMemoryEvidence =
  | { readonly kind: "owner_statement"; readonly source: MoteMemorySourceRef }
  | { readonly kind: "owner_confirmation"; readonly source: MoteMemorySourceRef }
  | {
      readonly kind: "agent_inference";
      readonly agentId: string;
      readonly confidence?: number;
      readonly derivedFrom?: readonly MoteMemorySourceRef[];
    }
  | {
      readonly kind: "agent_dialogue";
      readonly agentId: string;
      readonly source: MoteMemorySourceRef;
    }
  | {
      readonly kind: "imported";
      readonly source: MoteMemorySourceRef;
      readonly confidence?: number;
    };

export type MoteMemoryRevisionKind = "amendment" | "correction";

export interface MoteMemoryCreatedEvent {
  readonly type: "memory_created";
  readonly memoryId: string;
  readonly content: string;
  readonly evidence: Exclude<MoteMemoryEvidence, { readonly kind: "owner_confirmation" }>;
  readonly scope: MoteMemoryScope;
  readonly visibility: MoteMemoryVisibility;
}

export interface MoteMemoryRevisedEvent {
  readonly type: "memory_revised";
  readonly memoryId: string;
  readonly revisionId: string;
  readonly revisionKind: MoteMemoryRevisionKind;
  readonly content: string;
  readonly evidence: MoteMemoryEvidence;
  readonly scope: MoteMemoryScope;
  readonly visibility: MoteMemoryVisibility;
}

export interface MoteMemorySupersededEvent {
  readonly type: "memory_superseded";
  readonly memoryId: string;
  readonly supersededByMemoryId: string;
  readonly reason?: string;
}

export interface MoteMemoryDeactivatedEvent {
  readonly type: "memory_deactivated";
  readonly memoryId: string;
  readonly reason?: string;
}

export type MoteMemoryEvent =
  | MoteMemoryCreatedEvent
  | MoteMemoryRevisedEvent
  | MoteMemorySupersededEvent
  | MoteMemoryDeactivatedEvent;

export interface MoteMemoryEventEnvelope {
  readonly schemaVersion: typeof MOTE_MEMORY_SCHEMA_VERSION;
  readonly eventId: string;
  readonly occurredAt: string;
  readonly event: MoteMemoryEvent;
}

export type MoteMemoryLifecycle = "active" | "superseded" | "inactive";

export interface MoteMemoryRecordState {
  readonly memoryId: string;
  readonly lifecycle: MoteMemoryLifecycle;
  readonly content: string;
  readonly evidence: MoteMemoryEvidence;
  readonly scope: MoteMemoryScope;
  readonly visibility: MoteMemoryVisibility;
  readonly supersededByMemoryId?: string;
  readonly history: readonly MoteMemoryEventEnvelope[];
}

export interface FoldedMoteMemoryState {
  readonly records: readonly MoteMemoryRecordState[];
  readonly current: readonly MoteMemoryRecordState[];
}

export interface MoteMemoryValidationIssue {
  readonly path: string;
  readonly message: string;
}

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u;

function validId(value: unknown): value is string {
  return typeof value === "string" && IDENTIFIER.test(value);
}

function validInstant(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function validContent(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validBoundedText(value: unknown, max = 2048): value is string {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    Array.from(value).length <= max;
}

function validScope(value: unknown): value is MoteMemoryScope {
  if (!isPlainObject(value) || typeof value["kind"] !== "string") return false;
  switch (value["kind"]) {
    case "global":
      return true;
    case "project":
    case "session":
      return value["id"] === undefined || validId(value["id"]);
    case "domain":
      return validId(value["id"]);
    default:
      return false;
  }
}

function validVisibility(value: unknown): value is MoteMemoryVisibility {
  if (!isPlainObject(value) || typeof value["kind"] !== "string") return false;
  return value["kind"] === "shared" ||
    (value["kind"] === "agent_private" && validId(value["agentId"]));
}

function validSourceRef(value: unknown): value is MoteMemorySourceRef {
  if (!isPlainObject(value) || typeof value["kind"] !== "string") return false;
  switch (value["kind"]) {
    case "conversation_message": {
      if (
        !validId(value["conversationId"]) ||
        !validId(value["messageId"]) ||
        (value["role"] !== "owner" && value["role"] !== "agent")
      ) {
        return false;
      }
      return value["role"] === "agent"
        ? validId(value["agentId"])
        : value["agentId"] === undefined;
    }
    case "manual_entry":
      return validId(value["entryId"]);
    case "imported_record": {
      if (
        !validBoundedText(value["source"], 512) ||
        !validBoundedText(value["recordId"], 2048) ||
        !["owner", "agent", "unknown"].includes(String(value["author"]))
      ) {
        return false;
      }
      return value["author"] === "agent"
        ? validId(value["agentId"])
        : value["agentId"] === undefined;
    }
    default:
      return false;
  }
}

function ownerGroundedSource(value: MoteMemorySourceRef): boolean {
  return value.kind === "manual_entry" ||
    (value.kind === "conversation_message" && value.role === "owner") ||
    (value.kind === "imported_record" && value.author === "owner");
}

function validConfidence(value: unknown): boolean {
  return value === undefined ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 1);
}

function validEvidence(value: unknown): value is MoteMemoryEvidence {
  if (!isPlainObject(value) || typeof value["kind"] !== "string") return false;
  switch (value["kind"]) {
    case "owner_statement":
    case "owner_confirmation":
      return validSourceRef(value["source"]) &&
        ownerGroundedSource(value["source"]);

    case "agent_inference":
      return validId(value["agentId"]) &&
        validConfidence(value["confidence"]) &&
        (value["derivedFrom"] === undefined ||
          (Array.isArray(value["derivedFrom"]) &&
            value["derivedFrom"].every(validSourceRef)));

    case "agent_dialogue": {
      if (!validId(value["agentId"]) || !validSourceRef(value["source"])) {
        return false;
      }
      const source = value["source"];
      return source.kind === "conversation_message" &&
        source.role === "agent" &&
        source.agentId === value["agentId"];
    }

    case "imported":
      return validSourceRef(value["source"]) &&
        value["source"].kind === "imported_record" &&
        validConfidence(value["confidence"]);

    default:
      return false;
  }
}

export function isOwnerGroundedMemoryEvidence(
  evidence: MoteMemoryEvidence,
): boolean {
  if (evidence.kind === "owner_statement" || evidence.kind === "owner_confirmation") {
    return evidence.source.kind === "manual_entry" ||
      (evidence.source.kind === "conversation_message" &&
        evidence.source.role === "owner");
  }
  if (evidence.kind === "imported") {
    return evidence.source.kind === "imported_record" &&
      evidence.source.author === "owner";
  }
  return false;
}

export function isMoteMemoryVisibleToAgent(
  visibility: MoteMemoryVisibility,
  agentId: string,
): boolean {
  return visibility.kind === "shared" || visibility.agentId === agentId;
}

export function validateMoteMemoryStream(
  stream: readonly MoteMemoryEventEnvelope[],
): { readonly ok: true } | {
  readonly ok: false;
  readonly issues: readonly MoteMemoryValidationIssue[];
} {
  const issues: MoteMemoryValidationIssue[] = [];
  const seenEventIds = new Set<string>();
  const seenRevisionIds = new Set<string>();
  const lifecycle = new Map<string, MoteMemoryLifecycle>();

  stream.forEach((envelope, index) => {
    const path = `$[${index}]`;
    // Persisted JSON is hostile input even though callers expose a typed API.
    // Break the compile-time union before structural validation so validation
    // itself, not TypeScript narrowing, is the authority.
    const rawEnvelope: unknown = envelope;
    if (!isPlainObject(rawEnvelope)) {
      issues.push({ path, message: "event envelope must be a plain object" });
      return;
    }

    if (rawEnvelope["schemaVersion"] !== MOTE_MEMORY_SCHEMA_VERSION) {
      issues.push({ path: `${path}.schemaVersion`, message: "unsupported schema version" });
    }
    const eventId = rawEnvelope["eventId"];
    if (!validId(eventId)) {
      issues.push({ path: `${path}.eventId`, message: "invalid event id" });
    } else if (seenEventIds.has(eventId)) {
      issues.push({ path: `${path}.eventId`, message: "duplicate event id" });
    } else {
      seenEventIds.add(eventId);
    }
    if (!validInstant(rawEnvelope["occurredAt"])) {
      issues.push({ path: `${path}.occurredAt`, message: "invalid UTC timestamp" });
    }

    const rawEvent = rawEnvelope["event"];
    if (!isPlainObject(rawEvent) || typeof rawEvent["type"] !== "string") {
      issues.push({ path: `${path}.event`, message: "invalid memory event" });
      return;
    }
    if (
      ![
        "memory_created",
        "memory_revised",
        "memory_superseded",
        "memory_deactivated",
      ].includes(rawEvent["type"])
    ) {
      issues.push({ path: `${path}.event.type`, message: "unknown memory event type" });
      return;
    }

    const memoryId = rawEvent["memoryId"];
    if (!validId(memoryId)) {
      issues.push({ path: `${path}.event.memoryId`, message: "invalid memory id" });
      return;
    }

    switch (rawEvent["type"]) {
      case "memory_created": {
        if (!validContent(rawEvent["content"])) {
          issues.push({ path: `${path}.event.content`, message: "content is required" });
        }
        const rawEvidence = rawEvent["evidence"];
        if (
          isPlainObject(rawEvidence) &&
          rawEvidence["kind"] === "owner_confirmation"
        ) {
          issues.push({
            path: `${path}.event.evidence`,
            message: "memory creation cannot use owner confirmation evidence",
          });
        } else if (!validEvidence(rawEvidence)) {
          issues.push({ path: `${path}.event.evidence`, message: "invalid evidence" });
        }
        if (!validScope(rawEvent["scope"])) {
          issues.push({ path: `${path}.event.scope`, message: "invalid scope" });
        }
        if (!validVisibility(rawEvent["visibility"])) {
          issues.push({ path: `${path}.event.visibility`, message: "invalid visibility" });
        }
        if (lifecycle.has(memoryId)) {
          issues.push({
            path: `${path}.event.memoryId`,
            message: "memory was already created earlier in the stream",
          });
        } else {
          lifecycle.set(memoryId, "active");
        }
        break;
      }

      case "memory_revised": {
        const revisionId = rawEvent["revisionId"];
        if (!validId(revisionId)) {
          issues.push({ path: `${path}.event.revisionId`, message: "invalid revision id" });
        } else if (seenRevisionIds.has(revisionId)) {
          issues.push({ path: `${path}.event.revisionId`, message: "duplicate revision id" });
        } else {
          seenRevisionIds.add(revisionId);
        }
        if (
          rawEvent["revisionKind"] !== "amendment" &&
          rawEvent["revisionKind"] !== "correction"
        ) {
          issues.push({ path: `${path}.event.revisionKind`, message: "invalid revision kind" });
        }
        if (!validContent(rawEvent["content"])) {
          issues.push({ path: `${path}.event.content`, message: "content is required" });
        }
        if (!validEvidence(rawEvent["evidence"])) {
          issues.push({ path: `${path}.event.evidence`, message: "invalid evidence" });
        }
        if (!validScope(rawEvent["scope"])) {
          issues.push({ path: `${path}.event.scope`, message: "invalid scope" });
        }
        if (!validVisibility(rawEvent["visibility"])) {
          issues.push({ path: `${path}.event.visibility`, message: "invalid visibility" });
        }
        const state = lifecycle.get(memoryId);
        if (state === undefined) {
          issues.push({
            path: `${path}.event.memoryId`,
            message: "revision targets a memory not created earlier in the stream",
          });
        } else if (state !== "active") {
          issues.push({
            path: `${path}.event.memoryId`,
            message: `revision targets a ${state} memory`,
          });
        }
        break;
      }

      case "memory_superseded": {
        const state = lifecycle.get(memoryId);
        if (state === undefined) {
          issues.push({
            path: `${path}.event.memoryId`,
            message: "supersede targets a memory not created earlier in the stream",
          });
        } else if (state !== "active") {
          issues.push({
            path: `${path}.event.memoryId`,
            message: `supersede targets a ${state} memory`,
          });
        }

        const replacement = rawEvent["supersededByMemoryId"];
        if (!validId(replacement)) {
          issues.push({
            path: `${path}.event.supersededByMemoryId`,
            message: "invalid replacement memory id",
          });
        } else if (replacement === memoryId) {
          issues.push({
            path: `${path}.event.supersededByMemoryId`,
            message: "a memory cannot supersede itself",
          });
        } else {
          const target = lifecycle.get(replacement);
          if (target === undefined) {
            issues.push({
              path: `${path}.event.supersededByMemoryId`,
              message: "replacement memory must already exist",
            });
          } else if (target !== "active") {
            issues.push({
              path: `${path}.event.supersededByMemoryId`,
              message: "replacement memory must be active",
            });
          }
        }
        if (
          rawEvent["reason"] !== undefined &&
          typeof rawEvent["reason"] !== "string"
        ) {
          issues.push({ path: `${path}.event.reason`, message: "reason must be text" });
        }
        if (state === "active") lifecycle.set(memoryId, "superseded");
        break;
      }

      case "memory_deactivated": {
        const state = lifecycle.get(memoryId);
        if (state === undefined) {
          issues.push({
            path: `${path}.event.memoryId`,
            message: "deactivate targets a memory not created earlier in the stream",
          });
        } else if (state !== "active") {
          issues.push({
            path: `${path}.event.memoryId`,
            message: `deactivate targets a ${state} memory`,
          });
        } else {
          lifecycle.set(memoryId, "inactive");
        }
        if (
          rawEvent["reason"] !== undefined &&
          typeof rawEvent["reason"] !== "string"
        ) {
          issues.push({ path: `${path}.event.reason`, message: "reason must be text" });
        }
        break;
      }
    }
  });

  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

interface MutableMoteMemoryRecordState {
  memoryId: string;
  lifecycle: MoteMemoryLifecycle;
  content: string;
  evidence: MoteMemoryEvidence;
  scope: MoteMemoryScope;
  visibility: MoteMemoryVisibility;
  supersededByMemoryId?: string;
  history: MoteMemoryEventEnvelope[];
}

function readonlyRecord(
  record: MutableMoteMemoryRecordState,
): MoteMemoryRecordState {
  return {
    memoryId: record.memoryId,
    lifecycle: record.lifecycle,
    content: record.content,
    evidence: clone(record.evidence),
    scope: clone(record.scope),
    visibility: clone(record.visibility),
    ...(record.supersededByMemoryId === undefined
      ? {}
      : { supersededByMemoryId: record.supersededByMemoryId }),
    history: record.history.map(clone),
  };
}

export function foldMoteMemoryEvents(
  stream: readonly MoteMemoryEventEnvelope[],
): FoldedMoteMemoryState {
  const validation = validateMoteMemoryStream(stream);
  if (!validation.ok) {
    const first = validation.issues[0];
    throw new Error(
      `mote_memory_stream_invalid:${first?.path ?? "$"}:${first?.message ?? "unknown"}`,
    );
  }

  const records: MutableMoteMemoryRecordState[] = [];
  const byId = new Map<string, MutableMoteMemoryRecordState>();

  for (const envelope of clone(stream)) {
    const event = envelope.event;
    switch (event.type) {
      case "memory_created": {
        const record: MutableMoteMemoryRecordState = {
          memoryId: event.memoryId,
          lifecycle: "active",
          content: event.content,
          evidence: clone(event.evidence),
          scope: clone(event.scope),
          visibility: clone(event.visibility),
          history: [envelope],
        };
        records.push(record);
        byId.set(event.memoryId, record);
        break;
      }
      case "memory_revised": {
        const record = byId.get(event.memoryId)!;
        record.content = event.content;
        record.evidence = clone(event.evidence);
        record.scope = clone(event.scope);
        record.visibility = clone(event.visibility);
        record.history = [...record.history, envelope];
        break;
      }
      case "memory_superseded": {
        const record = byId.get(event.memoryId)!;
        record.lifecycle = "superseded";
        record.supersededByMemoryId = event.supersededByMemoryId;
        record.history = [...record.history, envelope];
        break;
      }
      case "memory_deactivated": {
        const record = byId.get(event.memoryId)!;
        record.lifecycle = "inactive";
        record.history = [...record.history, envelope];
        break;
      }
    }
  }

  return {
    records: records.map(readonlyRecord),
    current: records
      .filter((record) => record.lifecycle === "active")
      .map(readonlyRecord),
  };
}
