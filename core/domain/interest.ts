import { createHash } from "node:crypto";

export type MoteInterestStatus = "active" | "paused" | "abandoned";

export type MoteInterestOrigin =
  | { readonly kind: "owner_defined" }
  | { readonly kind: "agent_chosen"; readonly agentId?: string; readonly fromNoteId?: string }
  | { readonly kind: "conversation_link" }
  | { readonly kind: "imported"; readonly source?: string }
  | { readonly kind: "other"; readonly label: string };

export interface MoteInterestEntry {
  readonly id: string;
  readonly topic: string;
  readonly status: MoteInterestStatus;
  readonly origin: MoteInterestOrigin;
  readonly nextQuestion?: string;
  readonly sourceRefs: readonly string[];
  readonly noteRefs: readonly string[];
}

export interface MotePresentedEvidence {
  readonly runId: string;
  readonly sourceVersionId: string;
  readonly windowIds: readonly string[];
}

export interface MoteReadingNote {
  readonly id: string;
  readonly runId: string;
  readonly sourceVersionId: string;
  readonly windowIds: readonly string[];
  readonly committedAt: string;
  readonly body: string;
  readonly unresolvedQuestion?: string;
  readonly disposition?: "continue" | "pause" | "fork" | "abandon";
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u;

function boundedId(value: string, error: string, max = 512): string {
  if (
    typeof value !== "string" ||
    Array.from(value).length === 0 ||
    Array.from(value).length > max ||
    !SAFE_ID.test(value)
  ) {
    throw new Error(error);
  }
  return value;
}

function boundedText(
  value: string,
  max: number,
  error: string,
  allowEmpty = false,
): string {
  if (typeof value !== "string") throw new Error(error);
  const trimmed = value.trim();
  if ((!allowEmpty && trimmed.length === 0) || Array.from(trimmed).length > max) {
    throw new Error(error);
  }
  return trimmed;
}

function normalizedTopic(topic: string): string {
  const value = boundedText(
    topic,
    300,
    "mote_interest_topic_invalid",
  ).replace(/\s+/gu, " ");
  return value;
}

function normalizedOrigin(origin: MoteInterestOrigin): MoteInterestOrigin {
  if (origin === null || typeof origin !== "object") {
    throw new Error("mote_interest_origin_invalid");
  }
  switch (origin.kind) {
    case "owner_defined":
      return { kind: "owner_defined" };
    case "conversation_link":
      return { kind: "conversation_link" };
    case "agent_chosen":
      return {
        kind: "agent_chosen",
        ...(origin.fromNoteId === undefined ? {} : {
          fromNoteId: boundedId(origin.fromNoteId, "mote_interest_origin_invalid"),
        }),
        ...(origin.agentId === undefined
          ? {}
          : {
              agentId: boundedId(
                origin.agentId,
                "mote_interest_origin_invalid",
                128,
              ),
            }),
      };
    case "imported":
      return {
        kind: "imported",
        ...(origin.source === undefined
          ? {}
          : {
              source: boundedText(
                origin.source,
                512,
                "mote_interest_origin_invalid",
              ),
            }),
      };
    case "other":
      return {
        kind: "other",
        label: boundedText(
          origin.label,
          128,
          "mote_interest_origin_invalid",
        ),
      };
    default:
      throw new Error("mote_interest_origin_invalid");
  }
}

function originKey(origin: MoteInterestOrigin): string {
  const normalized = normalizedOrigin(origin);
  switch (normalized.kind) {
    case "owner_defined":
      return "owner";
    case "agent_chosen":
      return `agent:${normalized.agentId ?? "unspecified"}`;
    case "conversation_link":
      return "conversation";
    case "imported":
      return `import:${normalized.source ?? "unspecified"}`;
    case "other":
      return `other:${normalized.label}`;
  }
}

export function deriveMoteInterestId(
  topic: string,
  origin: MoteInterestOrigin,
): string {
  const canonical = normalizedTopic(topic).toLocaleLowerCase("en-US");
  return `interest-${createHash("sha256")
    .update(["mote-interest/v1", originKey(origin), canonical].join("\u0000"), "utf8")
    .digest("hex")}`;
}

export function createMoteInterest(input: {
  readonly topic: string;
  readonly origin: MoteInterestOrigin;
  readonly nextQuestion?: string;
}): MoteInterestEntry {
  const topic = normalizedTopic(input.topic);
  const origin = normalizedOrigin(input.origin);
  const nextQuestion = input.nextQuestion === undefined
    ? undefined
    : boundedText(
        input.nextQuestion,
        500,
        "mote_interest_question_invalid",
        true,
      );
  return {
    id: deriveMoteInterestId(topic, origin),
    topic,
    status: "active",
    origin,
    ...(nextQuestion === undefined || nextQuestion.length === 0
      ? {}
      : { nextQuestion }),
    sourceRefs: [],
    noteRefs: [],
  };
}

export function createOwnerInterest(
  topic: string,
  nextQuestion?: string,
): MoteInterestEntry {
  return createMoteInterest({
    topic,
    origin: { kind: "owner_defined" },
    ...(nextQuestion === undefined ? {} : { nextQuestion }),
  });
}

export function createAgentInterest(
  topic: string,
  agentId?: string,
): MoteInterestEntry {
  return createMoteInterest({
    topic,
    origin: {
      kind: "agent_chosen",
      ...(agentId === undefined ? {} : { agentId }),
    },
  });
}

export function transitionMoteInterest(
  interest: MoteInterestEntry,
  next: MoteInterestStatus,
): MoteInterestEntry {
  if (!["active", "paused", "abandoned"].includes(next)) {
    throw new Error("mote_interest_status_invalid");
  }
  if (interest.status === "abandoned" && next !== "abandoned") {
    throw new Error("mote_interest_abandoned_terminal");
  }
  return {
    ...interest,
    status: next,
    origin: { ...interest.origin },
    sourceRefs: [...interest.sourceRefs],
    noteRefs: [...interest.noteRefs],
  };
}

export function attachMoteReading(
  interest: MoteInterestEntry,
  input: {
    readonly sourceRef: string;
    readonly note: MoteReadingNote;
  },
): MoteInterestEntry {
  const sourceRef = boundedText(
    input.sourceRef,
    2048,
    "mote_interest_source_ref_invalid",
  );
  return {
    ...interest,
    origin: { ...interest.origin },
    sourceRefs: [...new Set([...interest.sourceRefs, sourceRef])],
    noteRefs: [...new Set([...interest.noteRefs, input.note.id])],
    ...(input.note.unresolvedQuestion === undefined
      ? {}
      : { nextQuestion: input.note.unresolvedQuestion }),
  };
}

export function validateMoteReadingNote(
  note: MoteReadingNote,
  presented: readonly MotePresentedEvidence[],
): MoteReadingNote {
  const id = boundedId(note.id, "mote_reading_note_id_invalid");
  const runId = boundedId(note.runId, "mote_reading_note_run_invalid");
  const sourceVersionId = boundedId(
    note.sourceVersionId,
    "mote_reading_note_source_version_invalid",
  );

  if (
    !Array.isArray(note.windowIds) ||
    note.windowIds.length === 0 ||
    note.windowIds.length > 64
  ) {
    throw new Error("mote_reading_note_windows_invalid");
  }
  const windowIds = note.windowIds.map((windowId) =>
    boundedId(windowId, "mote_reading_note_windows_invalid"),
  );
  if (new Set(windowIds).size !== windowIds.length) {
    throw new Error("mote_reading_note_windows_invalid");
  }

  const committedAtMs = Date.parse(note.committedAt);
  if (!Number.isFinite(committedAtMs)) {
    throw new Error("mote_reading_note_time_invalid");
  }

  const body = boundedText(
    note.body,
    32_768,
    "mote_reading_note_body_invalid",
  );
  const unresolvedQuestion = note.unresolvedQuestion === undefined
    ? undefined
    : boundedText(
        note.unresolvedQuestion,
        1000,
        "mote_reading_note_question_invalid",
        true,
      );

  if (
    note.disposition !== undefined &&
    !["continue", "pause", "fork", "abandon"].includes(note.disposition)
  ) {
    throw new Error("mote_reading_note_disposition_invalid");
  }

  const evidence = presented.find(
    (entry) =>
      entry.runId === runId &&
      entry.sourceVersionId === sourceVersionId,
  );
  if (evidence === undefined) {
    throw new Error("mote_reading_note_missing_evidence");
  }
  const delivered = new Set(evidence.windowIds);
  for (const windowId of windowIds) {
    if (!delivered.has(windowId)) {
      throw new Error("mote_reading_note_undelivered_window");
    }
  }

  return {
    id,
    runId,
    sourceVersionId,
    windowIds,
    committedAt: new Date(committedAtMs).toISOString(),
    body,
    ...(unresolvedQuestion === undefined || unresolvedQuestion.length === 0
      ? {}
      : { unresolvedQuestion }),
    ...(note.disposition === undefined
      ? {}
      : { disposition: note.disposition }),
  };
}
