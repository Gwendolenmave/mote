import {
  attachMoteReading,
  createMoteInterest,
  transitionMoteInterest,
  validateMoteReadingNote,
  type MoteInterestEntry,
  type MoteInterestOrigin,
  type MoteInterestStatus,
  type MotePresentedEvidence,
  type MoteReadingNote,
} from "./interest.js";

export const MOTE_INTEREST_SCHEMA_VERSION = 1 as const;

export type MoteInterestEvent =
  | {
      readonly type: "interest_created";
      readonly interestId: string;
      readonly topic: string;
      readonly origin: MoteInterestOrigin;
      readonly nextQuestion?: string;
    }
  | {
      readonly type: "interest_status_changed";
      readonly interestId: string;
      readonly status: MoteInterestStatus;
    }
  | {
      readonly type: "reading_attached";
      readonly interestId: string;
      readonly sourceRef: string;
      readonly note: MoteReadingNote;
      readonly presentedEvidence: readonly MotePresentedEvidence[];
    };

export interface MoteInterestEventEnvelope {
  readonly schemaVersion: typeof MOTE_INTEREST_SCHEMA_VERSION;
  readonly eventId: string;
  readonly occurredAt: string;
  readonly event: MoteInterestEvent;
}

export interface FoldedMoteInterestState {
  readonly interests: readonly MoteInterestEntry[];
  readonly notes: readonly MoteReadingNote[];
}

export interface MoteInterestValidationIssue {
  readonly path: string;
  readonly message: string;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u;

function validId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

function canonicalInstant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value
    ? value
    : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneInterest(value: MoteInterestEntry): MoteInterestEntry {
  return {
    ...value,
    origin: { ...value.origin },
    sourceRefs: [...value.sourceRefs],
    noteRefs: [...value.noteRefs],
  };
}

function cloneNote(value: MoteReadingNote): MoteReadingNote {
  return {
    ...value,
    windowIds: [...value.windowIds],
  };
}

function applyEvent(
  interests: Map<string, MoteInterestEntry>,
  notes: Map<string, MoteReadingNote>,
  envelope: MoteInterestEventEnvelope,
): void {
  switch (envelope.event.type) {
    case "interest_created": {
      if (interests.has(envelope.event.interestId)) {
        throw new Error("interest_already_exists");
      }
      const created = createMoteInterest({
        topic: envelope.event.topic,
        origin: envelope.event.origin,
        ...(envelope.event.nextQuestion === undefined
          ? {}
          : { nextQuestion: envelope.event.nextQuestion }),
      });
      if (created.id !== envelope.event.interestId) {
        throw new Error("interest_identity_mismatch");
      }
      interests.set(created.id, created);
      return;
    }

    case "interest_status_changed": {
      const current = interests.get(envelope.event.interestId);
      if (current === undefined) throw new Error("interest_missing");
      interests.set(
        current.id,
        transitionMoteInterest(current, envelope.event.status),
      );
      return;
    }

    case "reading_attached": {
      const current = interests.get(envelope.event.interestId);
      if (current === undefined) throw new Error("interest_missing");
      if (current.status !== "active") {
        throw new Error("interest_reading_requires_active");
      }
      if (notes.has(envelope.event.note.id)) {
        throw new Error("reading_note_already_exists");
      }
      const note = validateMoteReadingNote(
        envelope.event.note,
        envelope.event.presentedEvidence,
      );
      interests.set(
        current.id,
        attachMoteReading(current, {
          sourceRef: envelope.event.sourceRef,
          note,
        }),
      );
      notes.set(note.id, cloneNote(note));
    }
  }
}

function validateEnvelopeShape(
  envelope: unknown,
): asserts envelope is MoteInterestEventEnvelope {
  if (!isObject(envelope)) throw new Error("event_envelope_invalid");
  if (envelope["schemaVersion"] !== MOTE_INTEREST_SCHEMA_VERSION) {
    throw new Error("schema_version_invalid");
  }
  if (!validId(envelope["eventId"])) throw new Error("event_id_invalid");
  if (canonicalInstant(envelope["occurredAt"]) === null) {
    throw new Error("event_time_invalid");
  }
  const event = envelope["event"];
  if (!isObject(event) || typeof event["type"] !== "string") {
    throw new Error("event_invalid");
  }
  if (!validId(event["interestId"])) throw new Error("interest_id_invalid");
  if (
    event["type"] !== "interest_created" &&
    event["type"] !== "interest_status_changed" &&
    event["type"] !== "reading_attached"
  ) {
    throw new Error("event_type_invalid");
  }
}

export function validateMoteInterestStream(
  stream: readonly MoteInterestEventEnvelope[],
): { readonly ok: true } | {
  readonly ok: false;
  readonly issues: readonly MoteInterestValidationIssue[];
} {
  const issues: MoteInterestValidationIssue[] = [];
  const eventIds = new Set<string>();
  const interests = new Map<string, MoteInterestEntry>();
  const notes = new Map<string, MoteReadingNote>();

  stream.forEach((rawEnvelope, index) => {
    const path = `$[${index}]`;
    try {
      const hostile: unknown = rawEnvelope;
      validateEnvelopeShape(hostile);
      if (eventIds.has(hostile.eventId)) {
        throw new Error("duplicate_event_id");
      }
      eventIds.add(hostile.eventId);
      applyEvent(interests, notes, hostile);
    } catch (error) {
      issues.push({
        path,
        message: error instanceof Error ? error.message : "interest_event_invalid",
      });
    }
  });

  return issues.length === 0 ? { ok: true } : { ok: false, issues };
}

export function foldMoteInterestEvents(
  stream: readonly MoteInterestEventEnvelope[],
): FoldedMoteInterestState {
  const validation = validateMoteInterestStream(stream);
  if (!validation.ok) {
    throw new Error(
      "mote_interest_stream_invalid:" +
        validation.issues.map((issue) => `${issue.path}:${issue.message}`).join("|"),
    );
  }

  const interests = new Map<string, MoteInterestEntry>();
  const notes = new Map<string, MoteReadingNote>();
  for (const envelope of stream) applyEvent(interests, notes, envelope);

  return {
    interests: [...interests.values()]
      .map(cloneInterest)
      .sort((left, right) => left.id.localeCompare(right.id)),
    notes: [...notes.values()]
      .map(cloneNote)
      .sort((left, right) =>
        left.committedAt.localeCompare(right.committedAt) ||
        left.id.localeCompare(right.id),
      ),
  };
}
