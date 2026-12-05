import {
  renderMoteSkillMarkdown,
  type MoteSkillDraft,
  type MoteSkillEvalCase,
} from "../../core/domain/learning.js";
import type {
  MoteSkillEvalExecutor,
  MoteSkillEvalJudge,
  MoteSkillExecutionResult,
  MoteSkillJudgeResult,
  MoteSkillOptimizer,
} from "../../core/services/skill-eval-runner.js";

interface ChatMessage {
  readonly role: "system" | "user";
  readonly content: string;
}

export interface OpenAICompatibleLearningClientOptions {
  readonly endpoint: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
  readonly inputCostPerMillion?: number;
  readonly outputCostPerMillion?: number;
  readonly fetchImpl?: typeof fetch;
}

interface CompletionResult {
  readonly content: string;
  readonly latencyMs: number;
  readonly costUsd: number | null;
}

function bounded(value: string, code: string, max: number): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > max) throw new Error(code);
  return normalized;
}

function price(value: number | undefined): number | null {
  if (value === undefined) return null;
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw new Error("mote_learning_price_invalid");
  }
  return value;
}

function contentFromResponse(value: unknown): string {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new Error("mote_learning_model_response_invalid");
  }
  const choices = (value as Record<string, unknown>)["choices"];
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error("mote_learning_model_choices_missing");
  }
  const first = choices[0];
  if (
    typeof first !== "object" ||
    first === null ||
    Array.isArray(first)
  ) {
    throw new Error("mote_learning_model_choice_invalid");
  }
  const message = (first as Record<string, unknown>)["message"];
  if (
    typeof message !== "object" ||
    message === null ||
    Array.isArray(message)
  ) {
    throw new Error("mote_learning_model_message_invalid");
  }
  const content = (message as Record<string, unknown>)["content"];
  if (typeof content !== "string" || content.length > 300_000) {
    throw new Error("mote_learning_model_content_invalid");
  }
  return content;
}

function usageFromResponse(value: unknown): {
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
} {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    return { promptTokens: null, completionTokens: null };
  }
  const usage = (value as Record<string, unknown>)["usage"];
  if (
    typeof usage !== "object" ||
    usage === null ||
    Array.isArray(usage)
  ) {
    return { promptTokens: null, completionTokens: null };
  }
  const record = usage as Record<string, unknown>;
  const prompt = Number(record["prompt_tokens"]);
  const completion = Number(record["completion_tokens"]);
  return {
    promptTokens:
      Number.isSafeInteger(prompt) && prompt >= 0 ? prompt : null,
    completionTokens:
      Number.isSafeInteger(completion) && completion >= 0
        ? completion
        : null,
  };
}

export class OpenAICompatibleLearningClient {
  readonly model: string;
  private readonly endpoint: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly inputCostPerMillion: number | null;
  private readonly outputCostPerMillion: number | null;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAICompatibleLearningClientOptions) {
    const url = new URL(options.endpoint);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password
    ) {
      throw new Error("mote_learning_endpoint_invalid");
    }
    this.endpoint = url.toString();
    this.model = bounded(options.model, "mote_learning_model_invalid", 256);
    this.apiKey = options.apiKey?.trim() || undefined;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    if (
      !Number.isSafeInteger(this.timeoutMs) ||
      this.timeoutMs < 1_000 ||
      this.timeoutMs > 300_000
    ) {
      throw new Error("mote_learning_timeout_invalid");
    }
    this.inputCostPerMillion = price(options.inputCostPerMillion);
    this.outputCostPerMillion = price(options.outputCostPerMillion);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async complete(
    messages: readonly ChatMessage[],
    json = false,
  ): Promise<CompletionResult> {
    if (messages.length === 0 || messages.length > 16) {
      throw new Error("mote_learning_messages_invalid");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    const started = Date.now();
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
          ...(json ? { response_format: { type: "json_object" } } : {}),
          messages,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error("mote_learning_model_http_" + response.status);
      }
      const raw = await response.text();
      if (raw.length > 1_000_000) {
        throw new Error("mote_learning_model_response_too_large");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw) as unknown;
      } catch {
        throw new Error("mote_learning_model_response_invalid_json");
      }
      const content = contentFromResponse(parsed);
      const usage = usageFromResponse(parsed);
      const costUsd =
        this.inputCostPerMillion === null ||
        this.outputCostPerMillion === null ||
        usage.promptTokens === null ||
        usage.completionTokens === null
          ? null
          : (
              usage.promptTokens * this.inputCostPerMillion +
              usage.completionTokens * this.outputCostPerMillion
            ) / 1_000_000;
      return {
        content,
        latencyMs: Date.now() - started,
        costUsd,
      };
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error("mote_learning_model_timeout");
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

export class OpenAICompatibleSkillExecutor
  implements MoteSkillEvalExecutor
{
  constructor(private readonly client: OpenAICompatibleLearningClient) {}

  async execute(
    skill: MoteSkillDraft,
    evalCase: MoteSkillEvalCase,
  ): Promise<MoteSkillExecutionResult> {
    const rendered = renderMoteSkillMarkdown({
      schemaVersion: 1,
      ...skill,
      revision: 0,
      approvedAt: "1970-01-01T00:00:00.000Z",
      sourceProposalId: "eval-scratch",
    });
    const result = await this.client.complete([
      {
        role: "system",
        content:
          "Follow the supplied Skill exactly. Produce only the task output, " +
          "not analysis of the Skill.",
      },
      {
        role: "user",
        content:
          "SKILL:\n" + rendered + "\n\nTASK INPUT:\n" + evalCase.input,
      },
    ]);
    return {
      output: result.content,
      model: this.client.model,
      latencyMs: result.latencyMs,
      costUsd: result.costUsd,
    };
  }
}

function object(content: string, code: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content) as unknown;
  } catch {
    throw new Error(code);
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed)
  ) {
    throw new Error(code);
  }
  return parsed as Record<string, unknown>;
}

export class OpenAICompatibleEvalJudge
  implements MoteSkillEvalJudge
{
  constructor(private readonly client: OpenAICompatibleLearningClient) {}

  async grade(
    evalCase: MoteSkillEvalCase,
    output: string,
  ): Promise<MoteSkillJudgeResult> {
    const questions =
      evalCase.rubricQuestions?.length
        ? evalCase.rubricQuestions
        : [evalCase.rubric];
    const result = await this.client.complete([
      {
        role: "system",
        content:
          "Grade the work. Return JSON only: " +
          "{questions:[{question,verdict,reason}],passed}. " +
          "Each verdict is PASS or FAIL. passed is true only if every " +
          "question passes. Do not rewrite the answer.",
      },
      {
        role: "user",
        content: [
          "INPUT:",
          evalCase.input,
          "",
          "OUTPUT:",
          output,
          "",
          "GREAT ANSWER:",
          evalCase.greatOutput ?? "(not supplied)",
          "",
          "NOTES:",
          evalCase.notes ?? "(none)",
          "",
          "QUESTIONS:",
          ...questions.map((question, index) =>
            String(index + 1) + ". " + question
          ),
        ].join("\n"),
      },
    ], true);
    const raw = object(result.content, "mote_eval_judge_json_invalid");
    const rawQuestions = raw["questions"];
    if (!Array.isArray(rawQuestions) || rawQuestions.length !== questions.length) {
      throw new Error("mote_eval_judge_questions_invalid");
    }
    const graded = rawQuestions.map((item, index) => {
      if (
        typeof item !== "object" ||
        item === null ||
        Array.isArray(item)
      ) {
        throw new Error("mote_eval_judge_questions_invalid");
      }
      const record = item as Record<string, unknown>;
      const verdict = record["verdict"];
      const reason = String(record["reason"] ?? "").trim();
      if (
        (verdict !== "PASS" && verdict !== "FAIL") ||
        reason.length === 0 ||
        reason.length > 4000
      ) {
        throw new Error("mote_eval_judge_questions_invalid");
      }
      return {
        question: questions[index]!,
        verdict,
        reason,
      } as const;
    });
    const passed = graded.every((entry) => entry.verdict === "PASS");
    if (raw["passed"] !== passed) {
      throw new Error("mote_eval_judge_pass_mismatch");
    }
    return {
      passed,
      model: this.client.model,
      latencyMs: result.latencyMs,
      costUsd: result.costUsd,
      questions: graded,
    };
  }
}

export class OpenAICompatibleSkillOptimizer
  implements MoteSkillOptimizer
{
  constructor(private readonly client: OpenAICompatibleLearningClient) {}

  async revise(input: {
    readonly skill: MoteSkillDraft;
    readonly report: import("../../core/services/skill-eval-runner.js").MoteSkillEvalSuiteReport;
    readonly iteration: number;
  }): Promise<{
    readonly draft: MoteSkillDraft;
    readonly changeSummary: string;
  }> {
    const worst = new Set(input.report.worstCases);
    const failures = input.report.caseResults
      .filter((entry) => worst.has(entry.caseId))
      .map((entry) => ({
        caseId: entry.caseId,
        passRate: entry.passRate,
        runs: entry.runs.map((run) => ({
          passed: run.passed,
          deterministic: run.deterministic,
          judge: run.judge?.questions ?? [],
        })),
      }));
    const result = await this.client.complete([
      {
        role: "system",
        content:
          "Improve exactly one thing in the supplied Skill to address the " +
          "most common failure. Do not change the Skill id. Return JSON only " +
          "with {changeSummary,draft:{id,title,summary,triggers,procedure," +
          "doneCriteria,mistakes,examples}}. Do not edit tests, graders, or " +
          "held-out cases.",
      },
      {
        role: "user",
        content: JSON.stringify({
          iteration: input.iteration,
          skill: input.skill,
          passRate: input.report.passRate,
          unstableCaseRate: input.report.unstableCaseRate,
          failures,
        }),
      },
    ], true);
    const raw = object(result.content, "mote_eval_optimizer_json_invalid");
    const draft = raw["draft"];
    if (
      typeof draft !== "object" ||
      draft === null ||
      Array.isArray(draft)
    ) {
      throw new Error("mote_eval_optimizer_draft_invalid");
    }
    const record = draft as Record<string, unknown>;
    const array = (name: string): readonly string[] => {
      const value = record[name];
      if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
        throw new Error("mote_eval_optimizer_draft_invalid");
      }
      return value;
    };
    return {
      changeSummary: bounded(
        String(raw["changeSummary"] ?? ""),
        "mote_eval_optimizer_summary_invalid",
        4000,
      ),
      draft: {
        id: bounded(
          String(record["id"] ?? ""),
          "mote_eval_optimizer_draft_invalid",
          96,
        ),
        title: bounded(
          String(record["title"] ?? ""),
          "mote_eval_optimizer_draft_invalid",
          160,
        ),
        summary: bounded(
          String(record["summary"] ?? ""),
          "mote_eval_optimizer_draft_invalid",
          1200,
        ),
        triggers: array("triggers"),
        procedure: array("procedure"),
        doneCriteria: array("doneCriteria"),
        mistakes: array("mistakes"),
        examples: array("examples"),
      },
    };
  }
}
