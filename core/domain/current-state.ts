export const MOTE_CURRENT_STATE_SCHEMA_VERSION = 1 as const;

export type MoteCurrentBoundary =
  | { readonly basis: "legacy_unspecified" }
  | { readonly basis: "instant" | "observed_as_of" }
  | {
      readonly basis: "calendar_day_boundary";
      readonly date: string;
      readonly timezone: string;
      readonly throughDate?: string;
    };

export interface MoteCurrentTemporalMetadata {
  readonly version: 1;
  readonly from: MoteCurrentBoundary;
  readonly until: MoteCurrentBoundary | null;
  readonly event?: {
    readonly date: string;
    readonly timezone: string;
  };
}


export type MoteCurrentStateSource =
  | {
      readonly kind: "conversation_message";
      readonly conversationId: string;
      readonly messageId: string;
      readonly turnId?: string;
    }
  | { readonly kind: "manual_entry"; readonly entryId: string }
  | {
      readonly kind: "imported_record";
      readonly source: string;
      readonly recordId: string;
      readonly sourceMessageId?: string;
      readonly sourceTurnId?: string;
    };

export interface MoteCurrentStateCreatedEvent {
  readonly type: "current_state_created";
  readonly currentId: string;
  readonly value: string;
  readonly validFrom: string;
  readonly validUntil: string | null;
  readonly source: MoteCurrentStateSource;
  readonly supersedes?: string;
  readonly temporalMetadata?: MoteCurrentTemporalMetadata | null;
  readonly revision?: number;
}

export interface MoteCurrentStateRevisedEvent {
  readonly type: "current_state_revised";
  readonly currentId: string;
  readonly revisionId: string;
  readonly value: string;
  readonly validFrom: string;
  readonly validUntil: string | null;
  readonly source: MoteCurrentStateSource;
  readonly temporalMetadata?: MoteCurrentTemporalMetadata | null;
  readonly revision?: number;
  readonly reason?: string;
}

export interface MoteCurrentStateDeactivatedEvent {
  readonly type: "current_state_deactivated";
  readonly currentId: string;
  readonly reason?: string;
}

export interface MoteCurrentStateSupersededEvent {
  readonly type: "current_state_superseded";
  readonly currentId: string;
  readonly reason?: string;
}

export interface MoteCurrentStateReactivatedEvent {
  readonly type: "current_state_reactivated";
  readonly currentId: string;
  readonly reason?: string;
}

export type MoteCurrentStateEvent =
  | MoteCurrentStateCreatedEvent
  | MoteCurrentStateRevisedEvent
  | MoteCurrentStateDeactivatedEvent
  | MoteCurrentStateSupersededEvent
  | MoteCurrentStateReactivatedEvent;

export interface MoteCurrentStateEventEnvelope {
  readonly schemaVersion: typeof MOTE_CURRENT_STATE_SCHEMA_VERSION;
  readonly eventId: string;
  readonly occurredAt: string;
  readonly event: MoteCurrentStateEvent;
}

export type MoteCurrentStateLifecycle =
  | "active"
  | "superseded"
  | "inactive";

export interface MoteCurrentStateRecord {
  readonly currentId: string;
  readonly value: string;
  readonly validFrom: string;
  readonly validUntil: string | null;
  readonly source: MoteCurrentStateSource;
  readonly supersedes: string | null;
  readonly temporalMetadata: MoteCurrentTemporalMetadata | null;
  readonly revision: number;
  readonly lifecycle: MoteCurrentStateLifecycle;
  readonly history: readonly MoteCurrentStateEventEnvelope[];
}

export interface FoldedMoteCurrentState {
  readonly records: readonly MoteCurrentStateRecord[];
}

export interface MoteCurrentStateValidationIssue {
  readonly path: string;
  readonly message: string;
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validId(value: unknown): value is string {
  return typeof value === "string" && SAFE_ID.test(value);
}

function canonicalInstant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const canonical = new Date(ms).toISOString();
  return canonical === value ? value : null;
}

function boundedText(
  value: unknown,
  max: number,
  allowEmpty = false,
): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return (allowEmpty || trimmed.length > 0) &&
    Array.from(trimmed).length <= max;
}

function exactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

export function moteCurrentDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw new Error("mote_current_date_invalid");
  }
  const ms = Date.parse(value + "T00:00:00.000Z");
  if (
    !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0, 10) !== value
  ) {
    throw new Error("mote_current_date_invalid");
  }
  return value;
}

function localClockParts(
  instantMs: number,
  timezone: string,
): { readonly date: string; readonly time: string } {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    throw new Error("mote_current_timezone_invalid");
  }
  const parts = Object.fromEntries(
    formatter
      .formatToParts(new Date(instantMs))
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  if (
    parts["year"] === undefined ||
    parts["month"] === undefined ||
    parts["day"] === undefined ||
    parts["hour"] === undefined ||
    parts["minute"] === undefined
  ) {
    throw new Error("mote_current_timezone_invalid");
  }
  return {
    date:
      parts["year"] + "-" + parts["month"] + "-" + parts["day"],
    time: parts["hour"] + ":" + parts["minute"],
  };
}

export function moteCurrentCalendarBoundary(
  inputDate: string,
  timezone: string,
  through = false,
): string {
  let date = moteCurrentDate(inputDate);
  if (timezone.trim().length === 0 || timezone.length > 100) {
    throw new Error("mote_current_timezone_invalid");
  }
  if (through) {
    date = new Date(
      Date.parse(date + "T00:00:00.000Z") + 86_400_000,
    ).toISOString().slice(0, 10);
  }

  const utc = Date.parse(date + "T00:00:00.000Z");
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const candidate = utc + hours * 3_600_000;
    const local = localClockParts(candidate, timezone);
    offsets.add(
      Date.parse(local.date + "T" + local.time + ":00.000Z") - candidate,
    );
  }

  const matches = [...offsets]
    .map((offset) => utc - offset)
    .filter((candidate) => {
      const local = localClockParts(candidate, timezone);
      return local.date === date && local.time === "00:00";
    });
  if (matches.length !== 1) {
    throw new Error("mote_current_calendar_boundary_ambiguous_or_missing");
  }
  return new Date(matches[0]!).toISOString();
}

function validBoundary(
  value: unknown,
  instant: string | null,
): value is MoteCurrentBoundary | null {
  if (instant === null) return value === null;
  if (!isObject(value) || typeof value["basis"] !== "string") return false;

  switch (value["basis"]) {
    case "legacy_unspecified":
    case "instant":
    case "observed_as_of":
      return exactKeys(value, ["basis"]);
    case "calendar_day_boundary": {
      if (!exactKeys(value, ["basis", "date", "timezone", "throughDate"])) {
        return false;
      }
      if (
        typeof value["date"] !== "string" ||
        typeof value["timezone"] !== "string" ||
        (value["throughDate"] !== undefined &&
          typeof value["throughDate"] !== "string")
      ) {
        return false;
      }
      try {
        const boundary = moteCurrentCalendarBoundary(
          value["date"],
          value["timezone"],
        );
        if (boundary !== instant) return false;
        if (
          value["throughDate"] !== undefined &&
          moteCurrentCalendarBoundary(
            value["throughDate"],
            value["timezone"],
            true,
          ) !== instant
        ) {
          return false;
        }
        return true;
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

function validTemporalMetadata(
  value: unknown,
  validFrom: string,
  validUntil: string | null,
): value is MoteCurrentTemporalMetadata | null {
  if (value === undefined || value === null) return value !== undefined;
  if (
    !isObject(value) ||
    value["version"] !== 1 ||
    !exactKeys(value, ["version", "from", "until", "event"]) ||
    !validBoundary(value["from"], validFrom) ||
    !validBoundary(value["until"], validUntil)
  ) {
    return false;
  }

  const event = value["event"];
  if (event === undefined) return true;
  if (
    !isObject(event) ||
    !exactKeys(event, ["date", "timezone"]) ||
    typeof event["date"] !== "string" ||
    typeof event["timezone"] !== "string"
  ) {
    return false;
  }
  try {
    moteCurrentDate(event["date"]);
    localClockParts(Date.parse(validFrom), event["timezone"]);
    return true;
  } catch {
    return false;
  }
}

function validSource(value: unknown): value is MoteCurrentStateSource {
  if (!isObject(value) || typeof value["kind"] !== "string") return false;
  switch (value["kind"]) {
    case "conversation_message":
      return validId(value["conversationId"]) &&
        validId(value["messageId"]) &&
        (value["turnId"] === undefined || validId(value["turnId"]));
    case "manual_entry":
      return validId(value["entryId"]);
    case "imported_record":
      return boundedText(value["source"], 512) &&
        boundedText(value["recordId"], 2048) &&
        (value["sourceMessageId"] === undefined ||
          boundedText(value["sourceMessageId"], 512, true)) &&
        (value["sourceTurnId"] === undefined ||
          boundedText(value["sourceTurnId"], 2048, true));
    default:
      return false;
  }
}

function cloneSource(source: MoteCurrentStateSource): MoteCurrentStateSource {
  return { ...source };
}

function cloneEnvelope(
  envelope: MoteCurrentStateEventEnvelope,
): MoteCurrentStateEventEnvelope {
  return structuredClone(envelope);
}

function applyEvent(
  records: Map<string, MoteCurrentStateRecord>,
  envelope: MoteCurrentStateEventEnvelope,
): void {
  const event = envelope.event;
  switch (event.type) {
    case "current_state_created": {
      if (records.has(event.currentId)) {
        throw new Error("current_state_already_exists");
      }
      if (event.supersedes !== undefined) {
        const predecessor = records.get(event.supersedes);
        if (predecessor === undefined) {
          throw new Error("current_state_supersedes_missing");
        }
      }
      records.set(event.currentId, {
        currentId: event.currentId,
        value: event.value.trim(),
        validFrom: event.validFrom,
        validUntil: event.validUntil,
        source: cloneSource(event.source),
        supersedes: event.supersedes ?? null,
        temporalMetadata:
          event.temporalMetadata === undefined
            ? null
            : structuredClone(event.temporalMetadata),
        revision: event.revision ?? 0,
        lifecycle: "active",
        history: [cloneEnvelope(envelope)],
      });
      return;
    }

    case "current_state_revised": {
      const current = records.get(event.currentId);
      if (current === undefined) {
        throw new Error("current_state_missing");
      }
      if (
        current.lifecycle !== "active" &&
        current.lifecycle !== "superseded" &&
        current.lifecycle !== "inactive"
      ) {
        throw new Error("current_state_not_revisable");
      }
      const nextRevision = event.revision ?? current.revision + 1;
      if (nextRevision !== current.revision + 1) {
        throw new Error("current_state_revision_conflict");
      }
      records.set(current.currentId, {
        ...current,
        value: event.value.trim(),
        validFrom: event.validFrom,
        validUntil: event.validUntil,
        source: cloneSource(event.source),
        temporalMetadata:
          event.temporalMetadata === undefined
            ? current.temporalMetadata
            : structuredClone(event.temporalMetadata),
        revision: nextRevision,
        history: [...current.history, cloneEnvelope(envelope)],
      });
      return;
    }

    case "current_state_deactivated": {
      const current = records.get(event.currentId);
      if (current === undefined) {
        throw new Error("current_state_missing");
      }
      if (current.lifecycle !== "active") {
        throw new Error("current_state_not_active");
      }
      records.set(current.currentId, {
        ...current,
        lifecycle: "inactive",
        history: [...current.history, cloneEnvelope(envelope)],
      });
      return;
    }

    case "current_state_superseded": {
      const current = records.get(event.currentId);
      if (current === undefined) {
        throw new Error("current_state_missing");
      }
      if (
        current.lifecycle !== "active" &&
        current.lifecycle !== "inactive"
      ) {
        throw new Error("current_state_not_supersedable");
      }
      records.set(current.currentId, {
        ...current,
        lifecycle: "superseded",
        history: [...current.history, cloneEnvelope(envelope)],
      });
      return;
    }

    case "current_state_reactivated": {
      const current = records.get(event.currentId);
      if (current === undefined) {
        throw new Error("current_state_missing");
      }
      if (current.lifecycle !== "superseded") {
        throw new Error("current_state_not_superseded");
      }
      records.set(current.currentId, {
        ...current,
        lifecycle: "active",
        history: [...current.history, cloneEnvelope(envelope)],
      });
      return;
    }
  }
}

function validateEnvelope(
  raw: unknown,
): asserts raw is MoteCurrentStateEventEnvelope {
  if (!isObject(raw)) throw new Error("event_envelope_invalid");
  if (raw["schemaVersion"] !== MOTE_CURRENT_STATE_SCHEMA_VERSION) {
    throw new Error("schema_version_invalid");
  }
  if (!validId(raw["eventId"])) throw new Error("event_id_invalid");
  if (canonicalInstant(raw["occurredAt"]) === null) {
    throw new Error("event_time_invalid");
  }
  const event = raw["event"];
  if (!isObject(event) || typeof event["type"] !== "string") {
    throw new Error("event_invalid");
  }
  if (!validId(event["currentId"])) throw new Error("current_state_id_invalid");

  switch (event["type"]) {
    case "current_state_created": {
      if (!boundedText(event["value"], 4096)) {
        throw new Error("current_state_value_invalid");
      }
      const from = canonicalInstant(event["validFrom"]);
      const until = event["validUntil"] === null
        ? null
        : canonicalInstant(event["validUntil"]);
      if (from === null || (event["validUntil"] !== null && until === null)) {
        throw new Error("current_state_interval_invalid");
      }
      if (until !== null && Date.parse(until) <= Date.parse(from)) {
        throw new Error("current_state_interval_invalid");
      }
      if (!validSource(event["source"])) {
        throw new Error("current_state_source_invalid");
      }
      if (
        event["supersedes"] !== undefined &&
        !validId(event["supersedes"])
      ) {
        throw new Error("current_state_supersedes_invalid");
      }
      if (
        event["temporalMetadata"] !== undefined &&
        !validTemporalMetadata(
          event["temporalMetadata"],
          from,
          until,
        )
      ) {
        throw new Error("current_state_temporal_metadata_invalid");
      }
      if (
        event["revision"] !== undefined &&
        (!Number.isSafeInteger(event["revision"]) ||
          Number(event["revision"]) < 0)
      ) {
        throw new Error("current_state_revision_invalid");
      }
      return;
    }

    case "current_state_revised": {
      if (!validId(event["revisionId"])) {
        throw new Error("current_state_revision_id_invalid");
      }
      if (!boundedText(event["value"], 4096)) {
        throw new Error("current_state_value_invalid");
      }
      const from = canonicalInstant(event["validFrom"]);
      const until = event["validUntil"] === null
        ? null
        : canonicalInstant(event["validUntil"]);
      if (from === null || (event["validUntil"] !== null && until === null)) {
        throw new Error("current_state_interval_invalid");
      }
      if (until !== null && Date.parse(until) <= Date.parse(from)) {
        throw new Error("current_state_interval_invalid");
      }
      if (!validSource(event["source"])) {
        throw new Error("current_state_source_invalid");
      }
      if (
        event["temporalMetadata"] !== undefined &&
        !validTemporalMetadata(
          event["temporalMetadata"],
          from,
          until,
        )
      ) {
        throw new Error("current_state_temporal_metadata_invalid");
      }
      if (
        event["revision"] !== undefined &&
        (!Number.isSafeInteger(event["revision"]) ||
          Number(event["revision"]) < 1)
      ) {
        throw new Error("current_state_revision_invalid");
      }
      if (
        event["reason"] !== undefined &&
        !boundedText(event["reason"], 512, true)
      ) {
        throw new Error("current_state_reason_invalid");
      }
      return;
    }

    case "current_state_deactivated":
    case "current_state_superseded":
    case "current_state_reactivated":
      if (
        event["reason"] !== undefined &&
        !boundedText(event["reason"], 512, true)
      ) {
        throw new Error("current_state_reason_invalid");
      }
      return;

    default:
      throw new Error("event_type_invalid");
  }
}

export function validateMoteCurrentStateStream(
  stream: readonly MoteCurrentStateEventEnvelope[],
): { readonly ok: true } | {
  readonly ok: false;
  readonly issues: readonly MoteCurrentStateValidationIssue[];
} {
  const issues: MoteCurrentStateValidationIssue[] = [];
  const eventIds = new Set<string>();
  const records = new Map<string, MoteCurrentStateRecord>();

  stream.forEach((typedEnvelope, index) => {
    const path = `$[${index}]`;
    try {
      const envelope: unknown = typedEnvelope;
      validateEnvelope(envelope);
      if (eventIds.has(envelope.eventId)) {
        throw new Error("duplicate_event_id");
      }
      eventIds.add(envelope.eventId);
      applyEvent(records, envelope);
    } catch (error) {
      issues.push({
        path,
        message: error instanceof Error
          ? error.message
          : "current_state_event_invalid",
      });
    }
  });

  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

export function foldMoteCurrentStateEvents(
  stream: readonly MoteCurrentStateEventEnvelope[],
): FoldedMoteCurrentState {
  const validation = validateMoteCurrentStateStream(stream);
  if (!validation.ok) {
    throw new Error(
      "mote_current_state_stream_invalid:" +
        validation.issues
          .map((issue) => `${issue.path}:${issue.message}`)
          .join("|"),
    );
  }

  const records = new Map<string, MoteCurrentStateRecord>();
  for (const envelope of stream) applyEvent(records, envelope);

  return {
    records: [...records.values()]
      .map((record) => ({
        ...record,
        source: cloneSource(record.source),
        temporalMetadata:
          record.temporalMetadata === null
            ? null
            : structuredClone(record.temporalMetadata),
        history: record.history.map(cloneEnvelope),
      }))
      .sort((left, right) =>
        left.validFrom.localeCompare(right.validFrom) ||
        left.currentId.localeCompare(right.currentId),
      ),
  };
}

export function listActiveMoteCurrentState(
  state: FoldedMoteCurrentState,
  nowIso: string,
): readonly MoteCurrentStateRecord[] {
  const now = canonicalInstant(nowIso);
  if (now === null) throw new Error("mote_current_state_time_invalid");
  const nowMs = Date.parse(now);

  return state.records
    .filter((record) => record.lifecycle === "active")
    .filter((record) => Date.parse(record.validFrom) <= nowMs)
    .filter(
      (record) =>
        record.validUntil === null ||
        Date.parse(record.validUntil) > nowMs,
    )
    .map((record) => ({
      ...record,
      source: cloneSource(record.source),
      temporalMetadata:
        record.temporalMetadata === null
          ? null
          : structuredClone(record.temporalMetadata),
      history: record.history.map(cloneEnvelope),
    }));
}
