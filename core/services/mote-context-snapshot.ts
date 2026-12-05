import type { MoteInterestEntry } from "../domain/interest.js";
import type { MoteMemoryActiveScope } from "../domain/memory-ledger.js";
export type { MoteInterestEntry, MoteInterestOrigin } from "../domain/interest.js";

export type MoteContextScope =
  | { readonly kind: "global" }
  | { readonly kind: "project"; readonly id?: string }
  | { readonly kind: "session"; readonly id?: string }
  | { readonly kind: "domain"; readonly id: string };

export interface MoteMemoryEntry {
  readonly contentEventId?: string;
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly scope: MoteContextScope;
  readonly confidence: string;
  readonly sourcePointer: string | null;
}

export interface MotePriorEntry {
  readonly key: string;
  readonly version: number;
  readonly body: string;
}

export interface MoteFragmentEntry {
  readonly id: string;
  readonly body: string;
}

import type { MoteCurrentTemporalMetadata } from "../domain/current-state.js";

export interface MoteCurrentEntry {
  readonly id: string;
  readonly value: string;
  readonly validFrom: string;
  readonly validUntil: string | null;
  readonly sourceMessageId: string | null;
  readonly sourceTurnId: string | null;
  readonly supersedes: string | null;
  readonly revision?: number;
  readonly temporalMetadata?: MoteCurrentTemporalMetadata | null;
}

export interface MoteMemorySelectionAudit {
  readonly id: string;
  readonly why: string;
  readonly scope: MoteContextScope;
  readonly score: number;
  readonly sourcePointer: string | null;
}

export interface MoteMemoryContext {
  readonly priors: readonly MotePriorEntry[];
  readonly fragments: readonly MoteFragmentEntry[];
  readonly memories: readonly MoteMemoryEntry[];
  readonly audit?: {
    readonly selected: readonly MoteMemorySelectionAudit[];
  };
}

export interface MoteMemoryContextReader {
  read(
    query: string,
    nowIso: string,
    activeScopes?: readonly MoteMemoryActiveScope[],
  ): MoteMemoryContext | null | Promise<MoteMemoryContext | null>;
}

export interface MoteCurrentContextReader {
  read(nowIso: string): readonly MoteCurrentEntry[];
}

export interface MoteInterestContextReader {
  read(): readonly MoteInterestEntry[];
}

export interface MoteContextSnapshot {
  readonly schemaVersion: 1;
  readonly query: string;
  readonly asOf: string;
  readonly memory: {
    readonly status: "ok" | "unavailable" | "degraded";
    readonly priors: readonly MotePriorEntry[];
    readonly fragments: readonly MoteFragmentEntry[];
    readonly memories: readonly MoteMemoryEntry[];
    readonly audit: {
      readonly selected: readonly MoteMemorySelectionAudit[];
    };
  };
  readonly current: {
    readonly status: "ok" | "unavailable" | "degraded";
    readonly records: readonly MoteCurrentEntry[];
  };
  readonly interests: {
    readonly status: "ok" | "unavailable" | "degraded";
    readonly records: readonly MoteInterestEntry[];
  };
}

export interface MoteContextSources {
  readonly memory?: MoteMemoryContextReader;
  readonly current?: MoteCurrentContextReader;
  readonly interests?: MoteInterestContextReader;
}

export interface ReadMoteContextInput {
  readonly query: string;
  readonly nowIso: string;
  readonly activeScopes?: readonly MoteMemoryActiveScope[];
  readonly maxInterests?: number;
}

function boundedQuery(value: string): string {
  const query = value.trim();
  if (query.length === 0 || query.length > 4000) {
    throw new Error("mote_context_query_invalid");
  }
  return query;
}

function canonicalNow(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_context_time_invalid");
  return new Date(ms).toISOString();
}

export async function readMoteContext(
  input: ReadMoteContextInput,
  sources: MoteContextSources,
): Promise<MoteContextSnapshot> {
  const query = boundedQuery(input.query);
  const asOf = canonicalNow(input.nowIso);
  const maxInterests = input.maxInterests ?? 8;
  if (!Number.isSafeInteger(maxInterests) || maxInterests < 0 || maxInterests > 64) {
    throw new Error("mote_context_interest_limit_invalid");
  }

  let memory: MoteMemoryContext | null = null;
  let memoryStatus: MoteContextSnapshot["memory"]["status"] =
    sources.memory === undefined ? "unavailable" : "ok";
  if (sources.memory !== undefined) {
    try {
      memory = await sources.memory.read(
        query,
        asOf,
        input.activeScopes ?? [],
      );
      if (memory === null) memoryStatus = "degraded";
    } catch {
      memoryStatus = "degraded";
      memory = null;
    }
  }

  let current: readonly MoteCurrentEntry[] = [];
  let currentStatus: MoteContextSnapshot["current"]["status"] =
    sources.current === undefined ? "unavailable" : "ok";
  if (sources.current !== undefined) {
    try {
      current = sources.current.read(asOf);
    } catch {
      currentStatus = "degraded";
      current = [];
    }
  }

  let interests: readonly MoteInterestEntry[] = [];
  let interestStatus: MoteContextSnapshot["interests"]["status"] =
    sources.interests === undefined ? "unavailable" : "ok";
  if (sources.interests !== undefined) {
    try {
      interests = sources.interests.read();
    } catch {
      interestStatus = "degraded";
      interests = [];
    }
  }

  return {
    schemaVersion: 1,
    query,
    asOf,
    memory: {
      status: memoryStatus,
      priors: memory?.priors.map((entry) => ({ ...entry })) ?? [],
      fragments: memory?.fragments.map((entry) => ({ ...entry })) ?? [],
      memories: memory?.memories.map((entry) => ({ ...entry, scope: { ...entry.scope } })) ?? [],
      audit: {
        selected: memory?.audit?.selected.map((entry) => ({
          ...entry,
          scope: { ...entry.scope },
        })) ?? [],
      },
    },
    current: {
      status: currentStatus,
      records: current.slice(-8).map((entry) => ({ ...entry })),
    },
    interests: {
      status: interestStatus,
      records: interests
        .filter((entry) => entry.status === "active")
        .slice(0, maxInterests)
        .map((entry) => ({
          ...entry,
          origin: { ...entry.origin },
          sourceRefs: entry.sourceRefs.slice(-4),
          noteRefs: entry.noteRefs.slice(-4),
        })),
    },
  };
}
