import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  buildMoteLearningProposal,
  scoreMoteSkillEvalOutput,
  type MoteSkillEvalCase,
} from "../../../core/domain/learning.js";
import { foldMoteMemoryEvents } from "../../../core/domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../../../core/domain/memory-governance.js";
import { buildMoteMemoryView } from "../../../core/services/memory-view.js";
import {
  createMoteBrief,
  transitionMoteBrief,
  type MoteBriefDraft,
} from "../../../core/domain/brief.js";
import {
  createOwnerTasteEntry,
} from "../../../core/domain/taste.js";
import { createMoteAgencyPolicy } from "../../../core/domain/agency.js";
import {
  optimizeMoteSkillCandidate,
  runMoteSkillEvalSuite,
} from "../../../core/services/skill-eval-runner.js";
import { reflectMoteWorkLearning } from "../../../core/services/work-reflection.js";
import { reviewWithMoteTaste } from "../../../core/services/taste-review.js";
import { buildMotePortableBrain } from "../../../core/services/portable-brain.js";
import { FilesystemMoteLearningStore } from "../../learning/filesystem-mote-learning-store.js";
import { FilesystemMoteWorkLearningStore } from "../../learning/filesystem-mote-work-store.js";
import {
  OpenAICompatibleEvalJudge,
  OpenAICompatibleLearningClient,
  OpenAICompatibleSkillExecutor,
  OpenAICompatibleSkillOptimizer,
} from "../../learning/openai-compatible-learning.js";
import { readMoteLearningEvidence } from "../../learning/mote-learning-evidence.js";
import { runMoteWorkLearningReflection } from "../../learning/work-learning-lane.js";
import { SqliteMoteProjectStore } from "../../projects/sqlite/mote-project-store.js";
import { OpenAICompatibleDecisionProvider } from "../../scheduler/openai-compatible-decision.js";
import { MoteLocalRuntime } from "./local-runtime.js";

interface CommonOptions {
  vault: string;
}

function usage(): string {
  return [
    "Usage:",
    "  npm run mote:learn -- status [--vault <path>]",
    "  npm run mote:learn -- list [--vault <path>]",
    "  npm run mote:learn -- approve <skill-proposal-id> [--vault <path>]",
    "  npm run mote:learn -- skills [--vault <path>]",
    "  npm run mote:learn -- reflect --endpoint <url> --model <id> [--vault <path>]",
    "  npm run mote:learn -- memory-approve <suggestion-id> [--vault <path>]",
    "  npm run mote:learn -- brief-add --file <json> [--vault <path>]",
    "  npm run mote:learn -- brief-activate <brief-id> [--vault <path>]",
    "  npm run mote:learn -- brief-complete <brief-id> --file <json> [--vault <path>]",
    "  npm run mote:learn -- briefs [--vault <path>]",
    "  npm run mote:learn -- taste-add --file <json> [--vault <path>]",
    "  npm run mote:learn -- taste-approve <proposal-id> [--vault <path>]",
    "  npm run mote:learn -- taste-list [--vault <path>]",
    "  npm run mote:learn -- taste-review --file <text> --endpoint <url> --model <id> [--vault <path>]",
    "  npm run mote:learn -- agency-set --file <json> [--vault <path>]",
    "  npm run mote:learn -- agency-show [--vault <path>]",
    "  npm run mote:learn -- eval-add --file <json> [--vault <path>]",
    "  npm run mote:learn -- eval-score --skill <id> --case <id> --output-file <path> [--vault <path>]",
    "  npm run mote:learn -- eval-run --skill <id> --endpoint <url> --model <id> --judge-endpoint <url> --judge-model <id> [--repetitions 3]",
    "  npm run mote:learn -- eval-optimize --skill <id> --endpoint <url> --model <id> --judge-endpoint <url> --judge-model <id> --optimizer-endpoint <url> --optimizer-model <id>",
    "  npm run mote:learn -- eval-results --skill <id> [--vault <path>]",
    "  npm run mote:learn -- export --out <dir> [--full] [--query <text>] [--vault <path>] [--persona <path>] [--agent <id>]",
    "",
    "Environment:",
    "  MOTE_LEARNING_API_KEY        reflection / taste reviewer token",
    "  MOTE_EVAL_API_KEY            skill execution token",
    "  MOTE_EVAL_JUDGE_API_KEY      independent judge token",
    "  MOTE_EVAL_OPTIMIZER_API_KEY  skill optimizer token",
  ].join("\n");
}

function value(argv: readonly string[], index: number, flag: string): string {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("--")) {
    throw new Error("missing value for " + flag);
  }
  return next;
}

function flagValue(
  argv: readonly string[],
  flag: string,
): string | undefined {
  const index = argv.indexOf(flag);
  return index < 0 ? undefined : value(argv, index, flag);
}

function common(argv: readonly string[]): CommonOptions {
  return {
    vault: resolve(
      flagValue(argv, "--vault") ?? resolve(process.cwd(), ".mote"),
    ),
  };
}

function jsonFile<T>(path: string): T {
  return JSON.parse(readFileSync(resolve(path), "utf8")) as T;
}

function proposalStatus(
  learning: FilesystemMoteLearningStore,
  work: FilesystemMoteWorkLearningStore,
) {
  const proposals = learning.listProposals();
  const skills = learning.readSkills();
  const evals = learning.readEvalCases();
  const tasteProposals = work.readTasteProposals();
  const memorySuggestions = work.readMemorySuggestions();
  return {
    skillProposals: proposals.length,
    skillCandidates: proposals.filter((entry) => entry.status === "candidate").length,
    activeSkills: skills.length,
    evalCases: evals.length,
    heldOutEvalCases: evals.filter((entry) => entry.heldOut).length,
    briefs: work.readBriefs().length,
    tasteEntries: work.readTasteEntries().length,
    tasteCandidates: tasteProposals.filter((entry) => entry.status === "candidate").length,
    memorySuggestionCandidates: memorySuggestions.filter((entry) => entry.status === "candidate").length,
    agencyPolicy: work.readAgencyPolicy() !== null,
  };
}

function ensureEmptyDestination(path: string): void {
  if (!existsSync(path)) {
    mkdirSync(path, { recursive: true });
    return;
  }
  if (!statSync(path).isDirectory() || readdirSync(path).length > 0) {
    throw new Error("mote_portable_brain_destination_not_empty");
  }
}

function runtimeForVault(
  vault: string,
  personaRoot = resolve(process.cwd(), "personas", "arti"),
  agentId = "arti",
): MoteLocalRuntime {
  return new MoteLocalRuntime({
    memoryDbPath: join(vault, "memory.sqlite"),
    currentDbPath: join(vault, "current.sqlite"),
    interestDbPath: join(vault, "interests.sqlite"),
    episodeDbPath: join(vault, "episodes.sqlite"),
    episodeProductionDbPath: join(vault, "episode-production.sqlite"),
    continuityDbPath: join(vault, "continuity.sqlite"),
    evidenceDbPath: join(vault, "evidence.sqlite"),
    memoryMaintenanceDbPath: join(vault, "memory-maintenance.sqlite"),
    personaRoot,
    agentId,
  });
}

function learningClient(input: {
  readonly endpoint: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly inputPrice?: string;
  readonly outputPrice?: string;
}): OpenAICompatibleLearningClient {
  return new OpenAICompatibleLearningClient({
    endpoint: input.endpoint,
    model: input.model,
    ...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
    ...(input.inputPrice === undefined
      ? {}
      : { inputCostPerMillion: Number(input.inputPrice) }),
    ...(input.outputPrice === undefined
      ? {}
      : { outputCostPerMillion: Number(input.outputPrice) }),
  });
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const command = argv[0];
  if (command === undefined || command === "--help" || command === "-h") {
    process.stdout.write(usage() + "\n");
    return;
  }
  const { vault } = common(argv.slice(1));
  const learning = new FilesystemMoteLearningStore(vault);
  const work = new FilesystemMoteWorkLearningStore(vault);

  try {
  if (command === "status") {
    process.stdout.write(JSON.stringify({
      command: "status",
      vault,
      ...proposalStatus(learning, work),
    }, null, 2) + "\n");
    return;
  }

  if (command === "list") {
    process.stdout.write(JSON.stringify({
      skills: learning.listProposals(),
      taste: work.readTasteProposals(),
      memory: work.readMemorySuggestions(),
    }, null, 2) + "\n");
    return;
  }

  if (command === "skills") {
    process.stdout.write(JSON.stringify(learning.readSkills(), null, 2) + "\n");
    return;
  }

  if (command === "approve") {
    const proposalId = argv[1];
    if (proposalId === undefined || proposalId.startsWith("--")) {
      throw new Error("proposal id is required");
    }
    const record = learning.approveProposal(
      proposalId,
      new Date().toISOString(),
    );
    process.stdout.write(JSON.stringify({
      status: "approved",
      skill: record,
    }, null, 2) + "\n");
    return;
  }

  if (command === "reflect") {
    const endpoint = flagValue(argv, "--endpoint");
    const model = flagValue(argv, "--model");
    if (endpoint === undefined || model === undefined) {
      throw new Error("--endpoint and --model are required for reflect");
    }
    const provider = new OpenAICompatibleDecisionProvider({
      endpoint,
      model,
      ...(process.env.MOTE_LEARNING_API_KEY === undefined
        ? {}
        : { apiKey: process.env.MOTE_LEARNING_API_KEY }),
    });
    const nowIso = new Date().toISOString();
    const lane = await runMoteWorkLearningReflection({
      vault,
      date: nowIso.slice(0, 10),
      provider,
      nowIso,
    });
    process.stdout.write(JSON.stringify({
      status: lane.status,
      evidenceCount: lane.evidenceCount,
      corrections: lane.report?.corrections ?? [],
      repeatedRequests: lane.report?.repeatedRequests ?? [],
      repeatedJobs: lane.report?.repeatedJobs ?? [],
      skillProposals: lane.report?.skillProposals.length ?? 0,
      tasteProposals: lane.report?.tasteProposals.length ?? 0,
      memorySuggestions: lane.report?.memorySuggestions.length ?? 0,
    }, null, 2) + "\n");
    return;
  }

  if (command === "memory-approve") {
    const id = argv[1];
    if (id === undefined || id.startsWith("--")) {
      throw new Error("memory suggestion id is required");
    }
    const suggestion = work.readMemorySuggestion(id);
    const runtime = runtimeForVault(vault);
    try {
      const receipt = runtime.proposeMemory(suggestion.body);
      work.recordMemorySuggestionSubmission({
        suggestionId: suggestion.suggestionId,
        receipt,
        submittedAt: new Date().toISOString(),
      });
      process.stdout.write(JSON.stringify({
        status: "submitted_to_memory_authority",
        suggestion,
        receipt,
      }, null, 2) + "\n");
    } finally {
      runtime.close();
    }
    return;
  }

  if (command === "brief-add") {
    const path = flagValue(argv, "--file");
    if (path === undefined) throw new Error("--file is required");
    const draft = jsonFile<MoteBriefDraft>(path);
    const brief = createMoteBrief({
      createdAt: new Date().toISOString(),
      draft,
    });
    process.stdout.write(
      JSON.stringify(work.putBrief(brief), null, 2) + "\n",
    );
    return;
  }

  if (command === "brief-activate") {
    const id = argv[1];
    if (id === undefined || id.startsWith("--")) {
      throw new Error("brief id is required");
    }
    const current = work.readBrief(id);
    const updated = transitionMoteBrief(current, { status: "active" });
    process.stdout.write(
      JSON.stringify(work.updateBrief(updated), null, 2) + "\n",
    );
    return;
  }

  if (command === "brief-complete") {
    const id = argv[1];
    const path = flagValue(argv, "--file");
    if (
      id === undefined ||
      id.startsWith("--") ||
      path === undefined
    ) {
      throw new Error("brief id and --file are required");
    }
    const current = work.readBrief(id);
    const active =
      current.status === "draft"
        ? transitionMoteBrief(current, { status: "active" })
        : current;
    const result = jsonFile<{
      resultSummary: string;
      resultRefs?: readonly string[];
      failedAttempts?: readonly string[];
      decisions?: readonly { text: string; reason: string }[];
    }>(path);
    const completed = transitionMoteBrief(active, {
      status: "completed",
      resultSummary: result.resultSummary,
      resultRefs: result.resultRefs ?? [],
      failedAttempts: result.failedAttempts ?? [],
      decisions: result.decisions ?? [],
    });
    process.stdout.write(
      JSON.stringify(work.updateBrief(completed), null, 2) + "\n",
    );
    return;
  }

  if (command === "briefs") {
    process.stdout.write(
      JSON.stringify(work.readBriefs(), null, 2) + "\n",
    );
    return;
  }

  if (command === "taste-add") {
    const path = flagValue(argv, "--file");
    if (path === undefined) throw new Error("--file is required");
    const input = jsonFile<{
      kind: "love" | "hate" | "always" | "never" | "bar";
      text: string;
      reason: string;
      sourceRefs?: readonly string[];
    }>(path);
    const entry = createOwnerTasteEntry({
      ...input,
      createdAt: new Date().toISOString(),
    });
    process.stdout.write(
      JSON.stringify(work.putTasteEntry(entry), null, 2) + "\n",
    );
    return;
  }

  if (command === "taste-approve") {
    const id = argv[1];
    if (id === undefined || id.startsWith("--")) {
      throw new Error("taste proposal id is required");
    }
    process.stdout.write(JSON.stringify({
      status: "approved",
      entry: work.approveTasteProposal(id, new Date().toISOString()),
    }, null, 2) + "\n");
    return;
  }

  if (command === "taste-list") {
    process.stdout.write(JSON.stringify({
      entries: work.readTasteEntries(),
      proposals: work.readTasteProposals(),
    }, null, 2) + "\n");
    return;
  }

  if (command === "taste-review") {
    const path = flagValue(argv, "--file");
    const endpoint = flagValue(argv, "--endpoint");
    const model = flagValue(argv, "--model");
    if (
      path === undefined ||
      endpoint === undefined ||
      model === undefined
    ) {
      throw new Error("--file, --endpoint and --model are required");
    }
    const provider = new OpenAICompatibleDecisionProvider({
      endpoint,
      model,
      ...(process.env.MOTE_LEARNING_API_KEY === undefined
        ? {}
        : { apiKey: process.env.MOTE_LEARNING_API_KEY }),
    });
    const result = await reviewWithMoteTaste({
      entries: work.readTasteEntries(),
      work: readFileSync(resolve(path), "utf8"),
      provider,
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return;
  }

  if (command === "agency-set") {
    const path = flagValue(argv, "--file");
    if (path === undefined) throw new Error("--file is required");
    const input = jsonFile<{
      mayDecideAlone: readonly string[];
      askFirst: readonly string[];
    }>(path);
    const current = work.readAgencyPolicy();
    const policy = createMoteAgencyPolicy({
      mayDecideAlone: input.mayDecideAlone,
      askFirst: input.askFirst,
      updatedAt: new Date().toISOString(),
      revision: (current?.revision ?? 0) + 1,
    });
    process.stdout.write(
      JSON.stringify(work.putAgencyPolicy(policy), null, 2) + "\n",
    );
    return;
  }

  if (command === "agency-show") {
    process.stdout.write(
      JSON.stringify(work.readAgencyPolicy(), null, 2) + "\n",
    );
    return;
  }

  if (command === "eval-add") {
    const path = flagValue(argv, "--file");
    if (path === undefined) throw new Error("--file is required");
    const evalCase = jsonFile<MoteSkillEvalCase>(path);
    process.stdout.write(
      JSON.stringify(learning.putEvalCase(evalCase), null, 2) + "\n",
    );
    return;
  }

  if (command === "eval-score") {
    const skill = flagValue(argv, "--skill");
    const caseId = flagValue(argv, "--case");
    const outputFile = flagValue(argv, "--output-file");
    if (
      skill === undefined ||
      caseId === undefined ||
      outputFile === undefined
    ) {
      throw new Error("--skill, --case and --output-file are required");
    }
    const evalCase = learning.readEvalCases(skill).find(
      (entry) => entry.id === caseId,
    );
    if (evalCase === undefined) throw new Error("mote_skill_eval_missing");
    const output = readFileSync(resolve(outputFile), "utf8");
    process.stdout.write(
      JSON.stringify(scoreMoteSkillEvalOutput(evalCase, output), null, 2) +
        "\n",
    );
    return;
  }

  if (command === "eval-run" || command === "eval-optimize") {
    const skillId = flagValue(argv, "--skill");
    const endpoint = flagValue(argv, "--endpoint");
    const model = flagValue(argv, "--model");
    const judgeEndpoint = flagValue(argv, "--judge-endpoint");
    const judgeModel = flagValue(argv, "--judge-model");
    if (
      skillId === undefined ||
      endpoint === undefined ||
      model === undefined ||
      judgeEndpoint === undefined ||
      judgeModel === undefined
    ) {
      throw new Error(
        "--skill, --endpoint, --model, --judge-endpoint and --judge-model are required",
      );
    }
    const skill = learning.readSkills().find((entry) => entry.id === skillId);
    if (skill === undefined) throw new Error("mote_skill_missing");
    const cases = learning.readEvalCases(skillId);
    const executor = new OpenAICompatibleSkillExecutor(
      learningClient({
        endpoint,
        model,
        apiKey: process.env.MOTE_EVAL_API_KEY,
        inputPrice: flagValue(argv, "--input-price"),
        outputPrice: flagValue(argv, "--output-price"),
      }),
    );
    const judge = new OpenAICompatibleEvalJudge(
      learningClient({
        endpoint: judgeEndpoint,
        model: judgeModel,
        apiKey: process.env.MOTE_EVAL_JUDGE_API_KEY,
        inputPrice: flagValue(argv, "--judge-input-price"),
        outputPrice: flagValue(argv, "--judge-output-price"),
      }),
    );
    const repetitions = Number(flagValue(argv, "--repetitions") ?? "3");
    const startedAt = new Date().toISOString();

    if (command === "eval-run") {
      const report = await runMoteSkillEvalSuite({
        skill,
        cases,
        executor,
        judge,
        repetitions,
        heldOut: false,
        startedAt,
      });
      work.putEvalResult(report);
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
      return;
    }

    const optimizerEndpoint = flagValue(argv, "--optimizer-endpoint");
    const optimizerModel = flagValue(argv, "--optimizer-model");
    if (
      optimizerEndpoint === undefined ||
      optimizerModel === undefined
    ) {
      throw new Error(
        "--optimizer-endpoint and --optimizer-model are required",
      );
    }
    const optimizer = new OpenAICompatibleSkillOptimizer(
      learningClient({
        endpoint: optimizerEndpoint,
        model: optimizerModel,
        apiKey: process.env.MOTE_EVAL_OPTIMIZER_API_KEY,
      }),
    );
    const result = await optimizeMoteSkillCandidate({
      skill,
      cases,
      executor,
      judge,
      optimizer,
      startedAt,
      repetitions,
      maxIterations: Number(flagValue(argv, "--max-iterations") ?? "20"),
      targetPassRate: Number(flagValue(argv, "--target") ?? "0.95"),
    });
    work.putEvalResult(result.trainingReport);
    if (result.heldOutReport !== null) {
      work.putEvalResult(result.heldOutReport);
    }
    const proposal = buildMoteLearningProposal({
      createdAt: new Date().toISOString(),
      rationale:
        "Eval-guided optimization candidate. Accepted iterations: " +
        result.iterations.filter((entry) => entry.accepted).length +
        "; training pass rate: " +
        result.trainingReport.passRate.toFixed(4) +
        (result.heldOutReport === null
          ? ""
          : "; held-out pass rate: " +
            result.heldOutReport.passRate.toFixed(4)),
      evidenceRefs: [
        {
          kind: "other",
          id: result.trainingReport.runId,
          versionHash: null,
        },
      ],
      draft: result.finalSkill,
    });
    const receipt = learning.submitProposal(proposal);
    process.stdout.write(JSON.stringify({
      optimization: result,
      skillProposal: receipt,
    }, null, 2) + "\n");
    return;
  }

  if (command === "eval-results") {
    const skill = flagValue(argv, "--skill");
    if (skill === undefined) throw new Error("--skill is required");
    process.stdout.write(
      JSON.stringify(work.readEvalResults(skill), null, 2) + "\n",
    );
    return;
  }

  if (command === "export") {
    const outValue = flagValue(argv, "--out");
    if (outValue === undefined) throw new Error("--out is required");
    const out = resolve(outValue);
    const query = flagValue(argv, "--query") ?? "portable continuity export";
    const personaRoot = resolve(
      flagValue(argv, "--persona") ??
        resolve(process.cwd(), "personas", "arti"),
    );
    const agentId = (flagValue(argv, "--agent") ?? "arti").trim();
    ensureEmptyDestination(out);
    const runtime = runtimeForVault(vault, personaRoot, agentId);
    try {
      const nowIso = new Date().toISOString();
      const envelope = await runtime.buildTurn({
        query,
        nowIso,
        activeScopes: [],
        activeModes: [],
      });
      const full = argv.includes("--full");
      let fullState:
        | import("../../../core/services/portable-brain.js").MotePortableFullState
        | undefined;
      let projectsStore: SqliteMoteProjectStore | null = null;
      if (full) {
        const snapshot = runtime.memoryStore.read();
        const governance = foldMoteMemoryGovernance(snapshot.governanceEvents);
        const memoryView = buildMoteMemoryView({
          memory: foldMoteMemoryEvents(snapshot.memoryEvents),
          governance,
          activeScopes: [],
          agentId,
          nowIso,
        });
        const memory = memoryView.records
          .filter((entry) =>
            entry.visibility.kind === "shared" &&
            entry.lifecycle === "active" &&
            entry.approvalState !== "candidate" &&
            entry.sealState === "unsealed" &&
            entry.retrievalOverride !== false &&
            entry.scope.kind !== "session" &&
            (entry.expiresAt === null || Date.parse(entry.expiresAt) > Date.parse(nowIso)) &&
            (entry.eligible || entry.eligibilityReason === "scope_not_active")
          )
          .map((entry) => ({
            id: entry.memoryId,
            title: entry.title,
            body: entry.content,
            scope:
              entry.scope.kind === "global"
                ? { kind: "global" }
                : { kind: entry.scope.kind, id: entry.scope.id },
          }));
        const projectPath = join(vault, "projects.sqlite");
        const projects = existsSync(projectPath)
          ? (() => {
              projectsStore = new SqliteMoteProjectStore(projectPath);
              return projectsStore.readProjects().map((entry) => ({
                id: entry.projectId,
                name: entry.name,
                status: entry.status,
              }));
            })()
          : [];
        fullState = {
          priors: [...governance.priors.values()]
            .filter((entry) =>
              entry.expiresAt === null ||
              Date.parse(entry.expiresAt) > Date.parse(nowIso)
            )
            .map((entry) => ({
              key: entry.key,
              version: entry.version,
              body: entry.body,
              changelog: entry.changelog,
              expiresAt: entry.expiresAt,
            })),
          memory,
          current: runtime.currentStore.read(nowIso).map((entry) => ({
            id: entry.id,
            value: entry.value,
            validFrom: entry.validFrom,
            validUntil: entry.validUntil,
          })),
          interests:
            runtime.interestStore?.readInterests()
              .filter((entry) => entry.status === "active")
              .map((entry) => ({
                id: entry.id,
                topic: entry.topic,
                origin: entry.origin.kind,
              })) ?? [],
          projects,
          episodes:
            runtime.episodeStore?.readAll()
              .filter((entry) => entry.lifecycle === "active")
              .map((entry) => ({
                id: entry.episodeId,
                title: entry.snapshot.title,
                summary: entry.snapshot.summary,
                startedAt: entry.snapshot.startedAt,
                endedAt: entry.snapshot.endedAt,
                scope:
                  entry.snapshot.scope.kind === "global"
                    ? "global"
                    : entry.snapshot.scope.kind + ":" + entry.snapshot.scope.id,
                authority: entry.authority,
                revision: entry.snapshot.revision,
              })) ?? [],
          journals:
            runtime.continuityStore?.readLatestJournals(365).map((entry) => ({
              date: entry.target.date,
              body: entry.body,
            })) ?? [],
        };
      }
      const bundle = buildMotePortableBrain({
        envelope,
        skills: learning.readSkills(),
        briefs: work.readBriefs(),
        taste: work.readTasteEntries(),
        evalCases: learning.readEvalCases(),
        agency: work.readAgencyPolicy(),
        ...(fullState === undefined ? {} : { fullState }),
        generatedAt: nowIso,
      });
      projectsStore?.close();
      for (const entry of bundle.files) {
        const target = join(out, entry.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, entry.content, "utf8");
      }
      process.stdout.write(JSON.stringify({
        status: "exported",
        output: out,
        fileCount: bundle.files.length,
        exportKind: bundle.exportKind,
      }, null, 2) + "\n");
    } finally {
      runtime.close();
    }
    return;
  }

  throw new Error("unknown command: " + command);
  } finally {
    work.close();
    learning.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(usage());
  process.exitCode = 2;
}
