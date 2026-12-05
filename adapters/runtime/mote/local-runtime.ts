import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { SqliteMoteInterestStore } from "../../interests/sqlite/mote-interest-store.js";
import { SqliteMoteEpisodeStore } from "../../episodes/sqlite/mote-episode-store.js";
import { SqliteMoteEpisodeProductionStore } from "../../episodes/sqlite/mote-episode-production-store.js";
import { SqliteMoteContinuityStore } from "../../continuity/sqlite/mote-continuity-store.js";
import { SqliteMoteEvidenceStore } from "../../evidence/sqlite/mote-evidence-store.js";
import { SqliteMoteMemoryMaintenanceStore } from "../../memory/sqlite/mote-memory-maintenance-store.js";
import { SqliteMoteCurrentStore } from "../../current/sqlite/mote-current-store.js";
import { SqliteMoteMemoryStore } from "../../memory/sqlite/mote-memory-store.js";
import { loadMotePromptSetFromPersona } from "../../persona/filesystem-mote-prompt-set.js";
import type { MoteReadingNote } from "../../../core/domain/interest.js";
import {
  buildAgentActivityIdentity,
  type AgentActivityScope,
} from "../../../core/domain/agent-activity.js";
import type { MoteMemoryActiveScope } from "../../../core/domain/memory-ledger.js";
import {
  createLexicalMoteMemorySelector,
  createMoteMemoryContextReaderFromState,
  type MoteMemoryCandidateSelector,
} from "../../../core/services/memory-context-reader.js";
import {
  buildMoteTurnEnvelope,
  type BuildMoteTurnInput,
  type MoteReadingContextReader,
  type MoteTurnEnvelope,
} from "../../../core/services/mote-core.js";
import type {
  MoteContextScope,
  MoteInterestContextReader,
} from "../../../core/services/mote-context-snapshot.js";
import { createMoteEpisodeContextReader } from "../../../core/services/episode-context.js";
import {
  projectMoteEpisode,
  type MoteEpisodeProjectionInput,
  type MoteEpisodeProjectionResult,
} from "../../../core/services/episode-projection.js";
import { createMoteContinuityContextReader } from "../../../core/services/continuity-context.js";
import {
  MoteMemoryMaintenance,
  type MoteMemoryDecisionProvider,
} from "../../../core/services/memory-maintenance.js";
import { MoteEpisodeProduction } from "../../../core/services/episode-production.js";
import { readMoteHistory, type MoteHistoryQuery, type MoteHistoryResult } from "../../../core/services/history-reader.js";

export interface MoteLocalRuntimeOptions {
  readonly memoryDbPath: string;
  readonly currentDbPath: string;
  readonly interestDbPath?: string;
  readonly episodeDbPath?: string;
  readonly episodeProductionDbPath?: string;
  readonly continuityDbPath?: string;
  readonly evidenceDbPath?: string;
  readonly memoryMaintenanceDbPath?: string;
  readonly personaRoot: string;
  readonly agentId: string;
  readonly memorySelector?: MoteMemoryCandidateSelector;
  readonly memoryDecision?: MoteMemoryDecisionProvider;
  readonly memoryPolicyId?: string;
  readonly episodeDecision?: MoteMemoryDecisionProvider;
  readonly reconcileMemory?: boolean;
  readonly reconcileEpisode?: boolean;
  readonly interests?: MoteInterestContextReader;
  readonly readings?: MoteReadingContextReader;
}

export class MoteLocalRuntime {
  readonly memoryStore: SqliteMoteMemoryStore;
  readonly currentStore: SqliteMoteCurrentStore;
  readonly interestStore: SqliteMoteInterestStore | null;
  readonly episodeStore: SqliteMoteEpisodeStore | null;
  readonly episodeProduction: MoteEpisodeProduction | null;
  readonly continuityStore: SqliteMoteContinuityStore | null;
  readonly evidenceStore: SqliteMoteEvidenceStore | null;
  readonly memoryMaintenance: MoteMemoryMaintenance | null;
  private readonly options: MoteLocalRuntimeOptions;

  constructor(options: MoteLocalRuntimeOptions) {
    this.options = options;
    mkdirSync(dirname(options.memoryDbPath), { recursive: true });
    mkdirSync(dirname(options.currentDbPath), { recursive: true });
    if (options.interestDbPath !== undefined) {
      mkdirSync(dirname(options.interestDbPath), { recursive: true });
    }
    if (options.episodeDbPath !== undefined) {
      mkdirSync(dirname(options.episodeDbPath), { recursive: true });
    }
    if (options.episodeProductionDbPath !== undefined) {
      mkdirSync(dirname(options.episodeProductionDbPath), { recursive: true });
    }
    if (options.continuityDbPath !== undefined) {
      mkdirSync(dirname(options.continuityDbPath), { recursive: true });
    }
    if (options.evidenceDbPath !== undefined) {
      mkdirSync(dirname(options.evidenceDbPath), { recursive: true });
    }
    if (options.memoryMaintenanceDbPath !== undefined) {
      mkdirSync(dirname(options.memoryMaintenanceDbPath), { recursive: true });
    }

    this.memoryStore = new SqliteMoteMemoryStore(options.memoryDbPath);

    let currentStore: SqliteMoteCurrentStore | undefined;
    let interestStore: SqliteMoteInterestStore | undefined;
    let episodeStore: SqliteMoteEpisodeStore | undefined;
    let episodeProductionStore: SqliteMoteEpisodeProductionStore | undefined;
    let episodeProduction: MoteEpisodeProduction | undefined;
    let continuityStore: SqliteMoteContinuityStore | undefined;
    let evidenceStore: SqliteMoteEvidenceStore | undefined;
    let memoryMaintenanceStore: SqliteMoteMemoryMaintenanceStore | undefined;
    let memoryMaintenance: MoteMemoryMaintenance | undefined;
    try {
      currentStore = new SqliteMoteCurrentStore(options.currentDbPath);
      this.currentStore = currentStore;
      interestStore = options.interestDbPath === undefined
        ? undefined
        : new SqliteMoteInterestStore(options.interestDbPath);
      this.interestStore = interestStore ?? null;
      episodeStore = options.episodeDbPath === undefined
        ? undefined
        : new SqliteMoteEpisodeStore(options.episodeDbPath);
      this.episodeStore = episodeStore ?? null;
      continuityStore = options.continuityDbPath === undefined
        ? undefined
        : new SqliteMoteContinuityStore(options.continuityDbPath);
      this.continuityStore = continuityStore ?? null;
      evidenceStore = options.evidenceDbPath === undefined
        ? undefined
        : new SqliteMoteEvidenceStore(options.evidenceDbPath);
      this.evidenceStore = evidenceStore ?? null;
      if (episodeStore !== undefined && evidenceStore !== undefined && options.episodeProductionDbPath !== undefined) {
        episodeProductionStore = new SqliteMoteEpisodeProductionStore(options.episodeProductionDbPath);
        episodeProduction = new MoteEpisodeProduction({
          evidence: evidenceStore,
          qualifier: evidenceStore,
          episodes: episodeStore,
          store: episodeProductionStore,
          modelIdentity: options.agentId,
          ...(options.episodeDecision === undefined ? {} : { provider: options.episodeDecision }),
        });
        if (options.reconcileEpisode !== false) episodeProduction.reconcile();
      }
      this.episodeProduction = episodeProduction ?? null;
      if (evidenceStore !== undefined && options.memoryMaintenanceDbPath !== undefined) {
        memoryMaintenanceStore = new SqliteMoteMemoryMaintenanceStore(options.memoryMaintenanceDbPath);
        memoryMaintenance = new MoteMemoryMaintenance({
          evidence: evidenceStore,
          memory: this.memoryStore,
          store: memoryMaintenanceStore,
          agentId: options.agentId,
          ...(options.memoryPolicyId === undefined ? {} : { policyId: options.memoryPolicyId }),
          ...(options.memoryDecision === undefined ? {} : { provider: options.memoryDecision }),
        });
        if (options.reconcileMemory !== false) memoryMaintenance.reconcile();
      }
      this.memoryMaintenance = memoryMaintenance ?? null;
    } catch (error) {
      try {
        memoryMaintenanceStore?.close();
      } catch {}
      try {
        episodeProductionStore?.close();
      } catch {}
      try {
        continuityStore?.close();
      } catch {}
      try {
        evidenceStore?.close();
      } catch {}
      try {
        episodeStore?.close();
      } catch {}
      try {
        interestStore?.close();
      } catch {}
      try {
        currentStore?.close();
      } finally {
        this.memoryStore.close();
      }
      throw error;
    }
  }

  proposeMemory(text: string):
    | { readonly memoryId: string; readonly status: "pending" }
    | { readonly memoryId: string; readonly status: "duplicate" }
    | {
        readonly memoryIds: readonly string[];
        readonly status: "owner_review";
        readonly reason: string;
      } {
    const content = text.trim();
    if (!content || content.length > 2000) {
      throw new Error("mote_proposal_text_invalid");
    }
    const memoryId = randomUUID();
    const occurredAt = new Date().toISOString();
    const outcome = this.memoryStore.appendNewMemoryGuarded(
      {
        schemaVersion: 1,
        eventId: randomUUID(),
        occurredAt,
        event: {
          type: "memory_created",
          memoryId,
          content,
          scope: { kind: "global" },
          visibility: { kind: "shared" },
          evidence: {
            kind: "agent_inference",
            agentId: this.options.agentId,
          },
        },
      },
      [],
      occurredAt,
    );

    if (outcome.status === "rejected") {
      throw new Error("mote_proposal_rejected");
    }
    if (outcome.status === "duplicate") {
      return { memoryId: outcome.memoryId, status: "duplicate" };
    }
    if (outcome.status === "owner_review") {
      return {
        memoryIds: outcome.memoryIds,
        status: "owner_review",
        reason: outcome.reason,
      };
    }
    return { memoryId, status: "pending" };
  }

  recordEpisodeProjection(
    input: Omit<MoteEpisodeProjectionInput, "modelIdentity">,
  ): MoteEpisodeProjectionResult {
    if (this.episodeStore === null) {
      throw new Error("mote_episode_store_unavailable");
    }
    if (this.evidenceStore === null) {
      throw new Error("mote_episode_source_qualifier_unavailable");
    }
    return projectMoteEpisode(this.episodeStore, {
      ...input,
      modelIdentity: this.options.agentId,
      sourceQualifier: this.evidenceStore,
    });
  }

  readHistory(query: MoteHistoryQuery): MoteHistoryResult {
    if (this.evidenceStore === null) throw new Error("mote_history_unavailable");
    return readMoteHistory(this.evidenceStore, query);
  }

  recordContextActivity(input: {
    readonly source: string;
    readonly conversationId: string;
    readonly externalTurnKey: string;
    readonly jobId?: string;
    readonly activeScopes: readonly MoteMemoryActiveScope[];
    readonly envelope: MoteTurnEnvelope;
    readonly occurredAt: string;
  }): void {
    if (this.continuityStore === null) return;

    const scopes: readonly AgentActivityScope[] =
      input.activeScopes.length === 0
        ? [{ kind: "global" }]
        : input.activeScopes.map((scope) =>
            scope.kind === "project"
              ? { kind: "project", id: scope.id }
              : { kind: "domain", id: scope.id }
          );

    const matches = (
      candidate: MoteContextScope,
      scope: AgentActivityScope,
    ): boolean => {
      if (candidate.kind === "global") return true;
      if (candidate.kind === "session" || scope.kind === "global") {
        return false;
      }
      return candidate.kind === scope.kind && candidate.id === scope.id;
    };

    for (const scope of scopes) {
      const scopeKey =
        scope.kind === "global" ? "global" : scope.kind + ":" + scope.id;
      const identity = buildAgentActivityIdentity({
        agentId: this.options.agentId,
        source: input.source,
        conversationId: input.conversationId,
        externalTurnKey: input.externalTurnKey + "|scope=" + scopeKey,
        jobId: input.jobId ?? "context",
      });
      const memoryRefs = input.envelope.context.memory.memories
        .filter((entry) => matches(entry.scope, scope))
        .map((entry) => ({
          kind: "memory" as const,
          id: entry.id,
        }));
      const episodeRefs =
        input.envelope.timelineContext.value?.episodes
          .filter((entry) => matches(entry.scope, scope))
          .map((entry) => ({
            kind: "episode" as const,
            id: entry.id,
            versionHash: entry.sourceHash,
          })) ?? [];

      const outcome = this.continuityStore.appendActivity({
        schemaVersion: 1,
        identity,
        occurredAt: input.occurredAt,
        kind: "recall",
        scope,
        note: "Mote assembled bounded context for this client turn.",
        continuation: null,
        delivery: {
          kind: "no_send",
          reason: "context_only",
          text: null,
        },
        contextRefs: [...memoryRefs, ...episodeRefs],
        operationRefs: [],
      });
      if (outcome.status === "rejected") {
        throw new Error(outcome.reason);
      }
    }
  }

  async buildTurn(input: BuildMoteTurnInput): Promise<MoteTurnEnvelope> {
    const prompts = loadMotePromptSetFromPersona(this.options.personaRoot);
    const memory = createMoteMemoryContextReaderFromState({
      state: this.memoryStore,
      agentId: this.options.agentId,
      selector:
        this.options.memorySelector ??
        createLexicalMoteMemorySelector(),
    });

    const interestReader =
      this.options.interests ??
      (this.interestStore === null
        ? undefined
        : { read: () => this.interestStore!.readInterests() });
    const readingReader =
      this.options.readings ??
      (this.interestStore === null
        ? undefined
        : { read: () => this.interestStore!.readNotes() });

    return buildMoteTurnEnvelope(
      input,
      {
        prompts,
        context: {
          memory,
          current: this.currentStore,
          ...(interestReader === undefined
            ? {}
            : { interests: interestReader }),
        },
        ...(readingReader === undefined
          ? {}
          : { readings: readingReader }),
        ...(this.episodeStore === null
          ? {}
          : {
              timeline: createMoteEpisodeContextReader({
                readRecords: () => this.episodeStore!.readAll(),
              }),
            }),
        ...(this.continuityStore === null
          ? {}
          : {
              continuity: createMoteContinuityContextReader({
                readActivities: () =>
                  this.continuityStore!.readActivities({ limit: 64 }),
                readJournals: () =>
                  this.continuityStore!.readLatestJournals(31),
              }),
            }),
      },
    );
  }

  close(): void {
    let firstError: unknown;
    try {
      this.currentStore.close();
    } catch (error) {
      firstError = error;
    }
    try {
      this.interestStore?.close();
    } catch (error) {
      firstError ??= error;
    }
    try {
      this.episodeProduction?.close();
    } catch (error) {
      firstError ??= error;
    }
    try {
      this.episodeStore?.close();
    } catch (error) {
      firstError ??= error;
    }
    try {
      this.continuityStore?.close();
    } catch (error) {
      firstError ??= error;
    }
    try {
      this.memoryMaintenance?.close();
    } catch (error) {
      firstError ??= error;
    }
    try {
      this.evidenceStore?.close();
    } catch (error) {
      firstError ??= error;
    }
    try {
      this.memoryStore.close();
    } catch (error) {
      firstError ??= error;
    }
    if (firstError !== undefined) throw firstError;
  }
}

export function createStaticMoteReadingReader(
  notes: readonly MoteReadingNote[],
): MoteReadingContextReader {
  const snapshot = structuredClone(notes);
  return {
    read(): readonly MoteReadingNote[] {
      return structuredClone(snapshot);
    },
  };
}
