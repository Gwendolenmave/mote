import { createHash } from "node:crypto";

export interface MoteContinuityProjectionSource {
  readonly lane: string;
  readonly sourceId: string;
  readonly versionHash: string;
}

export interface MoteContinuityProjectionEntry {
  readonly schemaVersion: 1;
  readonly key: string;
  readonly revision: number;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly scope: string;
  readonly body: string;
  readonly bodySha256: string;
  readonly sourceManifest: readonly MoteContinuityProjectionSource[];
  readonly sourceFingerprint: string;
  readonly promptSha256: string;
  readonly modelIdentity: string;
}

function sha(value: string): string { return createHash("sha256").update(value, "utf8").digest("hex"); }

export function buildMoteContinuityProjectionEntry(input: Omit<MoteContinuityProjectionEntry, "schemaVersion" | "bodySha256">): MoteContinuityProjectionEntry {
  const start = new Date(Date.parse(input.windowStart)).toISOString();
  const end = new Date(Date.parse(input.windowEnd)).toISOString();
  if (Date.parse(end) <= Date.parse(start)) throw new Error("mote_continuity_projection_window_invalid");
  if (!Number.isSafeInteger(input.revision) || input.revision < 0) throw new Error("mote_continuity_projection_revision_invalid");
  const body = input.body.trim();
  if (body.length === 0 || body.length > 20_000) throw new Error("mote_continuity_projection_body_invalid");
  if (!/^[a-f0-9]{64}$/u.test(input.sourceFingerprint) || !/^[a-f0-9]{64}$/u.test(input.promptSha256)) throw new Error("mote_continuity_projection_digest_invalid");
  return { schemaVersion: 1, ...input, windowStart: start, windowEnd: end, body, bodySha256: sha(body), sourceManifest: input.sourceManifest.map((source) => ({ ...source })) };
}

