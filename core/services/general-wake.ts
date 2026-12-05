import { buildAgentActivityIdentity, type AgentActivityContextRef, type AgentActivityRecord } from "../domain/agent-activity.js";
import type { MoteDeliveryPort } from "../ports/delivery.js";
import { MoteDurableDelivery } from "../../adapters/delivery/mote-durable-delivery.js";
import { SqliteMoteGeneralWakeStore } from "../../adapters/wake/sqlite/mote-general-wake-store.js";
import type { SqliteMoteContinuityStore } from "../../adapters/continuity/sqlite/mote-continuity-store.js";
import type { MoteMemoryDecisionProvider } from "./memory-maintenance.js";

export type MoteGeneralWakeDecision =
  | { readonly decision: "NO_ACTION"; readonly reason?: string }
  | { readonly decision: "PRIVATE_WORK"; readonly note?: string }
  | { readonly decision: "SEND"; readonly text: string };

export interface MoteGeneralWakeContext {
  readonly summary: string;
  readonly memoryIds?: readonly string[];
  readonly episodeIds?: readonly string[];
  readonly activityIds?: readonly string[];
}

export interface MoteGeneralWakeOptions {
  readonly store: SqliteMoteGeneralWakeStore;
  readonly continuity: SqliteMoteContinuityStore;
  readonly decision: MoteMemoryDecisionProvider;
  readonly delivery?: MoteDurableDelivery;
  readonly agentId: string;
  readonly ownerId?: string;
  readonly now?: () => Date;
  readonly wakeIntervalMs?: number;
  readonly leaseMs?: number;
  readonly retryMs?: number;
  readonly context: () => MoteGeneralWakeContext | Promise<MoteGeneralWakeContext>;
}

function parse(value: Record<string, unknown>): MoteGeneralWakeDecision {
  const decision = value["decision"];
  if (decision === "NO_ACTION") return { decision, ...(typeof value["reason"] === "string" ? { reason: value["reason"].slice(0, 256) } : {}) };
  if (decision === "PRIVATE_WORK") return { decision, ...(typeof value["note"] === "string" ? { note: value["note"].slice(0, 1_000) } : {}) };
  if (decision === "SEND" && typeof value["text"] === "string" && value["text"].trim().length > 0 && value["text"].length <= 4_000) return { decision, text: value["text"].trim() };
  throw new Error("mote_general_wake_decision_invalid");
}

export class MoteGeneralWake {
  private readonly ownerId: string;
  private readonly now: () => Date;
  private readonly wakeIntervalMs: number;
  private readonly leaseMs: number;
  private readonly retryMs: number;
  private inFlight = false;

  constructor(private readonly options: MoteGeneralWakeOptions) {
    this.ownerId = options.ownerId ?? "general-wake-" + options.agentId;
    this.now = options.now ?? (() => new Date());
    this.wakeIntervalMs = options.wakeIntervalMs ?? 30 * 60_000;
    this.leaseMs = options.leaseMs ?? 5 * 60_000;
    this.retryMs = options.retryMs ?? 60_000;
  }

  private nowIso(): string {
    const value = this.now();
    if (!Number.isFinite(value.getTime())) throw new Error("mote_general_wake_clock_invalid");
    return value.toISOString();
  }

  private activity(input: { readonly wakeId: string; readonly decision: MoteGeneralWakeDecision; readonly context: MoteGeneralWakeContext }): AgentActivityRecord {
    const refs: AgentActivityContextRef[] = [
      ...(input.context.memoryIds ?? []).slice(0, 8).map((id) => ({ kind: "memory" as const, id })),
      ...(input.context.episodeIds ?? []).slice(0, 8).map((id) => ({ kind: "episode" as const, id })),
      ...(input.context.activityIds ?? []).slice(0, 8).map((id) => ({ kind: "activity" as const, id })),
    ];
    const send = input.decision.decision === "SEND";
    return {
      schemaVersion: 1,
      identity: buildAgentActivityIdentity({ agentId: this.options.agentId, source: "general-wake", conversationId: "general-wake", externalTurnKey: input.wakeId, jobId: "general-wake" }),
      occurredAt: this.nowIso(),
      kind: send ? "write" : input.decision.decision === "PRIVATE_WORK" ? "reflect" : "no_change",
      scope: { kind: "global" },
      note: input.decision.decision === "PRIVATE_WORK" ? input.decision.note ?? null : null,
      continuation: { state: "continue", text: "General Wake completed", from: null },
      delivery: send ? { kind: "send", reason: null, text: input.decision.text } : { kind: "no_send", reason: input.decision.decision === "NO_ACTION" ? input.decision.reason ?? "NO_ACTION" : "private_work", text: null },
      contextRefs: refs,
      operationRefs: [],
    };
  }

  async tick(): Promise<{ readonly status: "idle" | "no_action" | "private_work" | "send" | "retry"; readonly wakeId?: string; readonly activityId?: string }> {
    if (this.inFlight) return { status: "idle" };
    this.options.store.recover(this.nowIso());
    const claim = this.options.store.claim({ ownerId: this.ownerId, nowIso: this.nowIso(), leaseMs: this.leaseMs });
    if (claim === null) return { status: "idle" };
    this.inFlight = true;
    try {
      const existing = this.options.continuity.readActivityViews().find((view) => view.record.identity.activityId === buildAgentActivityIdentity({ agentId: this.options.agentId, source: "general-wake", conversationId: "general-wake", externalTurnKey: claim.wakeId, jobId: "general-wake" }).activityId)?.record;
      const context = await this.options.context();
      let activity = existing;
      if (activity === undefined) {
        const raw = await this.options.decision.ask(
          "General Wake is not a user turn. Return exactly one JSON object: {decision:'NO_ACTION'|'PRIVATE_WORK'|'SEND', optional note/text}. Use only bounded context; speaking is optional and SEND is allowed only when useful.",
          { context: { summary: context.summary.slice(0, 2_000), memoryIds: (context.memoryIds ?? []).slice(0, 8), episodeIds: (context.episodeIds ?? []).slice(0, 8), activityIds: (context.activityIds ?? []).slice(0, 8) } },
        );
        const decision = parse(raw);
        activity = this.activity({ wakeId: claim.wakeId, decision, context });
        const appended = this.options.continuity.appendActivity(activity);
        if (appended.status === "rejected") throw new Error(appended.reason);
        this.options.delivery?.accept(activity, activity.occurredAt);
      }
      const state = this.options.continuity.readActivityLifecycle(activity.identity.activityId);
      if (state?.terminal === null || state === null) {
        this.options.continuity.appendActivityLifecycle([{
          schemaVersion: 1,
          eventId: "general-wake-terminal-" + activity.identity.activityId,
          occurredAt: this.nowIso(),
          actor: { kind: "system" },
          event: { type: "activity_terminal_recorded", activityId: activity.identity.activityId, status: "completed", reason: "general_wake_completed", sourcePayloadHash: null },
        }]);
      }
      this.options.store.complete({ ownerId: this.ownerId, wakeId: claim.wakeId, nowIso: this.nowIso(), nextWakeAt: new Date(this.now().getTime() + this.wakeIntervalMs).toISOString() });
      return { status: activity.delivery.kind === "send" ? "send" : activity.kind === "reflect" ? "private_work" : "no_action", wakeId: claim.wakeId, activityId: activity.identity.activityId };
    } catch (error) {
      this.options.store.retry({ ownerId: this.ownerId, wakeId: claim.wakeId, retryAt: new Date(this.now().getTime() + this.retryMs).toISOString(), error: error instanceof Error ? error.message : "general_wake_failed" });
      return { status: "retry", wakeId: claim.wakeId };
    } finally {
      this.inFlight = false;
    }
  }

  status(): Record<string, unknown> {
    return { ...this.options.store.status(), delivery: this.options.delivery?.status() ?? [] };
  }

  close(): void {
    this.options.store.close();
  }
}
