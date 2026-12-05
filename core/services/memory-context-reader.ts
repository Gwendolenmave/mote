import {
  hasMoteEntityAlias,
  moteEntityScopeKey,
  normalizeMoteEntityAlias,
} from "../domain/memory-entity-identity.js";
import {
  foldMoteMemoryEvents,
  type FoldedMoteMemoryState,
  type MoteMemoryActiveScope,
  type MoteMemoryEvidence,
  type MoteMemoryScope,
} from "../domain/memory-ledger.js";
import {
  foldMoteMemoryGovernance,
  type FoldedMoteMemoryGovernance,
  type MotePriorCurrent,
} from "../domain/memory-governance.js";
import type {
  MoteMemoryStateReader,
  MoteMemoryStateSnapshot,
} from "../ports/memory-state.js";
export type {
  MoteMemoryStateReader,
  MoteMemoryStateSnapshot,
} from "../ports/memory-state.js";
import type {
  MoteContextScope,
  MoteMemoryContext,
  MoteMemoryContextReader,
  MoteMemorySelectionAudit,
} from "./mote-context-snapshot.js";
import {
  buildMoteMemoryView,
  type MoteMemoryViewItem,
} from "./memory-view.js";
import { buildMoteMemoryVectorSource } from "./memory-vector-source.js";

export interface MoteMemorySelection {
  readonly memoryId: string;
  readonly score: number;
  readonly why: string;
}

export interface MoteMemoryCandidateSelector {
  select(input: {
    readonly query: string;
    readonly candidates: readonly MoteMemoryViewItem[];
    readonly limit: number;
    readonly sourceDigest?: string;
  }): readonly MoteMemorySelection[] | Promise<readonly MoteMemorySelection[]>;
}

export interface MoteMemoryContextBudget {
  readonly maxMemories: number;
  readonly maxPriors: number;
  readonly maxTotalChars: number;
}

export const DEFAULT_MOTE_MEMORY_CONTEXT_BUDGET: MoteMemoryContextBudget =
  Object.freeze({
    maxMemories: 5,
    maxPriors: 8,
    maxTotalChars: 12_000,
  });

function contextScope(scope: MoteMemoryScope): MoteContextScope {
  switch (scope.kind) {
    case "global":
      return { kind: "global" };
    case "project":
      return {
        kind: "project",
        ...(scope.id === undefined ? {} : { id: scope.id }),
      };
    case "session":
      return {
        kind: "session",
        ...(scope.id === undefined ? {} : { id: scope.id }),
      };
    case "domain":
      return { kind: "domain", id: scope.id };
  }
}

function confidence(evidence: MoteMemoryEvidence): string {
  switch (evidence.kind) {
    case "owner_statement":
      return "owner_statement";
    case "owner_confirmation":
      return "owner_confirmation";
    case "agent_inference":
      return evidence.confidence === undefined
        ? "agent_inference"
        : `agent_inference:${evidence.confidence.toFixed(3)}`;
    case "agent_dialogue":
      return "agent_dialogue";
    case "imported":
      return evidence.confidence === undefined
        ? "imported"
        : `imported:${evidence.confidence.toFixed(3)}`;
  }
}

function sourcePointer(evidence: MoteMemoryEvidence): string | null {
  switch (evidence.kind) {
    case "owner_statement":
    case "owner_confirmation":
    case "agent_dialogue":
    case "imported": {
      const source = evidence.source;
      switch (source.kind) {
        case "conversation_message":
          return `conversation:${source.conversationId}/message:${source.messageId}`;
        case "manual_entry":
          return `manual:${source.entryId}`;
        case "imported_record":
          return `import:${source.source}/record:${source.recordId}`;
      }
    }
    case "agent_inference":
      return evidence.derivedFrom?.[0] === undefined
        ? null
        : sourcePointer({
            kind: "agent_dialogue",
            agentId: evidence.agentId,
            source: evidence.derivedFrom[0],
          });
  }
}

function activePriors(
  governance: FoldedMoteMemoryGovernance,
  nowIso: string,
  maxPriors: number,
): readonly MotePriorCurrent[] {
  const nowMs = Date.parse(nowIso);
  return [...governance.priors.values()]
    .filter((prior) => {
      if (prior.expiresAt === null) return true;
      const expiry = Date.parse(prior.expiresAt);
      return Number.isFinite(expiry) && expiry > nowMs;
    })
    .slice(0, maxPriors);
}

function validateBudget(value: MoteMemoryContextBudget): void {
  for (const [name, amount] of Object.entries(value)) {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new Error(`mote_memory_context_budget_invalid:${name}`);
    }
  }
}

const segmenter = new Intl.Segmenter("zh", { granularity: "word" });

function lexicalTokens(value: string): Set<string> {
  const normalized = value.normalize("NFKC").toLowerCase();
  return new Set(Array.from(segmenter.segment(normalized))
    .filter(part => part.isWordLike)
    .map(part => part.segment));
}

function entityAliasExpansion(
  query: string,
  candidates: readonly MoteMemoryViewItem[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const owners = new Map<string, Set<string>>();

  for (const candidate of candidates) {
    const scopeKey = moteEntityScopeKey(candidate.scope);
    const identity = candidate.entityIdentity;
    if (scopeKey === null || identity === null) continue;
    for (const alias of identity.aliases) {
      const key = scopeKey + "\u0000" + normalizeMoteEntityAlias(alias);
      const ids = owners.get(key) ?? new Set<string>();
      ids.add(candidate.memoryId);
      owners.set(key, ids);
    }
  }

  const expansion = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const scopeKey = moteEntityScopeKey(candidate.scope);
    const identity = candidate.entityIdentity;
    if (scopeKey === null || identity === null) continue;

    const matchedAliases = identity.aliases.filter((alias) =>
      hasMoteEntityAlias(query, alias)
    );
    if (matchedAliases.length === 0) continue;

    const everyMatchedAliasIsUnambiguous = matchedAliases.every((alias) => {
      const key = scopeKey + "\u0000" + normalizeMoteEntityAlias(alias);
      return owners.get(key)?.size === 1;
    });
    if (!everyMatchedAliasIsUnambiguous) continue;

    const tokens = expansion.get(scopeKey) ?? new Set<string>();
    for (const alias of identity.aliases) {
      const key = scopeKey + "\u0000" + normalizeMoteEntityAlias(alias);
      if (owners.get(key)?.size !== 1) continue;
      for (const token of lexicalTokens(alias)) tokens.add(token);
    }
    expansion.set(scopeKey, tokens);
  }

  return expansion;
}

export function createLexicalMoteMemorySelector(): MoteMemoryCandidateSelector {
  return {
    select({ query, candidates, limit }): readonly MoteMemorySelection[] {
      const directQueryTokens = lexicalTokens(query);
      if (directQueryTokens.size === 0 || limit <= 0) return [];

      const aliasExpansion = entityAliasExpansion(query, candidates);

      return candidates
        .map((candidate) => {
          const scopeKey = moteEntityScopeKey(candidate.scope);
          const expandedTokens =
            scopeKey === null ? undefined : aliasExpansion.get(scopeKey);
          const queryTokens = new Set(directQueryTokens);
          for (const token of expandedTokens ?? []) queryTokens.add(token);

          const bodyTokens = lexicalTokens(
            [
              candidate.title ?? "",
              candidate.content,
              ...candidate.tags,
              ...(candidate.entityIdentity?.aliases ?? []),
            ].join(" "),
          );
          let overlap = 0;
          let directOverlap = 0;
          for (const token of queryTokens) {
            if (bodyTokens.has(token)) overlap += 1;
          }
          for (const token of directQueryTokens) {
            if (bodyTokens.has(token)) directOverlap += 1;
          }
          const score = overlap / queryTokens.size;
          return {
            memoryId: candidate.memoryId,
            score,
            why:
              overlap === 0
                ? "no_lexical_overlap"
                : directOverlap > 0
                  ? "lexical_overlap"
                  : "entity_alias_association",
          };
        })
        .filter((entry) => entry.score > 0)
        .sort(
          (left, right) =>
            right.score - left.score ||
            left.memoryId.localeCompare(right.memoryId),
        )
        .slice(0, limit);
    },
  };
}

export function createMoteMemoryContextReader(input: {
  readonly memory: () => FoldedMoteMemoryState;
  readonly governance: () => FoldedMoteMemoryGovernance;
  readonly agentId: string;
  readonly selector: MoteMemoryCandidateSelector;
  readonly budget?: MoteMemoryContextBudget;
}): MoteMemoryContextReader {
  const budget = input.budget ?? DEFAULT_MOTE_MEMORY_CONTEXT_BUDGET;
  validateBudget(budget);

  return {
    async read(
      query: string,
      nowIso: string,
      activeScopes: readonly MoteMemoryActiveScope[] = [],
    ): Promise<MoteMemoryContext> {
      const memory = input.memory();
      const governance = input.governance();
      const view = buildMoteMemoryView({
        memory,
        governance,
        activeScopes,
        agentId: input.agentId,
        nowIso,
      });

      const sourceDigest = buildMoteMemoryVectorSource({
        memory,
        governance,
      }).sourceDigest;
      const selections = await input.selector.select({
        query,
        candidates: view.retrievable,
        limit: budget.maxMemories,
        sourceDigest,
      });

      const candidates = new Map(
        view.retrievable.map((record) => [record.memoryId, record]),
      );
      const seen = new Set<string>();
      const selected: MoteMemoryViewItem[] = [];
      const selectionById = new Map<string, MoteMemorySelection>();
      for (const selection of selections) {
        if (seen.has(selection.memoryId)) {
          throw new Error("mote_memory_selector_duplicate_id");
        }
        if (!Number.isFinite(selection.score)) {
          throw new Error("mote_memory_selector_score_invalid");
        }
        if (
          selection.why.trim().length === 0 ||
          Array.from(selection.why).length > 512
        ) {
          throw new Error("mote_memory_selector_reason_invalid");
        }
        seen.add(selection.memoryId);
        const candidate = candidates.get(selection.memoryId);
        if (candidate === undefined) {
          throw new Error("mote_memory_selector_unknown_id");
        }
        selected.push(candidate);
        selectionById.set(selection.memoryId, selection);
        if (selected.length >= budget.maxMemories) break;
      }

      const priors = activePriors(
        governance,
        nowIso,
        budget.maxPriors,
      );

      let remainingChars = budget.maxTotalChars;
      const admittedPriors: MoteMemoryContext["priors"][number][] = [];
      for (const prior of priors) {
        const cost = prior.body.length;
        if (cost > remainingChars) continue;
        admittedPriors.push({
          key: prior.key,
          version: prior.version,
          body: prior.body,
        });
        remainingChars -= cost;
      }

      const admittedMemories: MoteMemoryContext["memories"][number][] = [];
      const selectedAudit: MoteMemorySelectionAudit[] = [];
      for (const record of selected) {
        const title = record.title ?? record.memoryId;
        const cost = title.length + record.content.length;
        if (cost > remainingChars) continue;

        const pointer = sourcePointer(record.evidence);
        const scope = contextScope(record.scope);
        const selection = selectionById.get(record.memoryId);
        if (selection === undefined) {
          throw new Error("mote_memory_selection_audit_missing");
        }

        admittedMemories.push({
          id: record.memoryId,
          contentEventId: record.contentEventId,
          title,
          body: record.content,
          scope,
          confidence: confidence(record.evidence),
          sourcePointer: pointer,
        });
        selectedAudit.push({
          id: record.memoryId,
          why: selection.why.trim(),
          scope: { ...scope },
          score: Number(selection.score.toFixed(3)),
          sourcePointer: pointer,
        });
        remainingChars -= cost;
      }

      return {
        priors: admittedPriors,
        fragments: [],
        memories: admittedMemories,
        audit: {
          selected: selectedAudit,
        },
      };
    },
  };
}

/**
 * Persistent-state entry point. One snapshot reader supplies both canonical
 * content events and governance events so callers can preserve a consistent
 * read boundary. Folding remains deterministic and disposable.
 */
export function createMoteMemoryContextReaderFromState(input: {
  readonly state: MoteMemoryStateReader;
  readonly agentId: string;
  readonly selector: MoteMemoryCandidateSelector;
  readonly budget?: MoteMemoryContextBudget;
}): MoteMemoryContextReader {
  const budget = input.budget ?? DEFAULT_MOTE_MEMORY_CONTEXT_BUDGET;
  validateBudget(budget);

  return {
    async read(
      query: string,
      nowIso: string,
      activeScopes: readonly MoteMemoryActiveScope[] = [],
    ): Promise<MoteMemoryContext> {
      const snapshot = await input.state.read();
      const memory = foldMoteMemoryEvents(snapshot.memoryEvents);
      const governance = foldMoteMemoryGovernance(snapshot.governanceEvents);
      const delegate = createMoteMemoryContextReader({
        memory: () => memory,
        governance: () => governance,
        agentId: input.agentId,
        selector: input.selector,
        budget,
      });
      const result = await delegate.read(query, nowIso, activeScopes);
      if (result === null) {
        throw new Error("mote_memory_context_reader_unexpected_null");
      }
      return result;
    },
  };
}

