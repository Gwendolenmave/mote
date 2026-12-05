import { createHash } from "node:crypto";

import {
  activeMoteEntityIdentity,
} from "../domain/memory-entity-identity.js";
import type { FoldedMoteMemoryState } from "../domain/memory-ledger.js";
import type { FoldedMoteMemoryGovernance } from "../domain/memory-governance.js";

export interface MoteMemoryVectorDocument {
  readonly memoryId: string;
  readonly contentEventId: string;
  readonly text: string;
}

export interface MoteMemoryVectorSource {
  readonly sourceDigest: string;
  readonly documents: readonly MoteMemoryVectorDocument[];
}

function latestContentEventId(
  history: FoldedMoteMemoryState["records"][number]["history"],
): string {
  const event = [...history].reverse().find(
    (entry) =>
      entry.event.type === "memory_created" ||
      entry.event.type === "memory_revised",
  );
  if (event === undefined) {
    throw new Error("mote_memory_vector_content_event_missing");
  }
  return event.eventId;
}

export function buildMoteMemoryVectorSource(input: {
  readonly memory: FoldedMoteMemoryState;
  readonly governance: FoldedMoteMemoryGovernance;
}): MoteMemoryVectorSource {
  const documents = input.memory.records
    .filter((record) => record.lifecycle === "active")
    .map((record) => {
      const contentEventId = latestContentEventId(record.history);
      const overlay = input.governance.overlays.get(record.memoryId);
      const identity = activeMoteEntityIdentity(
        overlay?.entityIdentity,
        contentEventId,
      );
      const text = [
        overlay?.title ?? "",
        record.content,
        ...(overlay?.tags ?? []),
        ...(identity?.aliases ?? []),
      ]
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
        .join("\n");
      return {
        memoryId: record.memoryId,
        contentEventId,
        text,
      };
    })
    .sort((left, right) => left.memoryId.localeCompare(right.memoryId));

  const sourceDigest = createHash("sha256")
    .update(JSON.stringify(
      documents.map((document) => ({
        memoryId: document.memoryId,
        contentEventId: document.contentEventId,
        textSha256: createHash("sha256")
          .update(document.text, "utf8")
          .digest("hex"),
      })),
    ), "utf8")
    .digest("hex");

  return {
    sourceDigest,
    documents,
  };
}
