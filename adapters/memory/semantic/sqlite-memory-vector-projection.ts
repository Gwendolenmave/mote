import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  moteEmbeddingContractFingerprint,
  validateMoteEmbeddingContract,
  validateMoteEmbeddingVector,
  type MoteEmbeddingContract,
} from "../../../core/domain/embedding.js";
import type {
  MoteMemoryVectorProjectionReader,
  MoteMemoryVectorProjectionStatus,
  MoteMemoryVectorSearchHit,
} from "../../../core/ports/memory-vector-projection.js";

export const MOTE_MEMORY_VECTOR_SCHEMA_VERSION = 1 as const;

function encode(vector: Float32Array): Buffer {
  const buffer = Buffer.allocUnsafe(vector.length * 4);
  for (let index = 0; index < vector.length; index += 1) {
    buffer.writeFloatLE(vector[index]!, index * 4);
  }
  return buffer;
}

function decode(buffer: Buffer, dimensions: number): Float32Array {
  if (buffer.length !== dimensions * 4) {
    throw new Error("mote_vector_blob_dimensions_mismatch");
  }
  const vector = new Float32Array(dimensions);
  for (let index = 0; index < dimensions; index += 1) {
    vector[index] = buffer.readFloatLE(index * 4);
  }
  return vector;
}

export class SqliteMoteMemoryVectorProjection
  implements MoteMemoryVectorProjectionReader {
  private readonly db: DatabaseSync;
  readonly readOnly: boolean;

  constructor(
    path: string,
    options: { readonly readOnly?: boolean } = {},
  ) {
    this.readOnly = options.readOnly === true;
    if (!this.readOnly && path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true });
    }
    this.db = new DatabaseSync(path, { readOnly: this.readOnly });

    if (this.readOnly) {
      this.validateSchema();
      return;
    }

    if (path !== ":memory:") this.db.exec("PRAGMA journal_mode=WAL");
    this.db.exec([
      "CREATE TABLE IF NOT EXISTS mote_vector_meta (",
      "  singleton INTEGER PRIMARY KEY CHECK(singleton=1),",
      "  schema_version INTEGER NOT NULL,",
      "  source_digest TEXT NOT NULL,",
      "  contract_fingerprint TEXT NOT NULL,",
      "  dimensions INTEGER NOT NULL,",
      "  item_count INTEGER NOT NULL,",
      "  built_at TEXT NOT NULL",
      ");",
      "CREATE TABLE IF NOT EXISTS mote_memory_vectors (",
      "  memory_id TEXT PRIMARY KEY,",
      "  content_event_id TEXT NOT NULL,",
      "  vector BLOB NOT NULL",
      ");",
    ].join("\n"));
    this.validateSchema();
  }

  private validateSchema(): void {
    const meta = this.db
      .prepare(
        "SELECT name FROM sqlite_master " +
          "WHERE type='table' AND name='mote_vector_meta'",
      )
      .get() as { name: string } | undefined;
    const vectors = this.db
      .prepare(
        "SELECT name FROM sqlite_master " +
          "WHERE type='table' AND name='mote_memory_vectors'",
      )
      .get() as { name: string } | undefined;
    if (meta === undefined || vectors === undefined) {
      throw new Error("mote_vector_projection_schema_invalid");
    }
  }

  status(input: {
    readonly expectedContract: MoteEmbeddingContract;
    readonly sourceDigest: string;
  }): MoteMemoryVectorProjectionStatus {
    const contract = validateMoteEmbeddingContract(input.expectedContract);
    const fingerprint = moteEmbeddingContractFingerprint(contract);
    const row = this.db.prepare(
      "SELECT schema_version,source_digest,contract_fingerprint," +
        "dimensions,item_count FROM mote_vector_meta WHERE singleton=1",
    ).get() as {
      schema_version: number;
      source_digest: string;
      contract_fingerprint: string;
      dimensions: number;
      item_count: number;
    } | undefined;

    if (row === undefined) {
      return { state: "unavailable", reason: "projection_not_built" };
    }
    if (
      row.schema_version !== MOTE_MEMORY_VECTOR_SCHEMA_VERSION ||
      row.dimensions !== contract.dimensions
    ) {
      return {
        state: "stale",
        itemCount: row.item_count,
        sourceDigest: row.source_digest,
        contractFingerprint: row.contract_fingerprint,
        reason: "contract_changed",
      };
    }
    if (row.contract_fingerprint !== fingerprint) {
      return {
        state: "stale",
        itemCount: row.item_count,
        sourceDigest: row.source_digest,
        contractFingerprint: row.contract_fingerprint,
        reason: "contract_changed",
      };
    }
    if (row.source_digest !== input.sourceDigest) {
      return {
        state: "stale",
        itemCount: row.item_count,
        sourceDigest: row.source_digest,
        contractFingerprint: row.contract_fingerprint,
        reason: "source_changed",
      };
    }
    return {
      state: "ready",
      itemCount: row.item_count,
      sourceDigest: row.source_digest,
      contractFingerprint: row.contract_fingerprint,
    };
  }

  search(input: {
    readonly queryVector: Float32Array;
    readonly expectedContract: MoteEmbeddingContract;
    readonly sourceDigest: string;
    readonly limit: number;
  }): readonly MoteMemoryVectorSearchHit[] {
    if (
      !Number.isSafeInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 512
    ) {
      throw new Error("mote_vector_search_limit_invalid");
    }
    const contract = validateMoteEmbeddingContract(input.expectedContract);
    validateMoteEmbeddingVector(input.queryVector, contract);
    const status = this.status({
      expectedContract: contract,
      sourceDigest: input.sourceDigest,
    });
    if (status.state !== "ready") {
      throw new Error("mote_vector_projection_not_ready:" + status.state);
    }

    const rows = this.db.prepare(
      "SELECT memory_id,vector FROM mote_memory_vectors",
    ).all() as Array<{ memory_id: string; vector: Buffer }>;

    return rows.map((row) => {
      const vector = decode(row.vector, contract.dimensions);
      let similarity = 0;
      for (let index = 0; index < vector.length; index += 1) {
        similarity += vector[index]! * input.queryVector[index]!;
      }
      if (!Number.isFinite(similarity)) {
        throw new Error("mote_vector_similarity_invalid");
      }
      return {
        memoryId: row.memory_id,
        similarity,
      };
    })
      .sort(
        (left, right) =>
          right.similarity - left.similarity ||
          left.memoryId.localeCompare(right.memoryId),
      )
      .slice(0, input.limit);
  }

  replace(input: {
    readonly sourceDigest: string;
    readonly contract: MoteEmbeddingContract;
    readonly entries: readonly {
      readonly memoryId: string;
      readonly contentEventId: string;
      readonly vector: Float32Array;
    }[];
    readonly builtAt: string;
  }): void {
    if (this.readOnly) throw new Error("mote_vector_projection_read_only");
    if (!/^[a-f0-9]{64}$/u.test(input.sourceDigest)) {
      throw new Error("mote_vector_source_digest_invalid");
    }
    const builtMs = Date.parse(input.builtAt);
    if (!Number.isFinite(builtMs)) {
      throw new Error("mote_vector_built_at_invalid");
    }
    const builtAt = new Date(builtMs).toISOString();
    const contract = validateMoteEmbeddingContract(input.contract);
    const fingerprint = moteEmbeddingContractFingerprint(contract);
    const seen = new Set<string>();
    for (const entry of input.entries) {
      if (!entry.memoryId.trim() || seen.has(entry.memoryId)) {
        throw new Error("mote_vector_memory_id_invalid");
      }
      if (!entry.contentEventId.trim()) {
        throw new Error("mote_vector_content_event_id_invalid");
      }
      seen.add(entry.memoryId);
      validateMoteEmbeddingVector(entry.vector, contract);
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec("DELETE FROM mote_memory_vectors");
      const insert = this.db.prepare(
        "INSERT INTO mote_memory_vectors " +
          "(memory_id,content_event_id,vector) VALUES (?,?,?)",
      );
      for (const entry of input.entries) {
        insert.run(
          entry.memoryId,
          entry.contentEventId,
          encode(entry.vector),
        );
      }
      this.db.prepare(
        "INSERT OR REPLACE INTO mote_vector_meta " +
          "(singleton,schema_version,source_digest,contract_fingerprint," +
          "dimensions,item_count,built_at) VALUES (1,?,?,?,?,?,?)",
      ).run(
        MOTE_MEMORY_VECTOR_SCHEMA_VERSION,
        input.sourceDigest,
        fingerprint,
        contract.dimensions,
        input.entries.length,
        builtAt,
      );
      this.db.exec("COMMIT");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}
