import { createHash } from "node:crypto";

import type { MoteLearningReflectionProvider } from "../../core/services/learning-reflection.js";
import {
  reflectMoteWorkLearning,
  type MoteNightlyReflection,
} from "../../core/services/work-reflection.js";
import { readMoteLearningEvidence } from "./mote-learning-evidence.js";
import { FilesystemMoteLearningStore } from "./filesystem-mote-learning-store.js";
import { FilesystemMoteWorkLearningStore } from "./filesystem-mote-work-store.js";

function evidenceDigest(
  evidence: ReturnType<typeof readMoteLearningEvidence>,
): string {
  const canonical = [...evidence]
    .map((entry) => ({
      kind: entry.kind,
      id: entry.id,
      occurredAt: entry.occurredAt,
      text: entry.text,
      versionHash: entry.versionHash ?? null,
    }))
    .sort((left, right) =>
      left.kind.localeCompare(right.kind) ||
      left.id.localeCompare(right.id) ||
      left.occurredAt.localeCompare(right.occurredAt)
    );
  return createHash("sha256")
    .update(JSON.stringify(canonical), "utf8")
    .digest("hex");
}

function asReflection(value: unknown): MoteNightlyReflection {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    (value as { schemaVersion?: unknown }).schemaVersion !== 1
  ) {
    throw new Error("mote_nightly_report_invalid");
  }
  return value as MoteNightlyReflection;
}

export interface MoteWorkLearningLaneResult {
  readonly status: "no_evidence" | "completed" | "replayed";
  readonly evidenceCount: number;
  readonly evidenceDigest: string | null;
  readonly report: MoteNightlyReflection | null;
}

export async function runMoteWorkLearningReflection(input: {
  readonly vault: string;
  readonly date: string;
  readonly provider: MoteLearningReflectionProvider;
  readonly nowIso: string;
}): Promise<MoteWorkLearningLaneResult> {
  const evidence = readMoteLearningEvidence(input.vault);
  if (evidence.length === 0) {
    return {
      status: "no_evidence",
      evidenceCount: 0,
      evidenceDigest: null,
      report: null,
    };
  }

  const digest = evidenceDigest(evidence);
  const learning = new FilesystemMoteLearningStore(input.vault);
  const work = new FilesystemMoteWorkLearningStore(input.vault);
  try {
    const existing = work.readNightlyReport(input.date, digest);
    if (existing?.completedAt !== null && existing !== null) {
      return {
        status: "replayed",
        evidenceCount: evidence.length,
        evidenceDigest: digest,
        report: asReflection(existing.report),
      };
    }

    const report = existing === null
      ? await reflectMoteWorkLearning({
          evidence,
          provider: input.provider,
          nowIso: input.nowIso,
        })
      : asReflection(existing.report);

    if (existing === null) {
      work.stageNightlyReport({
        date: input.date,
        evidenceDigest: digest,
        report,
      });
    }

    for (const proposal of report.skillProposals) {
      learning.submitProposal(proposal);
    }
    for (const proposal of report.tasteProposals) {
      work.putTasteProposal(proposal);
    }
    for (const suggestion of report.memorySuggestions) {
      work.putMemorySuggestion(suggestion);
    }
    work.completeNightlyReport({
      date: input.date,
      evidenceDigest: digest,
      completedAt: input.nowIso,
    });

    return {
      status: "completed",
      evidenceCount: evidence.length,
      evidenceDigest: digest,
      report,
    };
  } finally {
    work.close();
    learning.close();
  }
}
