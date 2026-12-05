import { createHash } from "node:crypto";

export const MAX_MOTE_EMBEDDING_DIMENSIONS = 4096;

export type MoteEmbeddingNormalization = "l2";

export interface MoteEmbeddingContract {
  readonly provider: string;
  readonly model: string;
  readonly revision: string;
  readonly dimensions: number;
  readonly normalization: MoteEmbeddingNormalization;
  readonly queryRecipe: string;
  readonly documentRecipe: string;
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(name + " must be a non-empty string");
  }
  return value.trim();
}

export function validateMoteEmbeddingContract(
  value: MoteEmbeddingContract,
): MoteEmbeddingContract {
  const dimensions = value.dimensions;
  if (
    !Number.isSafeInteger(dimensions) ||
    dimensions < 1 ||
    dimensions > MAX_MOTE_EMBEDDING_DIMENSIONS
  ) {
    throw new TypeError("embedding dimensions invalid");
  }
  if (value.normalization !== "l2") {
    throw new TypeError('embedding normalization must be "l2"');
  }
  return Object.freeze({
    provider: text(value.provider, "embedding provider"),
    model: text(value.model, "embedding model"),
    revision: text(value.revision, "embedding revision"),
    dimensions,
    normalization: "l2",
    queryRecipe: text(value.queryRecipe, "embedding query recipe"),
    documentRecipe: text(value.documentRecipe, "embedding document recipe"),
  });
}

export function moteEmbeddingContractFingerprint(
  contract: MoteEmbeddingContract,
): string {
  const valid = validateMoteEmbeddingContract(contract);
  return createHash("sha256")
    .update(JSON.stringify({
      provider: valid.provider,
      model: valid.model,
      revision: valid.revision,
      dimensions: valid.dimensions,
      normalization: valid.normalization,
      queryRecipe: valid.queryRecipe,
      documentRecipe: valid.documentRecipe,
    }), "utf8")
    .digest("hex");
}

export function validateMoteEmbeddingVector(
  vector: unknown,
  expected: MoteEmbeddingContract,
): Float32Array {
  const contract = validateMoteEmbeddingContract(expected);
  if (!(vector instanceof Float32Array)) {
    throw new TypeError("embedding vector must be Float32Array");
  }
  if (vector.length !== contract.dimensions) {
    throw new TypeError("embedding vector dimensions mismatch");
  }
  let normSquared = 0;
  for (const value of vector) {
    if (!Number.isFinite(value)) {
      throw new TypeError("embedding vector values must be finite");
    }
    normSquared += value * value;
  }
  const norm = Math.sqrt(normSquared);
  if (!Number.isFinite(norm) || Math.abs(norm - 1) > 1e-4) {
    throw new TypeError("embedding vector must be L2-normalized");
  }
  return vector;
}
