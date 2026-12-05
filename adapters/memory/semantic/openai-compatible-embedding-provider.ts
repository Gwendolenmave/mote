import {
  validateMoteEmbeddingContract,
  validateMoteEmbeddingVector,
  type MoteEmbeddingContract,
} from "../../../core/domain/embedding.js";
import type { MoteEmbeddingProvider } from "../../../core/ports/embedding-provider.js";

export type MoteEmbeddingFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

function applyRecipe(recipe: string, value: string): string {
  switch (recipe) {
    case "identity/v1":
      return value;
    case "e5-query/v1":
      return "query: " + value;
    case "e5-document/v1":
      return "passage: " + value;
    default:
      throw new Error("mote_embedding_recipe_unsupported:" + recipe);
  }
}

function vector(raw: unknown, contract: MoteEmbeddingContract): Float32Array {
  if (
    !Array.isArray(raw) ||
    raw.length !== contract.dimensions ||
    raw.some((value) => typeof value !== "number" || !Number.isFinite(value))
  ) {
    throw new Error("mote_embedding_response_vector_invalid");
  }
  return validateMoteEmbeddingVector(
    Float32Array.from(raw as number[]),
    contract,
  );
}

export class OpenAiCompatibleMoteEmbeddingProvider
  implements MoteEmbeddingProvider {
  private readonly contractValue: MoteEmbeddingContract;
  private readonly fetchImpl: MoteEmbeddingFetch;

  constructor(private readonly options: {
    readonly endpoint: string;
    readonly apiKey?: string;
    readonly contract: MoteEmbeddingContract;
    readonly timeoutMs?: number;
    readonly sendDimensions?: boolean;
    readonly fetchImpl?: MoteEmbeddingFetch;
  }) {
    this.contractValue = validateMoteEmbeddingContract(options.contract);
    const url = new URL(options.endpoint);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("mote_embedding_endpoint_invalid");
    }
    if (url.username || url.password) {
      throw new Error("mote_embedding_endpoint_credentials_forbidden");
    }
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  contract(): MoteEmbeddingContract {
    return this.contractValue;
  }

  async embedQuery(text: string): Promise<Float32Array> {
    const values = await this.embed(
      [applyRecipe(this.contractValue.queryRecipe, text)],
    );
    return values[0]!;
  }

  async embedDocuments(
    texts: readonly string[],
  ): Promise<readonly Float32Array[]> {
    if (texts.length === 0) return [];
    return this.embed(
      texts.map((text) =>
        applyRecipe(this.contractValue.documentRecipe, text)
      ),
    );
  }

  private async embed(
    input: readonly string[],
  ): Promise<readonly Float32Array[]> {
    if (
      input.length === 0 ||
      input.length > 256 ||
      input.some((text) => text.trim().length === 0 || text.length > 64_000)
    ) {
      throw new Error("mote_embedding_input_invalid");
    }

    const timeoutMs = this.options.timeoutMs ?? 15_000;
    if (
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 250 ||
      timeoutMs > 120_000
    ) {
      throw new Error("mote_embedding_timeout_invalid");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(this.options.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.options.apiKey === undefined
            ? {}
            : { authorization: "Bearer " + this.options.apiKey }),
        },
        body: JSON.stringify({
          model: this.contractValue.model,
          input,
          ...(this.options.sendDimensions === false
            ? {}
            : { dimensions: this.contractValue.dimensions }),
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(
          "mote_embedding_http_" + String(response.status),
        );
      }
      const payload = await response.json() as {
        data?: Array<{
          index?: number;
          embedding?: unknown;
        }>;
      };
      if (!Array.isArray(payload.data) || payload.data.length !== input.length) {
        throw new Error("mote_embedding_response_count_invalid");
      }
      const ordered = [...payload.data].sort(
        (left, right) =>
          (left.index ?? 0) - (right.index ?? 0),
      );
      return ordered.map((entry) =>
        vector(entry.embedding, this.contractValue)
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
