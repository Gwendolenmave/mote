import { createHash } from "node:crypto";

import type {
  MoteMemoryEvidence,
  MoteMemoryLifecycle,
  MoteMemoryRecordState,
  MoteMemoryScope,
  MoteMemoryVisibility,
} from "../domain/memory-ledger.js";
import type {
  MoteMemoryGovernanceOverlay,
  MoteProvenanceRoles,
  MoteSourceBasis,
} from "../domain/memory-governance.js";

export interface MoteFrozenMemoryState {
  readonly id: string;
  readonly content: string;
  readonly contentEventId: string;
  readonly scope: MoteMemoryScope;
  readonly visibility: MoteMemoryVisibility;
  readonly evidence: MoteMemoryEvidence;
  readonly title: string | null;
  readonly tags: readonly string[];
  readonly importance: 1 | 2 | 3;
  readonly contentClass: "standard" | "restricted";
  readonly sourceBasis: MoteSourceBasis | null;
  readonly approvalState: "candidate" | "owner_confirmed" | "policy_activated";
  readonly sealState: "unsealed" | "sealed";
  readonly expiresAt: string | null;
  readonly retrievalOverride: boolean | null;
  readonly provenance: MoteProvenanceRoles | null;
  readonly entityIdentity: MoteMemoryGovernanceOverlay["entityIdentity"];
  readonly activation: MoteMemoryGovernanceOverlay["activation"];
  readonly lifecycle: MoteMemoryLifecycle;
  readonly supersededByMemoryId: string | null;
  readonly contentSha256: string;
}

export interface MoteMemoryStateAnchor {
  readonly memoryId: string;
  readonly stateAnchorSeq: number;
  readonly contentEventId: string;
  readonly contentSha256: string;
  readonly stateSha256: string;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, stableValue(record[key])]),
    );
  }
  return value;
}

export function canonicalMoteMemoryStateJson(
  state: MoteFrozenMemoryState,
): string {
  return JSON.stringify(stableValue({
    id: state.id,
    content: state.content,
    contentEventId: state.contentEventId,
    scope: state.scope,
    visibility: state.visibility,
    evidence: state.evidence,
    title: state.title,
    tags: state.tags,
    importance: state.importance,
    contentClass: state.contentClass,
    sourceBasis: state.sourceBasis,
    approvalState: state.approvalState,
    sealState: state.sealState,
    expiresAt: state.expiresAt,
    retrievalOverride: state.retrievalOverride,
    provenance: state.provenance,
    entityIdentity: state.entityIdentity,
    activation: state.activation,
    lifecycle: state.lifecycle,
    supersededByMemoryId: state.supersededByMemoryId,
  }));
}

export function moteMemoryContentSha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export function canonicalMoteMemoryStateDigest(
  state: MoteFrozenMemoryState,
): string {
  return createHash("sha256")
    .update(canonicalMoteMemoryStateJson(state), "utf8")
    .digest("hex");
}

export function buildMoteFrozenMemoryState(
  record: MoteMemoryRecordState,
  overlay: MoteMemoryGovernanceOverlay | undefined,
): MoteFrozenMemoryState {
  const contentEvent = [...record.history]
    .reverse()
    .find((entry) =>
      entry.event.type === "memory_created" ||
      entry.event.type === "memory_revised"
    );
  if (contentEvent === undefined) {
    throw new Error("mote_memory_content_event_missing");
  }

  return {
    id: record.memoryId,
    content: record.content,
    contentEventId: contentEvent.eventId,
    scope: structuredClone(overlay?.scopeOverride ?? record.scope),
    visibility: structuredClone(record.visibility),
    evidence: structuredClone(record.evidence),
    title: overlay?.title ?? null,
    tags: [...(overlay?.tags ?? [])],
    importance: overlay?.importance ?? 1,
    contentClass: overlay?.contentClass ?? "standard",
    sourceBasis: overlay?.sourceBasis ?? null,
    approvalState: overlay?.approvalState ?? "candidate",
    sealState: overlay?.sealState ?? "unsealed",
    expiresAt: overlay?.expiresAt ?? null,
    retrievalOverride: overlay?.retrievalOverride ?? null,
    provenance:
      overlay?.provenance === null || overlay?.provenance === undefined
        ? null
        : structuredClone(overlay.provenance),
    entityIdentity:
      overlay?.entityIdentity === null || overlay?.entityIdentity === undefined
        ? null
        : structuredClone(overlay.entityIdentity),
    activation:
      overlay?.activation === null || overlay?.activation === undefined
        ? null
        : structuredClone(overlay.activation),
    lifecycle: record.lifecycle,
    supersededByMemoryId: record.supersededByMemoryId ?? null,
    contentSha256: moteMemoryContentSha256(record.content),
  };
}
