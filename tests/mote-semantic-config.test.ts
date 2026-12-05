import assert from "node:assert/strict";
import test from "node:test";

import { OpenAiCompatibleMoteEmbeddingProvider } from "../adapters/memory/semantic/openai-compatible-embedding-provider.js";
import {
  MOTE_SEMANTIC_CONFIG_SCHEMA,
  parseMoteSemanticConfig,
} from "../adapters/memory/semantic/semantic-config.js";
import { moteEmbeddingContractFingerprint } from "../core/domain/embedding.js";

const raw = {
  schema: MOTE_SEMANTIC_CONFIG_SCHEMA,
  endpoint: "http://127.0.0.1:8080/v1/embeddings",
  contract: {
    provider: "openai-compatible",
    model: "fixture-model",
    revision: "fixture-rev",
    dimensions: 2,
    normalization: "l2",
    queryRecipe: "e5-query/v1",
    documentRecipe: "e5-document/v1",
  },
  admission: {
    calibrationId: "fixture-calibration-v1",
    vectorOnlyMinSimilarity: 0.6,
    dualHitMinSimilarity: 0.5,
    vectorMinConfidenceSimilarity: 0.9,
    lexicalMinCoverage: 0.5,
    lexicalMinDistinctMatches: 1,
  },
};

test("semantic config binds admission thresholds to exact embedding contract", () => {
  const config = parseMoteSemanticConfig(raw);
  assert.equal(
    config.admission.embeddingContractFingerprint,
    moteEmbeddingContractFingerprint(config.contract),
  );
  assert.equal(config.admission.calibrationId, "fixture-calibration-v1");

  assert.throws(
    () => parseMoteSemanticConfig({
      ...raw,
      admission: {
        ...raw.admission,
        calibrationId: "",
      },
    }),
    /calibration_id_invalid/u,
  );
});

test("OpenAI-compatible adapter applies explicit query/document recipes and validates vectors", async () => {
  const requests: Array<{ input: string[] }> = [];
  const provider = new OpenAiCompatibleMoteEmbeddingProvider({
    endpoint: raw.endpoint,
    contract: parseMoteSemanticConfig(raw).contract,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init.body)) as {
        input: string[];
      };
      requests.push(body);
      return new Response(JSON.stringify({
        data: body.input.map((_, index) => ({
          index,
          embedding: index === 0 ? [1, 0] : [0, 1],
        })),
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  assert.deepEqual(
    Array.from(await provider.embedQuery("hello")),
    [1, 0],
  );
  const documents = await provider.embedDocuments(["first", "second"]);
  assert.deepEqual(Array.from(documents[0]!), [1, 0]);
  assert.deepEqual(Array.from(documents[1]!), [0, 1]);
  assert.deepEqual(requests[0]?.input, ["query: hello"]);
  assert.deepEqual(requests[1]?.input, [
    "passage: first",
    "passage: second",
  ]);
});
