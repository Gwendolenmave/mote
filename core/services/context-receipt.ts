import type { MoteTurnEnvelope } from "./mote-core.js";
import {
  buildMoteContextReceipt,
  type MoteContextReceipt,
  type MoteContextReference,
  type MoteEvidenceScope,
} from "../domain/interaction-evidence.js";

function scope(value: { readonly kind: "global" | "project" | "domain" | "session"; readonly id?: string }): MoteEvidenceScope {
  if (value.kind === "global") return { kind: "global" };
  if (value.kind === "session") throw new Error("mote_context_receipt_session_scope_invalid");
  return { kind: value.kind, id: value.id ?? "" };
}

/**
 * Converts the already-built, bounded Mote envelope into a trusted-host
 * receipt. This function only records references and version/source handles;
 * it does not grant any authority to the model or promote data into Memory.
 */
export function buildMoteContextReceiptFromEnvelope(input: {
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly requestedAt: string;
  readonly query: string;
  readonly scope: MoteEvidenceScope;
  readonly envelope: MoteTurnEnvelope;
}): MoteContextReceipt {
  const references: MoteContextReference[] = [];
  for (const entry of input.envelope.context.memory.memories) {
    references.push({
      kind: "memory",
      id: entry.id,
      versionHash: entry.contentEventId ?? null,
      sourceHash: entry.sourcePointer,
      scope: scope(entry.scope),
    });
  }
  for (const entry of input.envelope.timelineContext.value?.episodes ?? []) {
    references.push({
      kind: "episode",
      id: entry.id,
      versionHash: String(entry.revision),
      sourceHash: entry.sourceHash,
      scope: scope(entry.scope),
    });
  }
  for (const entry of input.envelope.context.current.records) {
    references.push({
      kind: "current",
      id: entry.id,
      versionHash: entry.revision === undefined ? null : String(entry.revision),
      sourceHash: entry.sourceTurnId ?? entry.sourceMessageId,
      scope: { kind: "global" },
    });
  }
  for (const entry of input.envelope.context.interests.records) {
    references.push({
      kind: "interest",
      id: entry.id,
      versionHash: null,
      sourceHash: null,
      scope: { kind: "global" },
    });
  }
  for (const entry of input.envelope.continuityContext.value?.activities ?? []) {
    references.push({
      kind: "activity",
      id: entry.id,
      versionHash: null,
      sourceHash: null,
      scope: { kind: "global" },
    });
  }
  return buildMoteContextReceipt({
    source: input.source,
    conversationId: input.conversationId,
    turnId: input.turnId,
    requestedAt: input.requestedAt,
    query: input.query,
    scope: input.scope,
    references,
  });
}
