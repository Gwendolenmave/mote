import type { MoteEmbeddingContract } from "../domain/embedding.js";

export interface MoteMemoryVectorSearchHit {
  readonly memoryId: string;
  readonly similarity: number;
}

export type MoteMemoryVectorProjectionStatus =
  | {
      readonly state: "ready";
      readonly itemCount: number;
      readonly sourceDigest: string;
      readonly contractFingerprint: string;
    }
  | {
      readonly state: "stale";
      readonly itemCount: number;
      readonly sourceDigest: string | null;
      readonly contractFingerprint: string | null;
      readonly reason: "source_changed" | "contract_changed";
    }
  | {
      readonly state: "unavailable";
      readonly reason: string;
    };

export interface MoteMemoryVectorProjectionReader {
  status(input: {
    readonly expectedContract: MoteEmbeddingContract;
    readonly sourceDigest: string;
  }): MoteMemoryVectorProjectionStatus | Promise<MoteMemoryVectorProjectionStatus>;

  search(input: {
    readonly queryVector: Float32Array;
    readonly expectedContract: MoteEmbeddingContract;
    readonly sourceDigest: string;
    readonly limit: number;
  }): readonly MoteMemoryVectorSearchHit[] | Promise<readonly MoteMemoryVectorSearchHit[]>;
}


export interface MoteMemoryVectorProjectionWriter
  extends MoteMemoryVectorProjectionReader {
  replace(input: {
    readonly sourceDigest: string;
    readonly contract: MoteEmbeddingContract;
    readonly entries: readonly {
      readonly memoryId: string;
      readonly contentEventId: string;
      readonly vector: Float32Array;
    }[];
    readonly builtAt: string;
  }): void | Promise<void>;
}
