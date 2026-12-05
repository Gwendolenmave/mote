import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { MoteExplorer } from "../adapters/discovery/explorer.js";
import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import {
  MoteWallClockScheduler,
  type MoteSchedulerDecisionPort,
} from "../adapters/scheduler/mote-wall-clock-scheduler.js";
import { createOwnerInterest } from "../core/domain/interest.js";
import { nextInterestDiscoveryWakeAt } from "../core/services/interest-discovery-policy.js";

function seed(
  store: SqliteMoteInterestStore,
  topic = "portable AI context",
) {
  const interest = createOwnerInterest(topic);
  const outcome = store.append([{
    schemaVersion: 1,
    eventId: "interest-created-" + interest.id,
    occurredAt: "2026-12-04T00:00:00.000Z",
    event: {
      type: "interest_created",
      interestId: interest.id,
      topic: interest.topic,
      origin: interest.origin,
    },
  }]);
  assert.equal(outcome.status, "appended");
  return interest;
}

test("next wake boundary is derived from durable starts instead of process uptime", () => {
  const interest = createOwnerInterest("birds");
  assert.equal(
    nextInterestDiscoveryWakeAt({
      interests: [interest],
      nowIso: "2026-12-04T01:00:00.000Z",
      history: {
        starts: ["2026-12-04T00:00:00.000Z"],
      },
    }),
    "2026-12-04T06:00:00.000Z",
  );

  assert.equal(
    nextInterestDiscoveryWakeAt({
      interests: [interest],
      nowIso: "2026-12-04T13:00:00.000Z",
      history: {
        starts: [
          "2026-12-03T14:00:00.000Z",
          "2026-12-04T08:00:00.000Z",
        ],
      },
    }),
    "2026-12-04T14:00:00.001Z",
  );

  assert.equal(
    nextInterestDiscoveryWakeAt({
      interests: [{ ...interest, status: "paused" }],
      nowIso: "2026-12-04T13:00:00.000Z",
    }),
    null,
  );
});

test("expired lease is recovered by another host with the exact same wake identity", () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    seed(store);
    const first = store.claimScheduledWake({
      ownerId: "host-a",
      nowIso: "2026-12-04T00:00:00.000Z",
      leaseMs: 5_000,
      idlePollMs: 60_000,
    });
    assert.equal(first.status, "claimed");
    if (first.status !== "claimed") return;

    const blocked = store.claimScheduledWake({
      ownerId: "host-b",
      nowIso: "2026-12-04T00:00:01.000Z",
      leaseMs: 5_000,
      idlePollMs: 60_000,
    });
    assert.equal(blocked.status, "idle");
    if (blocked.status === "idle") {
      assert.equal(blocked.reason, "leased");
    }

    const recovered = store.claimScheduledWake({
      ownerId: "host-b",
      nowIso: "2026-12-04T00:00:06.000Z",
      leaseMs: 5_000,
      idlePollMs: 60_000,
    });
    assert.equal(recovered.status, "claimed");
    if (recovered.status !== "claimed") return;
    assert.equal(recovered.recovery, true);
    assert.equal(recovered.wakeId, first.wakeId);
    assert.equal(recovered.interestId, first.interestId);
    assert.equal(recovered.startedAt, first.startedAt);

    assert.throws(
      () => store.assertScheduledWakeLease({
        ownerId: "host-a",
        wakeId: first.wakeId,
        nowIso: "2026-12-04T00:00:06.000Z",
      }),
      /mote_scheduler_lease_lost/u,
    );
    assert.doesNotThrow(
      () => store.assertScheduledWakeLease({
        ownerId: "host-b",
        wakeId: first.wakeId,
        nowIso: "2026-12-04T00:00:06.000Z",
      }),
    );
  } finally {
    store.close();
  }
});

test("scheduler crash/restart retries one durable wake instead of spending a second opportunity", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-scheduler-restart-"));
  const path = join(root, "interests.sqlite");
  let now = new Date("2026-12-04T00:00:00.000Z");
  let store = new SqliteMoteInterestStore(path);
  seed(store);

  const failing: MoteSchedulerDecisionPort = {
    async ask() {
      throw new Error("fixture_provider_down");
    },
  };

  try {
    const first = new MoteWallClockScheduler({
      store,
      explorer: new MoteExplorer(store, "scheduler-agent"),
      decision: failing,
      ownerId: "host-a",
      clock: () => new Date(now),
      leaseMs: 10_000,
      leaseRenewMs: 2_000,
      retryMs: 60_000,
      idlePollMs: 60_000,
    });

    const failed = await first.tick();
    assert.equal(failed.status, "retry");
    assert.equal(failed.reason, "fixture_provider_down");
    const wakeId = failed.wakeId;
    assert.ok(wakeId);
    assert.equal(
      store.readSchedulerState()?.currentWakeId,
      wakeId,
    );

    store.close();
    now = new Date("2026-12-04T00:01:00.001Z");
    store = new SqliteMoteInterestStore(path);

    const defer: MoteSchedulerDecisionPort = {
      async ask() {
        return { decision: "DEFER" };
      },
    };
    const second = new MoteWallClockScheduler({
      store,
      explorer: new MoteExplorer(store, "scheduler-agent"),
      decision: defer,
      ownerId: "host-b",
      clock: () => new Date(now),
      leaseMs: 10_000,
      leaseRenewMs: 2_000,
      retryMs: 60_000,
      idlePollMs: 60_000,
    });
    const recovered = await second.tick();
    assert.equal(recovered.status, "completed");
    assert.equal(recovered.wakeId, wakeId);
    assert.equal(recovered.outcome, "DEFER");

    const state = store.readSchedulerState();
    assert.equal(state?.currentWakeId, null);
    assert.equal(state?.lastOutcome, "DEFER");
    assert.equal(state?.wakeSeq, 1);

    const doctor = store.doctor();
    assert.equal(doctor.runCounts.DEFER, 1);
    assert.equal(
      Object.values(doctor.runCounts).reduce((sum, count) => sum + count, 0),
      1,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("lease fencing prevents a stale host from publishing after takeover", async () => {
  const store = new SqliteMoteInterestStore(":memory:");
  const interest = seed(store, "fenced interest");
  let now = new Date("2026-12-04T00:00:00.000Z");
  try {
    const first = store.claimScheduledWake({
      ownerId: "old-host",
      nowIso: now.toISOString(),
      leaseMs: 5_000,
      idlePollMs: 60_000,
    });
    assert.equal(first.status, "claimed");
    if (first.status !== "claimed") return;

    assert.equal(
      store.reserveRun(
        first.wakeId,
        "scheduler-agent",
        interest.id,
        first.startedAt,
      ),
      null,
    );

    now = new Date("2026-12-04T00:00:06.000Z");
    const takeover = store.claimScheduledWake({
      ownerId: "new-host",
      nowIso: now.toISOString(),
      leaseMs: 5_000,
      idlePollMs: 60_000,
    });
    assert.equal(takeover.status, "claimed");

    const explorer = new MoteExplorer(store, "scheduler-agent");
    await assert.rejects(
      () => explorer.wakeWithIdentity(
        async () => ({ decision: "DEFER" }),
        {
          runId: first.wakeId,
          interestId: interest.id,
          startedAt: first.startedAt,
          checkAuthority: () => store.assertScheduledWakeLease({
            ownerId: "old-host",
            wakeId: first.wakeId,
            nowIso: now.toISOString(),
          }),
        },
      ),
      /mote_scheduler_lease_lost/u,
    );
    assert.equal(store.getRun(first.wakeId, "scheduler-agent").phase, "reserved");
  } finally {
    store.close();
  }
});


test("retry backoff prevents another host from reclaiming the durable wake early", () => {
  const store = new SqliteMoteInterestStore(":memory:");
  try {
    seed(store, "retry backoff");
    const claim = store.claimScheduledWake({
      ownerId: "host-a",
      nowIso: "2026-12-04T00:00:00.000Z",
      leaseMs: 5_000,
      idlePollMs: 60_000,
    });
    assert.equal(claim.status, "claimed");
    if (claim.status !== "claimed") return;

    store.retryScheduledWake({
      ownerId: "host-a",
      wakeId: claim.wakeId,
      nowIso: "2026-12-04T00:00:01.000Z",
      retryAt: "2026-12-04T00:01:01.000Z",
      errorCode: "provider_down",
    });

    const early = store.claimScheduledWake({
      ownerId: "host-b",
      nowIso: "2026-12-04T00:00:30.000Z",
      leaseMs: 5_000,
      idlePollMs: 60_000,
    });
    assert.equal(early.status, "idle");
    if (early.status === "idle") {
      assert.equal(early.reason, "not_due");
      assert.equal(
        early.nextWakeAt,
        "2026-12-04T00:01:01.000Z",
      );
    }

    const due = store.claimScheduledWake({
      ownerId: "host-b",
      nowIso: "2026-12-04T00:01:01.000Z",
      leaseMs: 5_000,
      idlePollMs: 60_000,
    });
    assert.equal(due.status, "claimed");
    if (due.status === "claimed") {
      assert.equal(due.recovery, true);
      assert.equal(due.wakeId, claim.wakeId);
      assert.equal(due.startedAt, claim.startedAt);
    }
  } finally {
    store.close();
  }
});
