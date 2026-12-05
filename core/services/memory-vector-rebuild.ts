import {
  validateMoteEmbeddingContract,
  validateMoteEmbeddingVector,
} from "../domain/embedding.js";
import { foldMoteMemoryEvents } from "../domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../domain/memory-governance.js";
import type { MoteEmbeddingProvider } from "../ports/embedding-provider.js";
import type { MoteMemoryStateReader } from "../ports/memory-state.js";
import type { MoteMemoryVectorProjectionWriter } from "../ports/memory-vector-projection.js";
import { buildMoteMemoryVectorSource } from "./memory-vector-source.js";

export interface MoteMemoryVectorRebuildReport {
  readonly sourceDigest: string;
  readonly itemCount: number;
  readonly builtAt: string;
}

export async function rebuildMoteMemoryVectorProjection(input: {
  readonly state: MoteMemoryStateReader;
  readonly provider: MoteEmbeddingProvider;
  readonly projection: MoteMemoryVectorProjectionWriter;
  readonly now?: () => Date;
}): Promise<MoteMemoryVectorRebuildReport> {
  const snapshot = await input.state.read();
  const source = buildMoteMemoryVectorSource({
    memory: foldMoteMemoryEvents(snapshot.memoryEvents),
    governance: foldMoteMemoryGovernance(snapshot.governanceEvents),
  });
  const contract = validateMoteEmbeddingContract(input.provider.contract());
  const vectors = await input.provider.embedDocuments(
    source.documents.map((document) => document.text),
  );
  if (vectors.length !== source.documents.length) {
    throw new Error("mote_vector_document_count_mismatch");
  }

  const entries = source.documents.map((document, index) => ({
    memoryId: document.memoryId,
    contentEventId: document.contentEventId,
    vector: validateMoteEmbeddingVector(vectors[index], contract),
  }));
  const clock = input.now ?? (() => new Date());
  const now = clock();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("mote_vector_rebuild_clock_invalid");
  }
  const builtAt = now.toISOString();

  await input.projection.replace({
    sourceDigest: source.sourceDigest,
    contract,
    entries,
    builtAt,
  });

  return {
    sourceDigest: source.sourceDigest,
    itemCount: entries.length,
    builtAt,
  };
}
