import { resolve } from "node:path";

import type { MoteMemoryCandidateSelector } from "../../../core/services/memory-context-reader.js";
import { createHybridMoteMemorySelector } from "../../../core/services/memory-hybrid-selector.js";
import { OpenAiCompatibleMoteEmbeddingProvider } from "./openai-compatible-embedding-provider.js";
import { readMoteSemanticConfig } from "./semantic-config.js";
import { SqliteMoteMemoryVectorProjection } from "./sqlite-memory-vector-projection.js";

function apiKey(config: ReturnType<typeof readMoteSemanticConfig>): string | undefined {
  if (config.apiKeyEnv === undefined) return undefined;
  const value = process.env[config.apiKeyEnv]?.trim();
  if (!value) {
    throw new Error(
      "mote_semantic_api_key_missing:" + config.apiKeyEnv,
    );
  }
  return value;
}

export function openMoteSemanticSelector(input: {
  readonly configPath: string;
  readonly projectionPath: string;
}): {
  readonly selector: MoteMemoryCandidateSelector;
  readonly close: () => void;
} {
  const config = readMoteSemanticConfig(resolve(input.configPath));
  const projection = new SqliteMoteMemoryVectorProjection(
    resolve(input.projectionPath),
  );
  const provider = new OpenAiCompatibleMoteEmbeddingProvider({
    endpoint: config.endpoint,
    contract: config.contract,
    ...(config.apiKeyEnv === undefined
      ? {}
      : { apiKey: apiKey(config) }),
    ...(config.timeoutMs === undefined
      ? {}
      : { timeoutMs: config.timeoutMs }),
    ...(config.sendDimensions === undefined
      ? {}
      : { sendDimensions: config.sendDimensions }),
  });

  return {
    selector: createHybridMoteMemorySelector({
      provider,
      projection,
      profile: config.admission,
    }),
    close: () => projection.close(),
  };
}

export function createConfiguredMoteEmbeddingProvider(
  configPath: string,
): {
  readonly config: ReturnType<typeof readMoteSemanticConfig>;
  readonly provider: OpenAiCompatibleMoteEmbeddingProvider;
} {
  const config = readMoteSemanticConfig(resolve(configPath));
  return {
    config,
    provider: new OpenAiCompatibleMoteEmbeddingProvider({
      endpoint: config.endpoint,
      contract: config.contract,
      ...(config.apiKeyEnv === undefined
        ? {}
        : { apiKey: apiKey(config) }),
      ...(config.timeoutMs === undefined
        ? {}
        : { timeoutMs: config.timeoutMs }),
      ...(config.sendDimensions === undefined
        ? {}
        : { sendDimensions: config.sendDimensions }),
    }),
  };
}
