import { existsSync } from "node:fs";
import { join } from "node:path";

import type { MoteLearningEvidenceItem } from "../../core/services/learning-reflection.js";
import { SqliteMoteContinuityStore } from "../continuity/sqlite/mote-continuity-store.js";
import { SqliteMoteEvidenceStore } from "../evidence/sqlite/mote-evidence-store.js";

export function readMoteLearningEvidence(
  vault: string,
): readonly MoteLearningEvidenceItem[] {
  const continuityPath = join(vault, "continuity.sqlite");
  const evidencePath = join(vault, "evidence.sqlite");
  const output: MoteLearningEvidenceItem[] = [];

  if (existsSync(evidencePath)) {
    const evidenceStore = new SqliteMoteEvidenceStore(evidencePath);
    try {
      const interactions = evidenceStore.readInteractions()
        .filter((entry) => entry.lifecycle === "active")
        .sort((left, right) =>
          right.snapshot.userMessage.occurredAt.localeCompare(
            left.snapshot.userMessage.occurredAt,
          )
        )
        .slice(0, 64);
      for (const entry of interactions) {
        const user =
          entry.snapshot.userMessage.kind === "text"
            ? entry.snapshot.userMessage.content
            : "[opaque user media]";
        const assistant =
          entry.snapshot.assistantMessage.kind === "text"
            ? entry.snapshot.assistantMessage.content
            : "[opaque assistant media]";
        output.push({
          kind: "interaction",
          id: entry.interactionId,
          occurredAt: entry.snapshot.userMessage.occurredAt,
          text: "USER:\n" + user + "\n\nASSISTANT:\n" + assistant,
          versionHash: entry.snapshot.sourceDigest,
        });
      }
    } finally {
      evidenceStore.close();
    }
  }

  if (existsSync(continuityPath)) {
    const store = new SqliteMoteContinuityStore(continuityPath);
    try {
      output.push(...store.readLatestJournals(1).map((entry) => ({
        kind: "journal" as const,
        id: entry.bodySha256,
        occurredAt: entry.target.windowEnd,
        text: entry.body,
        versionHash: entry.bodySha256,
      })));
      output.push(...store.readActivities({ limit: 64 }).flatMap((entry) => {
        const body = [
          entry.note,
          entry.continuation?.text ?? null,
          entry.delivery.text,
        ].filter(
          (part): part is string =>
            typeof part === "string" && part.trim().length > 0,
        ).join("\n");
        if (body.length === 0) return [];
        return [{
          kind: "activity" as const,
          id: entry.identity.activityId,
          occurredAt: entry.occurredAt,
          text: body,
        }];
      }));
    } finally {
      store.close();
    }
  }

  return output.slice(0, 192);
}
