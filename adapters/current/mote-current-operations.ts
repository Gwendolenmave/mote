import { randomUUID } from "node:crypto";

import type {
  MoteCurrentStateEventEnvelope,
  MoteCurrentStateRecord,
  MoteCurrentStateSource,
} from "../../core/domain/current-state.js";
import {
  SqliteMoteCurrentStore,
  type MoteCurrentAppendOutcome,
} from "./sqlite/mote-current-store.js";

export interface MoteOwnerCurrentWriteInput {
  readonly value: string;
  readonly validFrom: string;
  readonly validUntil: string | null;
  readonly supersedes?: string;
  readonly occurredAt: string;
  readonly source?: MoteCurrentStateSource;
  readonly currentId?: string;
  readonly eventId?: string;
}

export interface MoteOwnerCurrentWriteResult {
  readonly currentId: string;
  readonly mode: "created" | "immediate_replacement" | "scheduled_transition";
  readonly outcome: MoteCurrentAppendOutcome;
}

function createdEvent(
  input: MoteOwnerCurrentWriteInput,
  currentId: string,
  source: MoteCurrentStateSource,
): MoteCurrentStateEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: input.eventId ?? "event-" + randomUUID(),
    occurredAt: input.occurredAt,
    event: {
      type: "current_state_created",
      currentId,
      value: input.value,
      validFrom: input.validFrom,
      validUntil: input.validUntil,
      source,
      ...(input.supersedes === undefined
        ? {}
        : { supersedes: input.supersedes }),
    },
  };
}

function predecessorFor(
  store: SqliteMoteCurrentStore,
  currentId: string,
): MoteCurrentStateRecord {
  const predecessor = store.readAll().find(
    (record) =>
      record.currentId === currentId &&
      record.lifecycle === "active",
  );
  if (predecessor === undefined) {
    throw new Error("mote_current_predecessor_not_active");
  }
  return predecessor;
}

function scheduledRevision(
  predecessor: MoteCurrentStateRecord,
  boundary: string,
  occurredAt: string,
): MoteCurrentStateEventEnvelope {
  return {
    schemaVersion: 1,
    eventId: "event-" + randomUUID(),
    occurredAt,
    event: {
      type: "current_state_revised",
      currentId: predecessor.currentId,
      revisionId: "revision-" + randomUUID(),
      value: predecessor.value,
      validFrom: predecessor.validFrom,
      validUntil: boundary,
      source: structuredClone(predecessor.source),
      temporalMetadata:
        predecessor.temporalMetadata === null
          ? null
          : {
              ...structuredClone(predecessor.temporalMetadata),
              until: { basis: "instant" },
            },
      revision: predecessor.revision + 1,
      reason: "owner_scheduled_transition",
    },
  };
}

export function writeOwnerCurrentState(
  store: SqliteMoteCurrentStore,
  input: MoteOwnerCurrentWriteInput,
): MoteOwnerCurrentWriteResult {
  const currentId = input.currentId ?? "current-" + randomUUID();
  const source = input.source ?? {
    kind: "manual_entry" as const,
    entryId: "manual-" + randomUUID(),
  };
  const successor = createdEvent(input, currentId, source);

  if (input.supersedes === undefined) {
    return {
      currentId,
      mode: "created",
      outcome: store.append([successor]),
    };
  }

  const predecessor = predecessorFor(store, input.supersedes);
  const boundaryMs = Date.parse(input.validFrom);
  const occurredAtMs = Date.parse(input.occurredAt);
  if (!Number.isFinite(boundaryMs) || !Number.isFinite(occurredAtMs)) {
    throw new Error("mote_current_operation_time_invalid");
  }

  if (boundaryMs > occurredAtMs) {
    return {
      currentId,
      mode: "scheduled_transition",
      outcome: store.scheduleTransitionGuarded({
        predecessorId: predecessor.currentId,
        expectedRevision: predecessor.revision,
        predecessorRevision: scheduledRevision(
          predecessor,
          input.validFrom,
          input.occurredAt,
        ),
        successor,
      }),
    };
  }

  const supersede: MoteCurrentStateEventEnvelope = {
    schemaVersion: 1,
    eventId: "event-" + randomUUID(),
    occurredAt: input.occurredAt,
    event: {
      type: "current_state_superseded",
      currentId: predecessor.currentId,
      reason: "owner_immediate_replacement",
    },
  };
  return {
    currentId,
    mode: "immediate_replacement",
    outcome: store.append([successor, supersede]),
  };
}
