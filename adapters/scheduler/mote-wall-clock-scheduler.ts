import { randomUUID } from "node:crypto";

import { MoteExplorer } from "../discovery/explorer.js";
import { SqliteMoteInterestStore } from "../interests/sqlite/mote-interest-store.js";

export interface MoteSchedulerDecisionPort {
  ask(
    instruction: string,
    data: unknown,
  ): Promise<Record<string, unknown>>;
}

export interface MoteSchedulerTickResult {
  readonly status: "idle" | "completed" | "retry" | "lease_lost";
  readonly wakeId?: string;
  readonly outcome?: "READ" | "DEFER" | "NO_ACTION";
  readonly reason?: string;
  readonly nextWakeAt: string;
}

export interface MoteWallClockSchedulerOptions {
  readonly store: SqliteMoteInterestStore;
  readonly explorer: MoteExplorer;
  readonly decision: MoteSchedulerDecisionPort;
  readonly schedulerId?: string;
  readonly ownerId?: string;
  readonly clock?: () => Date;
  readonly leaseMs?: number;
  readonly leaseRenewMs?: number;
  readonly retryMs?: number;
  readonly idlePollMs?: number;
  readonly maxSleepMs?: number;
}

function boundedMs(
  value: number,
  code: string,
  minimum: number,
): number {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(code);
  }
  return value;
}

function errorCode(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .trim()
    .replace(/[^A-Za-z0-9_.:-]+/gu, "_")
    .slice(0, 128) || "scheduler_error";
}

export class MoteWallClockScheduler {
  private readonly schedulerId: string;
  private readonly ownerId: string;
  private readonly clock: () => Date;
  private readonly leaseMs: number;
  private readonly leaseRenewMs: number;
  private readonly retryMs: number;
  private readonly idlePollMs: number;
  private readonly maxSleepMs: number;

  constructor(private readonly options: MoteWallClockSchedulerOptions) {
    this.schedulerId = options.schedulerId ?? "agora";
    this.ownerId = options.ownerId ?? "scheduler-" + randomUUID();
    this.clock = options.clock ?? (() => new Date());
    this.leaseMs = boundedMs(
      options.leaseMs ?? 5 * 60_000,
      "mote_scheduler_lease_ms_invalid",
      5_000,
    );
    this.leaseRenewMs = boundedMs(
      options.leaseRenewMs ?? Math.max(1_000, Math.floor(this.leaseMs / 3)),
      "mote_scheduler_renew_ms_invalid",
      1_000,
    );
    if (this.leaseRenewMs >= this.leaseMs) {
      throw new Error("mote_scheduler_renew_must_precede_expiry");
    }
    this.retryMs = boundedMs(
      options.retryMs ?? 60_000,
      "mote_scheduler_retry_ms_invalid",
      1_000,
    );
    this.idlePollMs = boundedMs(
      options.idlePollMs ?? 60_000,
      "mote_scheduler_idle_poll_ms_invalid",
      1_000,
    );
    this.maxSleepMs = boundedMs(
      options.maxSleepMs ?? 60_000,
      "mote_scheduler_max_sleep_ms_invalid",
      1_000,
    );
  }

  private nowIso(): string {
    const value = this.clock();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new Error("mote_scheduler_clock_invalid");
    }
    return value.toISOString();
  }

  state() {
    return this.options.store.readSchedulerState(this.schedulerId);
  }

  async tick(): Promise<MoteSchedulerTickResult> {
    const claim = this.options.store.claimScheduledWake({
      schedulerId: this.schedulerId,
      ownerId: this.ownerId,
      nowIso: this.nowIso(),
      leaseMs: this.leaseMs,
      idlePollMs: this.idlePollMs,
    });
    if (claim.status === "idle") {
      return {
        status: "idle",
        reason: claim.reason,
        nextWakeAt: claim.nextWakeAt,
      };
    }

    let leaseLost = false;
    const renew = (): void => {
      try {
        this.options.store.renewScheduledWakeLease({
          schedulerId: this.schedulerId,
          ownerId: this.ownerId,
          wakeId: claim.wakeId,
          nowIso: this.nowIso(),
          leaseMs: this.leaseMs,
        });
      } catch {
        leaseLost = true;
      }
    };
    const timer = setInterval(renew, this.leaseRenewMs);
    timer.unref?.();

    const checkAuthority = (): void => {
      if (leaseLost) throw new Error("mote_scheduler_lease_lost");
      this.options.store.assertScheduledWakeLease({
        schedulerId: this.schedulerId,
        ownerId: this.ownerId,
        wakeId: claim.wakeId,
        nowIso: this.nowIso(),
      });
    };

    try {
      checkAuthority();
      const outcome = await this.options.explorer.wakeWithIdentity(
        (instruction, data) =>
          this.options.decision.ask(instruction, data),
        {
          runId: claim.wakeId,
          interestId: claim.interestId,
          startedAt: claim.startedAt,
          checkAuthority,
        },
      );
      checkAuthority();
      this.options.store.settleScheduledWake({
        schedulerId: this.schedulerId,
        ownerId: this.ownerId,
        wakeId: claim.wakeId,
        nowIso: this.nowIso(),
        outcome,
        idlePollMs: this.idlePollMs,
      });
      const state = this.options.store.readSchedulerState(this.schedulerId);
      if (state === null) throw new Error("mote_scheduler_state_missing");
      return {
        status: "completed",
        wakeId: claim.wakeId,
        outcome,
        nextWakeAt: state.nextWakeAt,
      };
    } catch (error) {
      if (
        leaseLost ||
        (
          error instanceof Error &&
          error.message === "mote_scheduler_lease_lost"
        )
      ) {
        const state = this.options.store.readSchedulerState(this.schedulerId);
        return {
          status: "lease_lost",
          wakeId: claim.wakeId,
          reason: "mote_scheduler_lease_lost",
          nextWakeAt:
            state?.nextWakeAt ??
            new Date(this.clock().getTime() + this.idlePollMs).toISOString(),
        };
      }

      const now = this.clock();
      const retryAt = new Date(now.getTime() + this.retryMs).toISOString();
      this.options.store.retryScheduledWake({
        schedulerId: this.schedulerId,
        ownerId: this.ownerId,
        wakeId: claim.wakeId,
        nowIso: now.toISOString(),
        retryAt,
        errorCode: errorCode(error),
      });
      return {
        status: "retry",
        wakeId: claim.wakeId,
        reason: errorCode(error),
        nextWakeAt: retryAt,
      };
    } finally {
      clearInterval(timer);
    }
  }

  async run(signal?: AbortSignal): Promise<void> {
    const aborted = (): boolean => signal?.aborted === true;
    while (!aborted()) {
      const result = await this.tick();
      if (aborted()) return;
      const dueMs = Date.parse(result.nextWakeAt);
      const nowMs = this.clock().getTime();
      const delay = Number.isFinite(dueMs)
        ? Math.max(0, Math.min(this.maxSleepMs, dueMs - nowMs))
        : this.maxSleepMs;
      await new Promise<void>((resolve) => {
        if (signal === undefined) {
          setTimeout(resolve, Math.max(10, delay));
          return;
        }
        const timer = setTimeout(
          () => {
            signal.removeEventListener("abort", onAbort);
            resolve();
          },
          Math.max(10, delay),
        );
        const onAbort = (): void => {
          clearTimeout(timer);
          resolve();
        };
        signal.addEventListener("abort", onAbort, { once: true });
      });
    }
  }
}
