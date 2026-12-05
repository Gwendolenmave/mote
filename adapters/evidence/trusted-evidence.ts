import { createHash } from "node:crypto";

import type { MoteEvidenceMessage, MoteEvidenceScope, MoteContextReceipt } from "../../core/domain/interaction-evidence.js";
import {
  buildMoteInteractionSnapshot,
  moteContextReceiptDigest,
  type MoteInteractionEventEnvelope,
} from "../../core/domain/interaction-evidence.js";
import { buildMoteContextReceiptFromEnvelope } from "../../core/services/context-receipt.js";
import type { MoteMemoryActiveScope } from "../../core/domain/memory-ledger.js";
import type { MoteTurnEnvelope } from "../../core/services/mote-core.js";
import type { MoteLocalRuntime } from "../runtime/mote/local-runtime.js";
import type { MoteMemoryMaintenance } from "../../core/services/memory-maintenance.js";
import type { MoteEpisodeProduction } from "../../core/services/episode-production.js";
import { SqliteMoteEvidenceStore } from "./sqlite/mote-evidence-store.js";

function activeScope(scope: MoteEvidenceScope): readonly MoteMemoryActiveScope[] {
  return scope.kind === "global" ? [] : [{ kind: scope.kind, id: scope.id }];
}

function eventId(kind: string, ...parts: readonly string[]): string {
  return `event-${kind}-${createHash("sha256").update(parts.join("\u0000"), "utf8").digest("hex")}`;
}

export interface TrustedTurnInput {
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly query: string;
  readonly requestedAt: string;
  readonly scope: MoteEvidenceScope;
}

export interface TrustedTurnResult {
  readonly envelope: MoteTurnEnvelope;
  readonly receipt: MoteContextReceipt;
}

/**
 * Privileged local integration seam. It is intentionally not registered as an
 * MCP model tool: the host supplies the trusted user/assistant evidence later.
 */
export class MoteTrustedEvidenceAdapter {
  constructor(
    private readonly runtime: MoteLocalRuntime,
    private readonly evidence: SqliteMoteEvidenceStore,
    private readonly maintenance: MoteMemoryMaintenance | null = runtime.memoryMaintenance,
    private readonly episodeProduction: MoteEpisodeProduction | null = runtime.episodeProduction,
  ) {}

  async beginTurn(input: TrustedTurnInput): Promise<TrustedTurnResult> {
    const envelope = await this.runtime.buildTurn({
      query: input.query,
      nowIso: input.requestedAt,
      activeScopes: activeScope(input.scope),
      activeModes: [],
    });
    const receipt = buildMoteContextReceiptFromEnvelope({
      ...input,
      envelope,
    });
    const outcome = this.evidence.appendContextReceipt(receipt);
    if (outcome.status === "rejected") throw new Error(outcome.issues.map((issue) => issue.message).join(";"));
    return { envelope, receipt: outcome.receipt };
  }

  completeTurn(input: {
    readonly receipt: MoteContextReceipt;
    readonly userMessage: MoteEvidenceMessage;
    readonly assistantMessage: MoteEvidenceMessage;
    readonly sourceRevision: string;
    readonly occurredAt: string;
  }): ReturnType<SqliteMoteEvidenceStore["appendInteraction"]> {
    const snapshot = buildMoteInteractionSnapshot({
      source: input.receipt.source,
      conversationId: input.receipt.conversationId,
      turnId: input.receipt.turnId,
      userMessage: input.userMessage,
      assistantMessage: input.assistantMessage,
      scope: input.receipt.scope,
      sourceRevision: input.sourceRevision,
      contextReceipt: input.receipt,
    });
    const event: MoteInteractionEventEnvelope = {
      schemaVersion: 1,
      eventId: eventId("interaction-created", snapshot.identity.interactionId, snapshot.sourceDigest),
      occurredAt: input.occurredAt,
      event: { type: "interaction_created", snapshot },
    };
    const outcome = this.evidence.appendInteraction([event]);
    if (outcome.status === "appended" || outcome.status === "already_appended") {
      // Fast path is deliberately provider-free. If the control-plane write
      // is unavailable, the next runtime startup reconciliation repairs it.
      try {
        const record = this.evidence.readInteraction(event.event.type === "interaction_created"
          ? event.event.snapshot.identity.interactionId
          : "");
        if (record !== null) {
          this.maintenance?.enqueueInteraction(record);
          this.episodeProduction?.reconcile();
        }
      } catch {
        // Trusted evidence remains authoritative; reconciliation owns repair.
      }
    }
    return outcome;
  }

  reviseTurn(input: {
    readonly receipt: MoteContextReceipt;
    readonly userMessage: MoteEvidenceMessage;
    readonly assistantMessage: MoteEvidenceMessage;
    readonly sourceRevision: string;
    readonly occurredAt: string;
    readonly reason: "source_correction" | "owner_correction";
  }): ReturnType<SqliteMoteEvidenceStore["appendInteraction"]> {
    const snapshot = buildMoteInteractionSnapshot({
      source: input.receipt.source,
      conversationId: input.receipt.conversationId,
      turnId: input.receipt.turnId,
      userMessage: input.userMessage,
      assistantMessage: input.assistantMessage,
      scope: input.receipt.scope,
      sourceRevision: input.sourceRevision,
      contextReceipt: input.receipt,
    });
    return this.evidence.appendInteraction([{
      schemaVersion: 1,
      eventId: eventId("interaction-revised", snapshot.identity.interactionId, snapshot.sourceDigest, input.reason),
      occurredAt: input.occurredAt,
      event: { type: "interaction_revised", snapshot, reason: input.reason },
    }]);
  }

  withdraw(interactionId: string, reason: string, occurredAt: string): ReturnType<SqliteMoteEvidenceStore["appendInteraction"]> {
    return this.evidence.appendInteraction([{
      schemaVersion: 1,
      eventId: eventId("interaction-withdrawn", interactionId, reason),
      occurredAt,
      event: { type: "interaction_withdrawn", interactionId, reason },
    }]);
  }

  receiptDigest(receipt: MoteContextReceipt): string {
    return moteContextReceiptDigest(receipt);
  }
}
