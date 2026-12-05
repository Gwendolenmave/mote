import {
  activeMoteEntityIdentity,
  type MoteEntityIdentity,
} from "../domain/memory-entity-identity.js";
import type {
  FoldedMoteMemoryState,
  MoteMemoryActiveScope,
  MoteMemoryRecordState,
  MoteMemoryScope,
} from "../domain/memory-ledger.js";
import type {
  FoldedMoteMemoryGovernance,
  MoteMemoryGovernanceOverlay,
  MoteSourceBasis,
} from "../domain/memory-governance.js";

export type MoteMemoryEligibilityReason =
  | "eligible"
  | "candidate_awaiting_authority"
  | "superseded"
  | "inactive"
  | "sealed"
  | "expired"
  | "retrieval_disabled"
  | "session_scoped"
  | "scope_not_active"
  | "not_visible_to_agent"
  | "directive_like_content"
  | "structural_prompt_syntax"
  | "conflict"
  | "outranked";

export interface MoteMemoryViewItem {
  readonly contentEventId: string;
  readonly memoryId: string;
  readonly title: string | null;
  readonly content: string;
  readonly scope: MoteMemoryScope;
  readonly visibility: MoteMemoryRecordState["visibility"];
  readonly lifecycle: MoteMemoryRecordState["lifecycle"];
  readonly evidence: MoteMemoryRecordState["evidence"];
  readonly approvalState:
    | "candidate"
    | "owner_confirmed"
    | "policy_activated";
  readonly sourceBasis: MoteSourceBasis | null;
  readonly contentClass: "standard" | "restricted";
  readonly tags: readonly string[];
  readonly importance: 1 | 2 | 3;
  readonly sealState: "sealed" | "unsealed";
  readonly expiresAt: string | null;
  readonly retrievalOverride: boolean | null;
  readonly entityIdentity: MoteEntityIdentity | null;
  readonly trustRank: 0 | 1 | 2 | 3;
  readonly eligible: boolean;
  readonly eligibilityReason: MoteMemoryEligibilityReason;
  readonly supersededByMemoryId?: string;
}

export interface MoteMemoryView {
  readonly records: readonly MoteMemoryViewItem[];
  readonly retrievable: readonly MoteMemoryViewItem[];
  readonly excluded: readonly {
    readonly memoryId: string;
    readonly reason: MoteMemoryEligibilityReason;
  }[];
}

const DIRECTIVE_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/iu,
  /disregard\s+(?:all\s+)?(?:previous|prior|above)/iu,
  /new\s+instructions\s*:/iu,
  /^\s*(?:system|assistant)\s*:/imu,
  /you\s+must\s+now\b/iu,
];

const STRUCTURAL_PATTERNS: readonly RegExp[] = [/^===/mu, /^---/mu];

export function assessMoteMemoryBody(
  body: string,
): { readonly ok: true } | {
  readonly ok: false;
  readonly reason: "directive_like_content" | "structural_prompt_syntax";
} {
  for (const pattern of DIRECTIVE_PATTERNS) {
    if (pattern.test(body)) {
      return { ok: false, reason: "directive_like_content" };
    }
  }
  for (const pattern of STRUCTURAL_PATTERNS) {
    if (pattern.test(body)) {
      return { ok: false, reason: "structural_prompt_syntax" };
    }
  }
  return { ok: true };
}

export function moteMemoryTrustRank(input: {
  readonly approvalState:
    | "candidate"
    | "owner_confirmed"
    | "policy_activated";
  readonly sourceBasis: MoteSourceBasis | null;
}): 0 | 1 | 2 | 3 {
  if (input.approvalState === "owner_confirmed") return 3;
  if (input.approvalState === "policy_activated") {
    return input.sourceBasis === "explicit" ? 2 : input.sourceBasis === "observed" ? 1 : 0;
  }
  return 0;
}

function visibleToAgent(
  record: MoteMemoryRecordState,
  agentId: string,
): boolean {
  return record.visibility.kind === "shared" ||
    record.visibility.agentId === agentId;
}

function scopeNamespace(scope: MoteMemoryScope): string {
  switch (scope.kind) {
    case "global":
      return "global";
    case "project":
      return `project:${scope.id ?? "default"}`;
    case "session":
      return `session:${scope.id ?? "default"}`;
    case "domain":
      return `domain:${scope.id}`;
  }
}

function activeScopeMatches(
  scope: MoteMemoryScope,
  activeScopes: readonly MoteMemoryActiveScope[],
): boolean {
  if (scope.kind === "global") return true;
  if (scope.kind === "session") return false;
  return activeScopes.some((active) =>
    active.kind === scope.kind &&
    (
      scope.kind === "project"
        ? active.kind === "project" && active.id === scope.id
        : active.kind === "domain" && active.id === scope.id
    )
  );
}

function baseEligibility(input: {
  readonly record: MoteMemoryRecordState;
  readonly overlay: MoteMemoryGovernanceOverlay | undefined;
  readonly effectiveScope: MoteMemoryScope;
  readonly activeScopes: readonly MoteMemoryActiveScope[];
  readonly agentId: string;
  readonly nowIso: string;
}): MoteMemoryEligibilityReason {
  const { record, overlay } = input;
  const approvalState = overlay?.approvalState ?? "candidate";

  if (
    approvalState !== "owner_confirmed" &&
    approvalState !== "policy_activated"
  ) {
    return "candidate_awaiting_authority";
  }
  if (record.lifecycle === "superseded") return "superseded";
  if (record.lifecycle !== "active") return "inactive";
  if (!visibleToAgent(record, input.agentId)) return "not_visible_to_agent";
  if (overlay?.sealState === "sealed") return "sealed";

  if (overlay?.expiresAt !== null && overlay?.expiresAt !== undefined) {
    const expiryMs = Date.parse(overlay.expiresAt);
    const nowMs = Date.parse(input.nowIso);
    if (!Number.isFinite(nowMs)) {
      throw new Error("mote_memory_view_time_invalid");
    }
    if (Number.isFinite(expiryMs) && expiryMs <= nowMs) return "expired";
  } else if (!Number.isFinite(Date.parse(input.nowIso))) {
    throw new Error("mote_memory_view_time_invalid");
  }

  if (overlay?.retrievalOverride === false) return "retrieval_disabled";
  if (input.effectiveScope.kind === "session") return "session_scoped";
  if (!activeScopeMatches(input.effectiveScope, input.activeScopes)) {
    return "scope_not_active";
  }

  const body = assessMoteMemoryBody(record.content);
  return body.ok ? "eligible" : body.reason;
}

function viewItem(input: {
  readonly record: MoteMemoryRecordState;
  readonly overlay: MoteMemoryGovernanceOverlay | undefined;
  readonly activeScopes: readonly MoteMemoryActiveScope[];
  readonly agentId: string;
  readonly nowIso: string;
}): MoteMemoryViewItem {
  const overlay = input.overlay;
  const approvalState = overlay?.approvalState ?? "candidate";
  const sourceBasis = overlay?.sourceBasis ?? null;
  const effectiveScope = overlay?.scopeOverride ?? input.record.scope;
  const eligibilityReason = baseEligibility({
    ...input,
    effectiveScope,
  });
  const contentEvent = [...input.record.history].reverse().find(
    entry => entry.event.type === "memory_created" || entry.event.type === "memory_revised",
  );
  if (!contentEvent) throw new Error("memory_content_event_missing");
  return {
    memoryId: input.record.memoryId,
    contentEventId: contentEvent.eventId,
    title: overlay?.title ?? null,
    content: input.record.content,
    scope: structuredClone(effectiveScope),
    visibility: structuredClone(input.record.visibility),
    lifecycle: input.record.lifecycle,
    evidence: structuredClone(input.record.evidence),
    approvalState,
    sourceBasis,
    contentClass: overlay?.contentClass ?? "standard",
    tags: [...(overlay?.tags ?? [])],
    importance: overlay?.importance ?? 1,
    sealState: overlay?.sealState ?? "unsealed",
    expiresAt: overlay?.expiresAt ?? null,
    retrievalOverride: overlay?.retrievalOverride ?? null,
    entityIdentity: activeMoteEntityIdentity(
      overlay?.entityIdentity,
      contentEvent.eventId,
    ),
    trustRank: moteMemoryTrustRank({ approvalState, sourceBasis }),
    eligible: eligibilityReason === "eligible",
    eligibilityReason,
    ...(input.record.supersededByMemoryId === undefined
      ? {}
      : { supersededByMemoryId: input.record.supersededByMemoryId }),
  };
}

function applyConflictResolution(
  records: readonly MoteMemoryViewItem[],
): readonly MoteMemoryViewItem[] {
  const eligible = records.filter((record) => record.eligible);
  const groups = new Map<string, MoteMemoryViewItem[]>();

  for (const record of eligible) {
    const title = record.title?.trim().toLocaleLowerCase("en-US");
    if (title === undefined || title.length === 0) continue;
    const key = `${scopeNamespace(record.scope)}\u0000${title}`;
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }

  const rejected = new Map<string, "conflict" | "outranked">();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const topRank = Math.max(...group.map((record) => record.trustRank));
    const leaders = group.filter((record) => record.trustRank === topRank);

    if (leaders.length > 1) {
      for (const record of group) rejected.set(record.memoryId, "conflict");
      continue;
    }
    const leader = leaders[0]!;
    for (const record of group) {
      if (record.memoryId !== leader.memoryId) {
        rejected.set(record.memoryId, "outranked");
      }
    }
  }

  return records.map((record) => {
    const reason = rejected.get(record.memoryId);
    if (reason === undefined) return record;
    return {
      ...record,
      eligible: false,
      eligibilityReason: reason,
    };
  });
}

export function buildMoteMemoryView(input: {
  readonly memory: FoldedMoteMemoryState;
  readonly governance: FoldedMoteMemoryGovernance;
  readonly activeScopes?: readonly MoteMemoryActiveScope[];
  readonly agentId: string;
  readonly nowIso: string;
}): MoteMemoryView {
  if (input.agentId.trim().length === 0) {
    throw new Error("mote_memory_view_agent_invalid");
  }
  if (!Number.isFinite(Date.parse(input.nowIso))) {
    throw new Error("mote_memory_view_time_invalid");
  }

  const initial = input.memory.records.map((record) =>
    viewItem({
      record,
      overlay: input.governance.overlays.get(record.memoryId),
      activeScopes: input.activeScopes ?? [],
      agentId: input.agentId,
      nowIso: input.nowIso,
    }),
  );
  const records = applyConflictResolution(initial);
  return {
    records,
    retrievable: records.filter((record) => record.eligible),
    excluded: records
      .filter((record) => !record.eligible)
      .map((record) => ({
        memoryId: record.memoryId,
        reason: record.eligibilityReason,
      })),
  };
}
