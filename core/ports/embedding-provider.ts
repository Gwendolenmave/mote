import type { MoteEmbeddingContract } from "../domain/embedding.js";

export interface MoteEmbeddingProvider {
  contract(): MoteEmbeddingContract;
  embedQuery(text: string): Promise<Float32Array>;
  embedDocuments(texts: readonly string[]): Promise<readonly Float32Array[]>;
}
