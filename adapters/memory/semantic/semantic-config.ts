import { readFileSync } from "node:fs";

import {
  moteEmbeddingContractFingerprint,
  validateMoteEmbeddingContract,
  type MoteEmbeddingContract,
} from "../../../core/domain/embedding.js";
import {
  MOTE_MEMORY_ADMISSION_PROFILE_SCHEMA,
  validateMoteMemoryAdmissionProfile,
  type MoteMemoryAdmissionProfile,
} from "../../../core/services/memory-admission.js";

export const MOTE_SEMANTIC_CONFIG_SCHEMA =
  "mote-semantic-config-v1" as const;

export interface MoteSemanticConfig {
  readonly schema: typeof MOTE_SEMANTIC_CONFIG_SCHEMA;
  readonly endpoint: string;
  readonly apiKeyEnv?: string;
  readonly timeoutMs?: number;
  readonly sendDimensions?: boolean;
  readonly contract: MoteEmbeddingContract;
  readonly admission: MoteMemoryAdmissionProfile & {
    readonly calibrationId: string;
  };
}

function object(value: unknown, code: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(code);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, code: string, max = 512): string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.length > max
  ) {
    throw new Error(code);
  }
  return value.trim();
}

export function parseMoteSemanticConfig(raw: unknown): MoteSemanticConfig {
  const root = object(raw, "mote_semantic_config_invalid");
  if (root["schema"] !== MOTE_SEMANTIC_CONFIG_SCHEMA) {
    throw new Error("mote_semantic_config_schema_invalid");
  }

  const contractRaw = object(
    root["contract"],
    "mote_semantic_contract_invalid",
  );
  const contract = validateMoteEmbeddingContract({
    provider: text(contractRaw["provider"], "mote_semantic_provider_invalid", 128),
    model: text(contractRaw["model"], "mote_semantic_model_invalid", 256),
    revision: text(contractRaw["revision"], "mote_semantic_revision_invalid", 256),
    dimensions: Number(contractRaw["dimensions"]),
    normalization: contractRaw["normalization"] as "l2",
    queryRecipe: text(contractRaw["queryRecipe"], "mote_semantic_query_recipe_invalid", 128),
    documentRecipe: text(
      contractRaw["documentRecipe"],
      "mote_semantic_document_recipe_invalid",
      128,
    ),
  });

  const admissionRaw = object(
    root["admission"],
    "mote_semantic_admission_invalid",
  );
  const calibrationId = text(
    admissionRaw["calibrationId"],
    "mote_semantic_calibration_id_invalid",
    256,
  );
  const admission = validateMoteMemoryAdmissionProfile({
    schema: MOTE_MEMORY_ADMISSION_PROFILE_SCHEMA,
    embeddingContractFingerprint:
      moteEmbeddingContractFingerprint(contract),
    vectorOnlyMinSimilarity: Number(
      admissionRaw["vectorOnlyMinSimilarity"],
    ),
    dualHitMinSimilarity: Number(
      admissionRaw["dualHitMinSimilarity"],
    ),
    vectorMinConfidenceSimilarity: Number(
      admissionRaw["vectorMinConfidenceSimilarity"],
    ),
    lexicalMinCoverage: Number(
      admissionRaw["lexicalMinCoverage"],
    ),
    lexicalMinDistinctMatches: Number(
      admissionRaw["lexicalMinDistinctMatches"],
    ),
  });

  const endpoint = text(
    root["endpoint"],
    "mote_semantic_endpoint_invalid",
    2048,
  );
  const url = new URL(endpoint);
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password
  ) {
    throw new Error("mote_semantic_endpoint_invalid");
  }

  const apiKeyEnv = root["apiKeyEnv"] === undefined
    ? undefined
    : text(root["apiKeyEnv"], "mote_semantic_api_key_env_invalid", 128);
  if (
    apiKeyEnv !== undefined &&
    !/^[A-Z_][A-Z0-9_]{0,127}$/u.test(apiKeyEnv)
  ) {
    throw new Error("mote_semantic_api_key_env_invalid");
  }

  const timeoutMs = root["timeoutMs"] === undefined
    ? undefined
    : Number(root["timeoutMs"]);
  if (
    timeoutMs !== undefined &&
    (
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 250 ||
      timeoutMs > 120_000
    )
  ) {
    throw new Error("mote_semantic_timeout_invalid");
  }

  const sendDimensions = root["sendDimensions"];
  if (
    sendDimensions !== undefined &&
    typeof sendDimensions !== "boolean"
  ) {
    throw new Error("mote_semantic_send_dimensions_invalid");
  }

  return {
    schema: MOTE_SEMANTIC_CONFIG_SCHEMA,
    endpoint,
    ...(apiKeyEnv === undefined ? {} : { apiKeyEnv }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(sendDimensions === undefined ? {} : { sendDimensions }),
    contract,
    admission: {
      ...admission,
      calibrationId,
    },
  };
}

export function readMoteSemanticConfig(path: string): MoteSemanticConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch {
    throw new Error("mote_semantic_config_unreadable");
  }
  return parseMoteSemanticConfig(raw);
}
