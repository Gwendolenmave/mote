import assert from "node:assert/strict";
import test from "node:test";
import { MoteContinuityProjection, type MoteContinuityProjectionSources } from "../core/services/continuity-projection.js";
import type { MoteContinuityProjectionEntry } from "../core/domain/continuity-projection.js";

const target = { key: "week-2026-12-01", windowStart: "2026-12-01T00:00:00.000Z", windowEnd: "2026-12-08T00:00:00.000Z", scope: "global" };

class Authority {
  entries: MoteContinuityProjectionEntry[] = [];
  readContinuityProjections(): readonly MoteContinuityProjectionEntry[] { return this.entries; }
  appendContinuityProjection(entry: MoteContinuityProjectionEntry, expectedRevision: number | null) {
    const prior = this.entries.find((value) => value.key === entry.key);
    if ((prior?.revision ?? null) !== expectedRevision) return { status: "rejected" as const, reason: "cas_conflict" };
    if (prior?.sourceFingerprint === entry.sourceFingerprint && prior.bodySha256 === entry.bodySha256) return { status: "already_appended" as const };
    this.entries = [...this.entries.filter((value) => value.key !== entry.key), entry];
    return { status: "appended" as const };
  }
}

function sources(): MoteContinuityProjectionSources {
  return { journals: { readLatestJournals: () => [] }, activities: { readActivityViews: () => [] }, episodes: { readAll: () => [] }, current: { read: () => [{ id: "current-1", value: "stable" }] } };
}

test("long-horizon projection publishes derived Continuity and exact-replays unchanged sources", async () => {
  const authority = new Authority();
  let calls = 0;
  const projection = new MoteContinuityProjection({ sources: sources(), authority, provider: { ask: async () => { calls += 1; return { body: "The week remained stable." }; } }, modelIdentity: "continuity-model", promptSha256: "a".repeat(64) });
  assert.equal((await projection.run(target)).status, "published");
  assert.equal((await projection.run(target)).status, "already");
  assert.equal(calls, 1);
  assert.equal(authority.entries[0]?.revision, 0);
});

test("source change during staged generation refuses replacement", async () => {
  const authority = new Authority();
  let changed = false;
  const source: MoteContinuityProjectionSources = { journals: { readLatestJournals: () => [] }, activities: { readActivityViews: () => [] }, episodes: { readAll: () => [] }, current: { read: () => [{ id: changed ? "current-new" : "current-old" }] } };
  const projection = new MoteContinuityProjection({ sources: source, authority, provider: { ask: async () => { changed = true; return { body: "stale" }; } }, modelIdentity: "continuity-model", promptSha256: "a".repeat(64) });
  assert.deepEqual(await projection.run(target), { status: "refused", key: target.key, detail: "source_changed_during_generation" });
  assert.equal(authority.entries.length, 0);
});

test("long-horizon census does not silently truncate Activity evidence", async () => {
  const authority = new Authority();
  const activities = Array.from({ length: 501 }, (_, index) => ({ record: { occurredAt: "2026-12-04T12:00:00.000Z", identity: { activityId: `activity-${index}` }, kind: "read", contextRefs: [] } as never }));
  let seen = 0;
  const source: MoteContinuityProjectionSources = {
    journals: { readLatestJournals: () => [] },
    activities: { readActivityViews: () => activities.slice(0, 500), readAllActivityViews: () => activities },
    episodes: { readAll: () => [] },
    current: { read: () => [{ id: "current-1" }] },
  };
  const projection = new MoteContinuityProjection({
    sources: source,
    authority,
    provider: { ask: async (_prompt, data) => { seen = (data as { activities: unknown[] }).activities.length; return { body: "All activity was included." }; } },
    modelIdentity: "continuity-model",
    promptSha256: "a".repeat(64),
  });
  assert.equal((await projection.run(target)).status, "published");
  assert.equal(seen, 501);
});
