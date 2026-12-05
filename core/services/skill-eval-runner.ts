import { createHash } from "node:crypto";

import {
  scoreMoteSkillEvalOutput,
  validateMoteSkillDraft,
  validateMoteSkillEvalCase,
  type MoteSkillDraft,
  type MoteSkillEvalCase,
} from "../domain/learning.js";

export interface MoteSkillExecutionResult {
  readonly output: string;
  readonly model: string;
  readonly latencyMs: number;
  readonly costUsd: number | null;
}

export interface MoteSkillEvalExecutor {
  execute(
    skill: MoteSkillDraft,
    evalCase: MoteSkillEvalCase,
    repetition: number,
  ): Promise<MoteSkillExecutionResult>;
}

export interface MoteSkillJudgeQuestion {
  readonly question: string;
  readonly verdict: "PASS" | "FAIL";
  readonly reason: string;
}

export interface MoteSkillJudgeResult {
  readonly passed: boolean;
  readonly model: string;
  readonly latencyMs: number;
  readonly costUsd: number | null;
  readonly questions: readonly MoteSkillJudgeQuestion[];
}

export interface MoteSkillEvalJudge {
  grade(
    evalCase: MoteSkillEvalCase,
    output: string,
  ): Promise<MoteSkillJudgeResult>;
}

export interface MoteSkillEvalRunResult {
  readonly repetition: number;
  readonly passed: boolean;
  readonly output: string;
  readonly executorModel: string;
  readonly judgeModel: string | null;
  readonly deterministic: {
    readonly passed: boolean;
    readonly missing: readonly string[];
    readonly forbidden: readonly string[];
  };
  readonly judge: MoteSkillJudgeResult | null;
  readonly latencyMs: number;
  readonly costUsd: number | null;
}

export interface MoteSkillEvalCaseResult {
  readonly caseId: string;
  readonly difficulty: "normal" | "hard";
  readonly heldOut: boolean;
  readonly passRate: number;
  readonly unstable: boolean;
  readonly runs: readonly MoteSkillEvalRunResult[];
}

export interface MoteSkillEvalSuiteReport {
  readonly schemaVersion: 1;
  readonly runId: string;
  readonly skillId: string;
  readonly skillRevision: number | null;
  readonly startedAt: string;
  readonly repetitions: number;
  readonly heldOut: boolean;
  readonly passRate: number;
  readonly unstableCaseRate: number;
  readonly totalCostUsd: number | null;
  readonly averageLatencyMs: number;
  readonly caseResults: readonly MoteSkillEvalCaseResult[];
  readonly worstCases: readonly string[];
}

export interface MoteSkillOptimizationIteration {
  readonly iteration: number;
  readonly beforePassRate: number;
  readonly afterPassRate: number;
  readonly accepted: boolean;
  readonly changeSummary: string;
  readonly reportRunId: string;
}

export interface MoteSkillOptimizationResult {
  readonly finalSkill: MoteSkillDraft;
  readonly trainingReport: MoteSkillEvalSuiteReport;
  readonly heldOutReport: MoteSkillEvalSuiteReport | null;
  readonly iterations: readonly MoteSkillOptimizationIteration[];
}

export interface MoteSkillOptimizer {
  revise(input: {
    readonly skill: MoteSkillDraft;
    readonly report: MoteSkillEvalSuiteReport;
    readonly iteration: number;
  }): Promise<{
    readonly draft: MoteSkillDraft;
    readonly changeSummary: string;
  }>;
}

function instant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_eval_time_invalid");
  return new Date(ms).toISOString();
}

function boundedNumber(
  value: number,
  code: string,
  min: number,
  max: number,
): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(code);
  }
  return value;
}

function validExecution(
  result: MoteSkillExecutionResult,
): MoteSkillExecutionResult {
  if (
    typeof result.output !== "string" ||
    result.output.length === 0 ||
    result.output.length > 200_000
  ) {
    throw new Error("mote_eval_output_invalid");
  }
  const model = result.model.trim();
  if (model.length === 0 || model.length > 256) {
    throw new Error("mote_eval_executor_model_invalid");
  }
  const latencyMs = boundedNumber(
    result.latencyMs,
    "mote_eval_latency_invalid",
    0,
    3_600_000,
  );
  const costUsd =
    result.costUsd === null
      ? null
      : boundedNumber(
          result.costUsd,
          "mote_eval_cost_invalid",
          0,
          1_000_000,
        );
  return { ...result, model, latencyMs, costUsd };
}

function validJudge(
  result: MoteSkillJudgeResult,
): MoteSkillJudgeResult {
  const model = result.model.trim();
  if (model.length === 0 || model.length > 256) {
    throw new Error("mote_eval_judge_model_invalid");
  }
  const questions = result.questions.map((item) => {
    const question = item.question.trim();
    const reason = item.reason.trim();
    if (
      question.length === 0 ||
      question.length > 2000 ||
      reason.length === 0 ||
      reason.length > 4000 ||
      (item.verdict !== "PASS" && item.verdict !== "FAIL")
    ) {
      throw new Error("mote_eval_judge_result_invalid");
    }
    return Object.freeze({
      question,
      verdict: item.verdict,
      reason,
    });
  });
  return Object.freeze({
    passed: result.passed === true,
    model,
    latencyMs: boundedNumber(
      result.latencyMs,
      "mote_eval_judge_latency_invalid",
      0,
      3_600_000,
    ),
    costUsd:
      result.costUsd === null
        ? null
        : boundedNumber(
            result.costUsd,
            "mote_eval_judge_cost_invalid",
            0,
            1_000_000,
          ),
    questions: Object.freeze(questions),
  });
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export async function runMoteSkillEvalSuite(input: {
  readonly skill: MoteSkillDraft & { readonly revision?: number };
  readonly cases: readonly MoteSkillEvalCase[];
  readonly executor: MoteSkillEvalExecutor;
  readonly judge?: MoteSkillEvalJudge;
  readonly repetitions?: number;
  readonly heldOut?: boolean;
  readonly startedAt: string;
}): Promise<MoteSkillEvalSuiteReport> {
  const skill = validateMoteSkillDraft(input.skill);
  const heldOut = input.heldOut === true;
  const repetitions = input.repetitions ?? (heldOut ? 1 : 3);
  if (
    !Number.isSafeInteger(repetitions) ||
    repetitions < 1 ||
    repetitions > 10
  ) {
    throw new Error("mote_eval_repetitions_invalid");
  }
  const cases = input.cases
    .map(validateMoteSkillEvalCase)
    .filter((entry) => entry.heldOut === heldOut);
  if (cases.length === 0) throw new Error("mote_eval_cases_missing");
  const startedAt = instant(input.startedAt);
  const caseResults: MoteSkillEvalCaseResult[] = [];
  let totalLatency = 0;
  let latencyCount = 0;
  let totalCost = 0;
  let hasCost = false;
  let passedRuns = 0;
  let totalRuns = 0;

  for (const evalCase of cases) {
    const runs: MoteSkillEvalRunResult[] = [];
    for (let repetition = 1; repetition <= repetitions; repetition += 1) {
      const execution = validExecution(
        await input.executor.execute(skill, evalCase, repetition),
      );
      const deterministic = scoreMoteSkillEvalOutput(
        evalCase,
        execution.output,
      );
      const judge =
        input.judge === undefined
          ? null
          : validJudge(
              await input.judge.grade(evalCase, execution.output),
            );
      if (judge !== null && judge.model === execution.model) {
        throw new Error("mote_eval_judge_not_independent");
      }
      const passed =
        deterministic.passed && (judge === null || judge.passed);
      const latencyMs =
        execution.latencyMs + (judge?.latencyMs ?? 0);
      const costs = [execution.costUsd, judge?.costUsd ?? null].filter(
        (value): value is number => value !== null,
      );
      const costUsd =
        costs.length === 0
          ? null
          : costs.reduce((sum, value) => sum + value, 0);
      if (costUsd !== null) {
        totalCost += costUsd;
        hasCost = true;
      }
      totalLatency += latencyMs;
      latencyCount += 1;
      passedRuns += passed ? 1 : 0;
      totalRuns += 1;
      runs.push(Object.freeze({
        repetition,
        passed,
        output: execution.output,
        executorModel: execution.model,
        judgeModel: judge?.model ?? null,
        deterministic: Object.freeze({
          passed: deterministic.passed,
          missing: deterministic.missing,
          forbidden: deterministic.forbidden,
        }),
        judge,
        latencyMs,
        costUsd,
      }));
    }
    const passes = runs.filter((run) => run.passed).length;
    const passRate = passes / runs.length;
    caseResults.push(Object.freeze({
      caseId: evalCase.id,
      difficulty: evalCase.difficulty ?? "normal",
      heldOut: evalCase.heldOut,
      passRate,
      unstable: passes > 0 && passes < runs.length,
      runs: Object.freeze(runs),
    }));
  }

  const passRate = passedRuns / totalRuns;
  const unstableCaseRate =
    caseResults.filter((entry) => entry.unstable).length / caseResults.length;
  const worstCases = [...caseResults]
    .sort((left, right) =>
      left.passRate - right.passRate ||
      left.caseId.localeCompare(right.caseId)
    )
    .slice(0, 3)
    .map((entry) => entry.caseId);
  const runId =
    "eval-" +
    hash(JSON.stringify({
      skillId: skill.id,
      revision: input.skill.revision ?? null,
      startedAt,
      heldOut,
      repetitions,
      cases: cases.map((entry) => entry.id),
    })).slice(0, 24);

  return Object.freeze({
    schemaVersion: 1,
    runId,
    skillId: skill.id,
    skillRevision: input.skill.revision ?? null,
    startedAt,
    repetitions,
    heldOut,
    passRate,
    unstableCaseRate,
    totalCostUsd: hasCost ? totalCost : null,
    averageLatencyMs: latencyCount === 0 ? 0 : totalLatency / latencyCount,
    caseResults: Object.freeze(caseResults),
    worstCases: Object.freeze(worstCases),
  });
}

export async function optimizeMoteSkillCandidate(input: {
  readonly skill: MoteSkillDraft;
  readonly cases: readonly MoteSkillEvalCase[];
  readonly executor: MoteSkillEvalExecutor;
  readonly judge?: MoteSkillEvalJudge;
  readonly optimizer: MoteSkillOptimizer;
  readonly startedAt: string;
  readonly maxIterations?: number;
  readonly targetPassRate?: number;
  readonly repetitions?: number;
}): Promise<MoteSkillOptimizationResult> {
  const maxIterations = input.maxIterations ?? 20;
  if (
    !Number.isSafeInteger(maxIterations) ||
    maxIterations < 1 ||
    maxIterations > 20
  ) {
    throw new Error("mote_eval_optimization_iterations_invalid");
  }
  const targetPassRate = input.targetPassRate ?? 0.95;
  if (
    !Number.isFinite(targetPassRate) ||
    targetPassRate <= 0 ||
    targetPassRate > 1
  ) {
    throw new Error("mote_eval_target_invalid");
  }
  let current = validateMoteSkillDraft(input.skill);
  let report = await runMoteSkillEvalSuite({
    skill: current,
    cases: input.cases,
    executor: input.executor,
    ...(input.judge === undefined ? {} : { judge: input.judge }),
    repetitions: input.repetitions ?? 3,
    heldOut: false,
    startedAt: input.startedAt,
  });
  const iterations: MoteSkillOptimizationIteration[] = [];
  for (
    let iteration = 1;
    iteration <= maxIterations && report.passRate < targetPassRate;
    iteration += 1
  ) {
    const revised = await input.optimizer.revise({
      skill: current,
      report,
      iteration,
    });
    const candidate = validateMoteSkillDraft(revised.draft);
    if (candidate.id !== current.id) {
      throw new Error("mote_eval_optimizer_skill_id_changed");
    }
    const next = await runMoteSkillEvalSuite({
      skill: candidate,
      cases: input.cases,
      executor: input.executor,
      ...(input.judge === undefined ? {} : { judge: input.judge }),
      repetitions: input.repetitions ?? 3,
      heldOut: false,
      startedAt: new Date(
        Date.parse(input.startedAt) + iteration,
      ).toISOString(),
    });
    const accepted = next.passRate > report.passRate;
    iterations.push(Object.freeze({
      iteration,
      beforePassRate: report.passRate,
      afterPassRate: next.passRate,
      accepted,
      changeSummary: revised.changeSummary.trim().slice(0, 4000),
      reportRunId: next.runId,
    }));
    if (accepted) {
      current = candidate;
      report = next;
    }
  }

  const heldOutCases = input.cases.filter((entry) => entry.heldOut);
  const heldOutReport =
    heldOutCases.length === 0
      ? null
      : await runMoteSkillEvalSuite({
          skill: current,
          cases: input.cases,
          executor: input.executor,
          ...(input.judge === undefined ? {} : { judge: input.judge }),
          repetitions: 1,
          heldOut: true,
          startedAt: new Date(
            Date.parse(input.startedAt) + maxIterations + 1,
          ).toISOString(),
        });

  return Object.freeze({
    finalSkill: current,
    trainingReport: report,
    heldOutReport,
    iterations: Object.freeze(iterations),
  });
}
