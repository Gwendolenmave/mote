import type { MoteMemoryEventEnvelope } from "../domain/memory-ledger.js";
import type { MoteMemoryGovernanceEnvelope } from "../domain/memory-governance.js";

export interface MoteMemoryStateSnapshot {
  readonly memoryEvents: readonly MoteMemoryEventEnvelope[];
  readonly governanceEvents: readonly MoteMemoryGovernanceEnvelope[];
}

export interface MoteMemoryStateReader {
  read(): MoteMemoryStateSnapshot | Promise<MoteMemoryStateSnapshot>;
}

export interface MoteMemoryStoreIssue {
  readonly path: string;
  readonly message: string;
}

export type MoteMemoryStoreAppendOutcome =
  | {
      readonly status: "appended";
      readonly memoryEvents: number;
      readonly governanceEvents: number;
    }
  | {
      readonly status: "already_appended";
      readonly memoryEvents: number;
      readonly governanceEvents: number;
    }
  | {
      readonly status: "rejected";
      readonly issues: readonly MoteMemoryStoreIssue[];
    };

export interface MoteMemoryStore extends MoteMemoryStateReader {
  appendMemory(
    events: readonly MoteMemoryEventEnvelope[],
  ): MoteMemoryStoreAppendOutcome | Promise<MoteMemoryStoreAppendOutcome>;

  appendGovernance(
    events: readonly MoteMemoryGovernanceEnvelope[],
  ): MoteMemoryStoreAppendOutcome | Promise<MoteMemoryStoreAppendOutcome>;

  appendJoint(
    memoryEvents: readonly MoteMemoryEventEnvelope[],
    governanceEvents: readonly MoteMemoryGovernanceEnvelope[],
  ): MoteMemoryStoreAppendOutcome | Promise<MoteMemoryStoreAppendOutcome>;

  close(): void | Promise<void>;
}
