import { createHash } from "node:crypto";
import { resolve } from "node:path";

import { MoteExplorer, type MoteGenesisContext } from "../../discovery/explorer.js";
import { SearxngMoteWorldSearch } from "../../discovery/searxng-search.js";
import { MoteWallClockScheduler, type MoteSchedulerDecisionPort } from "../../scheduler/mote-wall-clock-scheduler.js";
import { MoteLocalRuntime } from "./local-runtime.js";
import type { MoteMemoryDecisionProvider } from "../../../core/services/memory-maintenance.js";
import { MoteGeneralWake } from "../../../core/services/general-wake.js";
import { MoteDurableDelivery } from "../../delivery/mote-durable-delivery.js";
import { SqliteMoteDeliveryStore } from "../../delivery/sqlite/mote-delivery-store.js";
import { SqliteMoteGeneralWakeStore } from "../../wake/sqlite/mote-general-wake-store.js";
import { SqliteMoteJournalProductionStore } from "../../continuity/sqlite/mote-journal-production-store.js";
import type { MoteDeliveryPort } from "../../../core/ports/delivery.js";
import { MoteJournalProduction } from "../../../core/services/journal-production.js";
import { MoteContinuityProjection } from "../../../core/services/continuity-projection.js";
import type { MoteLearningReflectionProvider } from "../../../core/services/learning-reflection.js";
import { runMoteWorkLearningReflection } from "../../learning/work-learning-lane.js";

export interface MoteRuntimeAutonomy {
  readonly memory: boolean;
  readonly episode: boolean;
  readonly agora: boolean;
  readonly generalWake: boolean;
  readonly delivery: boolean;
  readonly journal?: boolean;
  readonly continuity?: boolean;
  readonly learning?: boolean;
}

export interface MoteRuntimeHostOptions {
  readonly vaultPath: string;
  readonly personaRoot: string;
  readonly agentId: string;
  readonly autonomy?: MoteRuntimeAutonomy;
  readonly memoryPolicyId?: string;
  readonly memoryDecision?: MoteMemoryDecisionProvider;
  readonly episodeDecision?: MoteMemoryDecisionProvider;
  readonly agoraDecision?: MoteSchedulerDecisionPort;
  readonly generalWakeDecision?: MoteMemoryDecisionProvider;
  readonly deliveryPort?: MoteDeliveryPort;
  readonly searxngEndpoint?: string;
  readonly journalDecision?: MoteMemoryDecisionProvider;
  readonly continuityDecision?: MoteMemoryDecisionProvider;
  readonly learningDecision?: MoteLearningReflectionProvider;
  readonly journalTimezone?: string;
  readonly clock?: () => Date;
  readonly journalPollMs?: number;
  readonly continuityPollMs?: number;
  readonly schedulerId?: string;
  readonly lanePollMs?: number;
  readonly schedulerRetryMs?: number;
}

export interface MoteRuntimeHostStatus {
  readonly state: "closed" | "open" | "running";
  readonly agentId: string;
  readonly memory: Record<string, unknown>;
  readonly episode: Record<string, unknown>;
  readonly agora: Record<string, unknown>;
  readonly generalWake: Record<string, unknown>;
  readonly delivery: Record<string, unknown>;
  readonly journal: Record<string, unknown>;
  readonly continuity: Record<string, unknown>;
  readonly learning: Record<string, unknown>;
  readonly errors: readonly string[];
}

function boundedPoll(value: number | undefined): number {
  const result = value ?? 5_000;
  if (!Number.isSafeInteger(result) || result < 250 || result > 3_600_000) throw new Error("mote_runtime_host_poll_invalid");
  return result;
}

function boundedInterval(value: number | undefined, fallback: number): number {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < 250 || result > 86_400_000) throw new Error("mote_runtime_host_interval_invalid");
  return result;
}

interface CivilDateParts { readonly year: number; readonly month: number; readonly day: number; }

function civilParts(date: Date, timeZone: string): CivilDateParts {
  const values = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (type: string): number => Number(values.find((value) => value.type === type)?.value);
  const result = { year: part("year"), month: part("month"), day: part("day") };
  if (!Number.isSafeInteger(result.year) || !Number.isSafeInteger(result.month) || !Number.isSafeInteger(result.day)) throw new Error("mote_runtime_civil_date_invalid");
  return result;
}

function dateKey(parts: CivilDateParts): string {
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function utcDateParts(dateMs: number): CivilDateParts {
  const value = new Date(dateMs);
  return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate() };
}

function zonedMidnight(parts: CivilDateParts, timeZone: string): Date {
  const desired = Date.UTC(parts.year, parts.month - 1, parts.day);
  let guess = desired;
  for (let index = 0; index < 4; index += 1) {
    const values = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess));
    const part = (type: string): number => Number(values.find((value) => value.type === type)?.value);
    const displayedAsUtc = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
    guess += desired - displayedAsUtc;
  }
  return new Date(guess);
}

function previousDayTarget(now: Date, timeZone: string): { readonly date: string; readonly timezone: string; readonly windowStart: string; readonly windowEnd: string } {
  const current = civilParts(now, timeZone);
  const currentStart = zonedMidnight(current, timeZone);
  const previous = utcDateParts(Date.UTC(current.year, current.month - 1, current.day) - 86_400_000);
  return {
    date: dateKey(previous),
    timezone: timeZone,
    windowStart: zonedMidnight(previous, timeZone).toISOString(),
    windowEnd: currentStart.toISOString(),
  };
}

function continuityTargets(now: Date, timeZone: string): readonly { readonly key: string; readonly windowStart: string; readonly windowEnd: string }[] {
  const current = civilParts(now, timeZone);
  const currentStart = zonedMidnight(current, timeZone);
  const currentUtc = Date.UTC(current.year, current.month - 1, current.day);
  const recentStart = utcDateParts(currentUtc - 7 * 86_400_000);
  const dayOfWeek = new Date(currentUtc).getUTCDay();
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const thisMonday = utcDateParts(currentUtc - daysSinceMonday * 86_400_000);
  const previousMonday = utcDateParts(Date.UTC(thisMonday.year, thisMonday.month - 1, thisMonday.day) - 7 * 86_400_000);
  const previousMonth = utcDateParts(Date.UTC(current.year, current.month - 1, 1) - 86_400_000);
  const previousMonthStart = { year: previousMonth.year, month: previousMonth.month, day: 1 };
  const currentMonthStart = { year: current.year, month: current.month, day: 1 };
  return [
    { key: `recent:${dateKey(current)}`, windowStart: zonedMidnight(recentStart, timeZone).toISOString(), windowEnd: currentStart.toISOString() },
    { key: `week:${dateKey(previousMonday)}`, windowStart: zonedMidnight(previousMonday, timeZone).toISOString(), windowEnd: zonedMidnight(thisMonday, timeZone).toISOString() },
    { key: `month:${dateKey(previousMonthStart)}`, windowStart: zonedMidnight(previousMonthStart, timeZone).toISOString(), windowEnd: zonedMidnight(currentMonthStart, timeZone).toISOString() },
  ];
}

export class MoteRuntimeHost {
  private runtime: MoteLocalRuntime | null = null;
  private scheduler: MoteWallClockScheduler | null = null;
  private explorer: MoteExplorer | null = null;
  private generalWake: MoteGeneralWake | null = null;
  private delivery: MoteDurableDelivery | null = null;
  private deliveryStore: SqliteMoteDeliveryStore | null = null;
  private journalProduction: MoteJournalProduction | null = null;
  private journalControl: SqliteMoteJournalProductionStore | null = null;
  private continuityProjection: MoteContinuityProjection | null = null;
  private schedulerAbort: AbortController | null = null;
  private schedulerPromise: Promise<void> | null = null;
  private memoryTimer: ReturnType<typeof setInterval> | null = null;
  private episodeTimer: ReturnType<typeof setInterval> | null = null;
  private genesisTimer: ReturnType<typeof setInterval> | null = null;
  private generalWakeTimer: ReturnType<typeof setInterval> | null = null;
  private journalTimer: ReturnType<typeof setInterval> | null = null;
  private continuityTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly clock: () => Date;
  private readonly journalTimezone: string;
  private readonly journalPollMs: number;
  private readonly continuityPollMs: number;
  private readonly errors: string[] = [];

  constructor(private readonly options: MoteRuntimeHostOptions) {
    boundedPoll(options.lanePollMs);
    this.clock = options.clock ?? (() => new Date());
    this.journalTimezone = options.journalTimezone ?? "UTC";
    this.journalPollMs = boundedInterval(options.journalPollMs, 15 * 60_000);
    this.continuityPollMs = boundedInterval(options.continuityPollMs, 60 * 60_000);
  }

  private enabled(lane: keyof MoteRuntimeAutonomy): boolean {
    if (lane === "learning") return this.options.autonomy?.learning ?? false;
    return this.options.autonomy?.[lane] ?? true;
  }

  private recordError(error: unknown): void {
    const text = error instanceof Error ? error.message : String(error);
    this.errors.push(text.slice(0, 256));
    if (this.errors.length > 32) this.errors.shift();
  }

  private open(): MoteLocalRuntime {
    if (this.runtime !== null) return this.runtime;
    const vault = resolve(this.options.vaultPath);
    this.runtime = new MoteLocalRuntime({
      memoryDbPath: resolve(vault, "memory.sqlite"),
      currentDbPath: resolve(vault, "current.sqlite"),
      interestDbPath: resolve(vault, "interests.sqlite"),
      episodeDbPath: resolve(vault, "episodes.sqlite"),
      episodeProductionDbPath: resolve(vault, "episode-production.sqlite"),
      continuityDbPath: resolve(vault, "continuity.sqlite"),
      evidenceDbPath: resolve(vault, "evidence.sqlite"),
      memoryMaintenanceDbPath: resolve(vault, "memory-maintenance.sqlite"),
      personaRoot: this.options.personaRoot,
      agentId: this.options.agentId,
      reconcileMemory: this.enabled("memory"),
      reconcileEpisode: this.enabled("episode"),
      ...(this.options.memoryPolicyId === undefined ? {} : { memoryPolicyId: this.options.memoryPolicyId }),
      ...(this.options.memoryDecision === undefined ? {} : { memoryDecision: this.options.memoryDecision }),
      ...(this.options.episodeDecision === undefined ? {} : { episodeDecision: this.options.episodeDecision }),
    });
    if (
      this.enabled("journal") &&
      this.runtime.continuityStore !== null &&
      this.runtime.evidenceStore !== null &&
      this.runtime.interestStore !== null &&
      this.runtime.episodeStore !== null
    ) {
      const control = new SqliteMoteJournalProductionStore(resolve(vault, "journal-production.sqlite"));
      this.journalControl = control;
      this.journalProduction = new MoteJournalProduction({
        sources: {
          interactions: this.runtime.evidenceStore,
          activities: this.runtime.continuityStore,
          interests: this.runtime.interestStore,
          episodes: this.runtime.episodeStore,
          current: this.runtime.currentStore,
        },
        authority: this.runtime.continuityStore,
        control,
        ...(this.options.journalDecision === undefined ? {} : { provider: this.options.journalDecision }),
        modelIdentity: this.options.agentId,
        promptSha256: createHash("sha256").update("mote-daily-journal-v1", "utf8").digest("hex"),
        now: this.clock,
      });
    }
    if (this.enabled("continuity") && this.runtime.continuityStore !== null && this.runtime.episodeStore !== null) {
      this.continuityProjection = new MoteContinuityProjection({
        sources: {
          journals: this.runtime.continuityStore,
          activities: this.runtime.continuityStore,
          episodes: this.runtime.episodeStore,
          current: this.runtime.currentStore,
        },
        authority: this.runtime.continuityStore,
        ...(this.options.continuityDecision === undefined ? {} : { provider: this.options.continuityDecision }),
        modelIdentity: this.options.agentId,
        promptSha256: createHash("sha256").update("mote-continuity-projection-v1", "utf8").digest("hex"),
      });
    }
    if (
      this.runtime.continuityStore !== null &&
      (this.enabled("generalWake") || this.enabled("delivery"))
    ) {
      const deliveryStore = new SqliteMoteDeliveryStore(resolve(vault, "delivery.sqlite"));
      this.deliveryStore = deliveryStore;
      this.delivery = !this.enabled("delivery") || this.options.deliveryPort === undefined
        ? null
        : new MoteDurableDelivery(deliveryStore, this.runtime.continuityStore, this.options.deliveryPort);
      if (this.enabled("generalWake") && this.options.generalWakeDecision !== undefined) {
        const wakeStore = new SqliteMoteGeneralWakeStore(resolve(vault, "general-wake.sqlite"));
        this.generalWake = new MoteGeneralWake({
          store: wakeStore,
          continuity: this.runtime.continuityStore,
          decision: this.options.generalWakeDecision,
          delivery: this.delivery ?? undefined,
          agentId: this.options.agentId,
          context: async () => {
            const envelope = await this.runtime!.buildTurn({ query: "bounded general wake context", nowIso: new Date().toISOString(), activeScopes: [] });
            return {
              summary: [
                ...envelope.context.memory.memories.slice(0, 8).map((entry) => "memory:" + entry.id + ":" + entry.title),
                ...(envelope.timelineContext.value?.episodes.slice(0, 8).map((entry) => "episode:" + entry.id + ":" + entry.title) ?? []),
              ].join("; ").slice(0, 2_000) || "No bounded context.",
              memoryIds: envelope.context.memory.memories.slice(0, 8).map((entry) => entry.id),
              episodeIds: envelope.timelineContext.value?.episodes.slice(0, 8).map((entry) => entry.id) ?? [],
              activityIds: envelope.continuityContext.value?.activities.slice(0, 8).map((entry) => entry.id) ?? [],
            };
          },
        });
      }
    }
    return this.runtime;
  }

  private async genesisOnce(runtime: MoteLocalRuntime): Promise<void> {
    if (!this.enabled("agora") || this.explorer === null || this.options.agoraDecision === undefined || runtime.interestStore === null) return;
    if (runtime.interestStore.readInterests().some((interest) => interest.status === "active")) return;
    const envelope = await runtime.buildTurn({
      query: "bounded contextual interest genesis",
      nowIso: new Date().toISOString(),
      activeScopes: [],
    });
    const context: MoteGenesisContext = {
      summary: [
        ...envelope.context.memory.memories.slice(0, 8).map((entry) => "memory:" + entry.id + ":" + entry.title),
        ...(envelope.timelineContext.value?.episodes.slice(0, 8).map((entry) => "episode:" + entry.id + ":" + entry.title) ?? []),
      ].join("; ").slice(0, 2_000) || "No active Interest and no bounded Memory/Episode context.",
      recentMemoryIds: envelope.context.memory.memories.slice(0, 8).map((entry) => entry.id),
      recentEpisodeIds: envelope.timelineContext.value?.episodes.slice(0, 8).map((entry) => entry.id) ?? [],
      recentActivityIds: envelope.continuityContext.value?.activities.slice(0, 8).map((entry) => entry.id) ?? [],
    };
    await this.explorer.genesisWake(
      (instruction, data) => this.options.agoraDecision!.ask(instruction, data),
      context,
    );
  }

  private async journalOnce(): Promise<void> {
    if (!this.enabled("journal") || this.journalProduction === null) return;
    const target = previousDayTarget(this.clock(), this.journalTimezone);
    const journal = await this.journalProduction.run({ target });
    if (
      this.enabled("learning") &&
      this.options.learningDecision !== undefined &&
      (journal.status === "published" || journal.status === "already")
    ) {
      await runMoteWorkLearningReflection({
        vault: resolve(this.options.vaultPath),
        date: target.date,
        provider: this.options.learningDecision,
        nowIso: this.clock().toISOString(),
      });
    }
  }

  private async continuityOnce(): Promise<void> {
    if (!this.enabled("continuity") || this.continuityProjection === null) return;
    for (const target of continuityTargets(this.clock(), this.journalTimezone)) {
      await this.continuityProjection.run(target);
    }
  }

  private ensureAgora(runtime: MoteLocalRuntime): void {
    if (!this.enabled("agora") || this.explorer !== null || this.options.agoraDecision === undefined || runtime.interestStore === null) return;
    this.explorer = new MoteExplorer(
      runtime.interestStore,
      this.options.agentId,
      undefined,
      this.options.searxngEndpoint === undefined ? undefined : new SearxngMoteWorldSearch({ endpoint: this.options.searxngEndpoint }),
    );
    this.scheduler = new MoteWallClockScheduler({
      store: runtime.interestStore,
      explorer: this.explorer,
      decision: this.options.agoraDecision,
      schedulerId: this.options.schedulerId ?? "agora",
      retryMs: this.options.schedulerRetryMs ?? 60_000,
    });
  }

  async start(options: { readonly workers?: boolean } = {}): Promise<void> {
    const runtime = this.open();
    this.ensureAgora(runtime);
    if (options.workers !== true || this.running) return;
    this.running = true;
    const pollMs = boundedPoll(this.options.lanePollMs);
    if (this.enabled("memory")) {
      this.memoryTimer = setInterval(() => {
        void runtime.memoryMaintenance?.tick().catch((error) => this.recordError(error));
      }, pollMs);
      this.memoryTimer.unref?.();
    }
    if (this.enabled("episode")) {
      this.episodeTimer = setInterval(() => {
        void runtime.episodeProduction?.tick().catch((error) => this.recordError(error));
      }, pollMs);
      this.episodeTimer.unref?.();
    }
    if (this.enabled("generalWake") || this.enabled("delivery")) {
      const generalWakeTimer = setInterval(() => {
        void this.generalWake?.tick().catch((error) => this.recordError(error));
        void this.delivery?.tick().catch((error) => this.recordError(error));
      }, pollMs);
      generalWakeTimer.unref?.();
      this.generalWakeTimer = generalWakeTimer;
    }
    if (this.enabled("journal")) {
      const journalTimer = setInterval(() => {
        void this.journalOnce().catch((error) => this.recordError(error));
      }, this.journalPollMs);
      journalTimer.unref?.();
      this.journalTimer = journalTimer;
      void this.journalOnce().catch((error) => this.recordError(error));
    }
    if (this.enabled("continuity")) {
      const continuityTimer = setInterval(() => {
        void this.continuityOnce().catch((error) => this.recordError(error));
      }, this.continuityPollMs);
      continuityTimer.unref?.();
      this.continuityTimer = continuityTimer;
      void this.continuityOnce().catch((error) => this.recordError(error));
    }

    if (this.scheduler !== null) {
      this.schedulerAbort = new AbortController();
      this.schedulerPromise = this.scheduler.run(this.schedulerAbort.signal).catch((error) => {
        this.recordError(error);
      });
    }
    const genesisTimer = setInterval(() => {
      void this.genesisOnce(runtime).catch((error) => this.recordError(error));
    }, pollMs);
    genesisTimer.unref?.();
    this.genesisTimer = genesisTimer;
  }

  async runOnce(): Promise<MoteRuntimeHostStatus> {
    const runtime = this.open();
    try {
      this.ensureAgora(runtime);
      await this.genesisOnce(runtime);
      if (this.enabled("memory")) await runtime.memoryMaintenance?.tick();
      if (this.enabled("episode")) await runtime.episodeProduction?.tick();
      if (this.enabled("generalWake")) await this.generalWake?.tick();
      if (this.enabled("delivery")) await this.delivery?.tick();
      if (this.enabled("journal")) await this.journalOnce();
      if (this.enabled("continuity")) await this.continuityOnce();
      if (this.enabled("agora") && this.scheduler !== null) await this.scheduler.tick();
    } catch (error) {
      this.recordError(error);
    }
    return this.status();
  }

  status(): MoteRuntimeHostStatus {
    const runtime = this.runtime;
    return {
      state: runtime === null ? "closed" : this.running ? "running" : "open",
      agentId: this.options.agentId,
      memory: { enabled: this.enabled("memory"), configured: this.options.memoryDecision !== undefined, ...(runtime?.memoryMaintenance?.status() ?? { available: false }) },
      episode: { enabled: this.enabled("episode"), configured: this.options.episodeDecision !== undefined, ...(runtime?.episodeProduction?.status() ?? { available: false }) },
      agora: this.scheduler === null
        ? { enabled: this.enabled("agora"), available: false, configured: this.options.agoraDecision !== undefined }
        : { enabled: true, available: true, state: this.scheduler.state() },
      generalWake: this.generalWake === null
        ? { enabled: this.enabled("generalWake"), available: false, configured: this.options.generalWakeDecision !== undefined }
        : { enabled: true, available: true, state: this.generalWake.status() },
      delivery: this.delivery === null
        ? { enabled: this.enabled("delivery"), available: false, configured: this.options.deliveryPort !== undefined }
        : { enabled: true, available: true, pending: this.delivery.status() },
      journal: {
        enabled: this.enabled("journal"),
        available: this.journalProduction !== null,
        configured: this.options.journalDecision !== undefined,
      },
      continuity: {
        enabled: this.enabled("continuity"),
        available: this.continuityProjection !== null,
        configured: this.options.continuityDecision !== undefined,
      },
      learning: {
        enabled: this.enabled("learning"),
        available: this.enabled("journal"),
        configured: this.options.learningDecision !== undefined,
      },
      errors: [...this.errors],
    };
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.memoryTimer !== null) clearInterval(this.memoryTimer);
    if (this.episodeTimer !== null) clearInterval(this.episodeTimer);
    this.memoryTimer = null;
    this.episodeTimer = null;
    if (this.generalWakeTimer !== null) clearInterval(this.generalWakeTimer);
    this.generalWakeTimer = null;
    if (this.journalTimer !== null) clearInterval(this.journalTimer);
    this.journalTimer = null;
    if (this.continuityTimer !== null) clearInterval(this.continuityTimer);
    this.continuityTimer = null;
    if (this.genesisTimer !== null) clearInterval(this.genesisTimer);
    this.genesisTimer = null;
    this.schedulerAbort?.abort();
    if (this.schedulerPromise !== null) await this.schedulerPromise;
    this.schedulerPromise = null;
    this.schedulerAbort = null;
    this.scheduler = null;
    this.explorer = null;
    this.generalWake?.close();
    this.generalWake = null;
    const delivery = this.delivery;
    delivery?.close();
    this.delivery = null;
    if (this.deliveryStore !== null && delivery === null) {
      // A configured General Wake without an outbound port still owns the
      // delivery control ledger; close it explicitly.
      try { this.deliveryStore.close(); } catch (error) { this.recordError(error); }
    }
    this.deliveryStore = null;
    this.journalProduction = null;
    if (this.journalControl !== null) {
      try { this.journalControl.close(); } catch (error) { this.recordError(error); }
    }
    this.journalControl = null;
    this.continuityProjection = null;
    const runtime = this.runtime;
    this.runtime = null;
    runtime?.close();
  }

  async run(signal?: AbortSignal): Promise<void> {
    await this.start({ workers: true });
    const keepAlive = setInterval(() => undefined, 60_000);
    let processSignals = false;
    let processDone: (() => void) | null = null;
    try {
      if (signal?.aborted !== true) {
        await new Promise<void>((resolve) => {
          const done = (): void => {
            signal?.removeEventListener("abort", done);
            resolve();
          };
          processDone = done;
          signal?.addEventListener("abort", done, { once: true });
          if (signal === undefined) {
            processSignals = true;
            process.once("SIGINT", done);
            process.once("SIGTERM", done);
          }
        });
      }
    } finally {
      clearInterval(keepAlive);
      if (processSignals) {
        process.removeListener("SIGINT", processDone!);
        process.removeListener("SIGTERM", processDone!);
      }
      await this.stop();
    }
  }
}
