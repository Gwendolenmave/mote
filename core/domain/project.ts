export const MOTE_PROJECT_SCHEMA_VERSION = 1 as const;

export type MoteProjectStatus = "active" | "archived";

export interface MoteProjectCreatedEvent {
  readonly type: "project_created";
  readonly projectId: string;
  readonly name: string;
}

export interface MoteProjectRenamedEvent {
  readonly type: "project_renamed";
  readonly projectId: string;
  readonly name: string;
}

export interface MoteProjectArchivedEvent {
  readonly type: "project_archived";
  readonly projectId: string;
}

export interface MoteProjectReopenedEvent {
  readonly type: "project_reopened";
  readonly projectId: string;
}

export type MoteProjectEvent =
  | MoteProjectCreatedEvent
  | MoteProjectRenamedEvent
  | MoteProjectArchivedEvent
  | MoteProjectReopenedEvent;

export interface MoteProjectEventEnvelope {
  readonly schemaVersion: typeof MOTE_PROJECT_SCHEMA_VERSION;
  readonly eventId: string;
  readonly occurredAt: string;
  readonly event: MoteProjectEvent;
}

export interface MoteProjectRecord {
  readonly projectId: string;
  readonly name: string;
  readonly status: MoteProjectStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly history: readonly MoteProjectEventEnvelope[];
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,255}$/u;

function canonicalInstant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_project_time_invalid");
  const canonical = new Date(ms).toISOString();
  if (canonical !== value) throw new Error("mote_project_time_not_canonical");
  return canonical;
}

function projectId(value: string): string {
  const id = value.trim();
  if (!SAFE_ID.test(id)) throw new Error("mote_project_id_invalid");
  return id;
}

function projectName(value: string): string {
  const name = value.trim();
  if (name.length === 0 || Array.from(name).length > 200) {
    throw new Error("mote_project_name_invalid");
  }
  return name;
}

export function foldMoteProjectEvents(
  events: readonly MoteProjectEventEnvelope[],
): readonly MoteProjectRecord[] {
  const records = new Map<string, MoteProjectRecord>();

  for (const raw of events) {
    if (raw.schemaVersion !== MOTE_PROJECT_SCHEMA_VERSION) {
      throw new Error("mote_project_schema_invalid");
    }
    const occurredAt = canonicalInstant(raw.occurredAt);
    const id = projectId(raw.event.projectId);
    const current = records.get(id);

    switch (raw.event.type) {
      case "project_created": {
        if (current !== undefined) throw new Error("mote_project_duplicate");
        records.set(id, {
          projectId: id,
          name: projectName(raw.event.name),
          status: "active",
          createdAt: occurredAt,
          updatedAt: occurredAt,
          history: [structuredClone(raw)],
        });
        break;
      }
      case "project_renamed": {
        if (current === undefined) throw new Error("mote_project_missing");
        records.set(id, {
          ...current,
          name: projectName(raw.event.name),
          updatedAt: occurredAt,
          history: [...current.history, structuredClone(raw)],
        });
        break;
      }
      case "project_archived": {
        if (current === undefined) throw new Error("mote_project_missing");
        if (current.status !== "active") {
          throw new Error("mote_project_not_active");
        }
        records.set(id, {
          ...current,
          status: "archived",
          updatedAt: occurredAt,
          history: [...current.history, structuredClone(raw)],
        });
        break;
      }
      case "project_reopened": {
        if (current === undefined) throw new Error("mote_project_missing");
        if (current.status !== "archived") {
          throw new Error("mote_project_not_archived");
        }
        records.set(id, {
          ...current,
          status: "active",
          updatedAt: occurredAt,
          history: [...current.history, structuredClone(raw)],
        });
        break;
      }
    }
  }

  return [...records.values()]
    .map((record) => ({
      ...record,
      history: record.history.map((event) => structuredClone(event)),
    }))
    .sort((left, right) =>
      left.name.localeCompare(right.name) ||
      left.projectId.localeCompare(right.projectId)
    );
}
