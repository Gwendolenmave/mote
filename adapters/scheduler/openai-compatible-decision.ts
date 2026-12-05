import type { MoteSchedulerDecisionPort } from "./mote-wall-clock-scheduler.js";

export interface OpenAICompatibleDecisionOptions {
  readonly endpoint: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

function boundedText(
  value: string,
  field: string,
  max: number,
): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > max) {
    throw new Error("mote_scheduler_" + field + "_invalid");
  }
  return normalized;
}

function responseContent(value: unknown): string {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new Error("mote_scheduler_model_response_invalid");
  }
  const record = value as Record<string, unknown>;
  const choices = record["choices"];
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error("mote_scheduler_model_choices_missing");
  }
  const first = choices[0];
  if (
    typeof first !== "object" ||
    first === null ||
    Array.isArray(first)
  ) {
    throw new Error("mote_scheduler_model_choice_invalid");
  }
  const message = (first as Record<string, unknown>)["message"];
  if (
    typeof message !== "object" ||
    message === null ||
    Array.isArray(message)
  ) {
    throw new Error("mote_scheduler_model_message_invalid");
  }
  const content = (message as Record<string, unknown>)["content"];
  if (typeof content !== "string" || content.length > 16_000) {
    throw new Error("mote_scheduler_model_content_invalid");
  }
  return content;
}

export class OpenAICompatibleDecisionProvider
  implements MoteSchedulerDecisionPort
{
  private readonly endpoint: string;
  private readonly model: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAICompatibleDecisionOptions) {
    const url = new URL(options.endpoint);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("mote_scheduler_endpoint_invalid");
    }
    if (url.username || url.password) {
      throw new Error("mote_scheduler_endpoint_invalid");
    }
    this.endpoint = url.toString();
    this.model = boundedText(options.model, "model", 256);
    this.apiKey = options.apiKey?.trim() || undefined;
    this.timeoutMs = options.timeoutMs ?? 45_000;
    if (
      !Number.isSafeInteger(this.timeoutMs) ||
      this.timeoutMs < 1_000 ||
      this.timeoutMs > 180_000
    ) {
      throw new Error("mote_scheduler_timeout_invalid");
    }
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async ask(
    instruction: string,
    data: unknown,
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.apiKey === undefined
            ? {}
            : { authorization: "Bearer " + this.apiKey }),
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "Return exactly one JSON object. Do not include markdown, " +
                "commentary, or text outside the object.",
            },
            {
              role: "user",
              content:
                boundedText(instruction, "instruction", 8_000) +
                "\n\nDATA:\n" +
                JSON.stringify(data),
            },
          ],
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(
          "mote_scheduler_model_http_" + response.status,
        );
      }
      const raw = await response.text();
      if (raw.length > 256_000) {
        throw new Error("mote_scheduler_model_response_too_large");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw) as unknown;
      } catch {
        throw new Error("mote_scheduler_model_response_invalid_json");
      }
      const content = responseContent(parsed);
      let object: unknown;
      try {
        object = JSON.parse(content) as unknown;
      } catch {
        throw new Error("mote_scheduler_model_content_invalid_json");
      }
      if (
        typeof object !== "object" ||
        object === null ||
        Array.isArray(object)
      ) {
        throw new Error("mote_scheduler_model_object_required");
      }
      return object as Record<string, unknown>;
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error("mote_scheduler_model_timeout");
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
