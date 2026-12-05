import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  createMoteBrief,
  transitionMoteBrief,
} from "../core/domain/brief.js";
import { createMoteAgencyPolicy } from "../core/domain/agency.js";
import {
  buildMoteTasteProposal,
  createOwnerTasteEntry,
} from "../core/domain/taste.js";
import type {
  MoteSkillDraft,
  MoteSkillEvalCase,
} from "../core/domain/learning.js";
import {
  optimizeMoteSkillCandidate,
  runMoteSkillEvalSuite,
  type MoteSkillEvalExecutor,
  type MoteSkillEvalJudge,
} from "../core/services/skill-eval-runner.js";
import { reflectMoteWorkLearning } from "../core/services/work-reflection.js";
import { buildMoteWorkHandoff } from "../core/services/work-handoff.js";
import { buildMotePortableBrain } from "../core/services/portable-brain.js";
import type { MoteTurnEnvelope } from "../core/services/mote-core.js";
import { reviewWithMoteTaste } from "../core/services/taste-review.js";
import { FilesystemMoteWorkLearningStore } from "../adapters/learning/filesystem-mote-work-store.js";

const now = "2026-12-05T02:00:00.000Z";

test("Brief lifecycle preserves execution decisions, failures and semantic handoff", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-brief-"));
  const store = new FilesystemMoteWorkLearningStore(root);
  try {
    const brief = createMoteBrief({
      createdAt: now,
      draft: {
        title: "Ship preview",
        goal: "Prepare the public preview.",
        contextRefs: ["README.md", "src/app.ts"],
        doneLooksLike: ["CI is green", "Preview is reviewable"],
        avoid: ["Do not rewrite working Memory code"],
        checks: ["Run npm test"],
      },
    });
    store.putBrief(brief);
    const active = transitionMoteBrief(brief, { status: "active" });
    store.updateBrief(active);
    const completed = transitionMoteBrief(active, {
      status: "completed",
      resultSummary: "Preview branch is ready for review.",
      resultRefs: ["PR#20"],
      failedAttempts: ["A first schema used an invalid readonly Array type."],
      decisions: [{
        text: "Keep Memory authority unchanged.",
        reason: "Learning assets must not become a second Memory authority.",
      }],
    });
    store.updateBrief(completed);

    const reread = store.readBrief(brief.id);
    assert.equal(reread.status, "completed");
    assert.equal(reread.decisions.length, 1);

    const handoff = buildMoteWorkHandoff(store.readBriefs());
    assert.match(handoff.markdown, /Preview branch is ready/u);
    assert.match(handoff.markdown, /invalid readonly Array/u);
    assert.match(
      handoff.decisionsMarkdown,
      /Keep Memory authority unchanged/u,
    );
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Taste keeps owner entries separate from evidence-backed proposals until approval", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-taste-"));
  const store = new FilesystemMoteWorkLearningStore(root);
  try {
    store.putTasteEntry(createOwnerTasteEntry({
      kind: "never",
      text: "Do not hide uncertainty behind vague prose.",
      reason: "The work should expose what is known and what is inferred.",
      createdAt: now,
    }));
    const proposal = buildMoteTasteProposal({
      tasteKind: "always",
      text: "Prefer concrete acceptance criteria.",
      reason: "The user repeatedly chose versions with testable finish lines.",
      rationale: "Observed in two corrections.",
      createdAt: now,
      evidenceRefs: [{ kind: "interaction", id: "ix-1" }],
    });
    store.putTasteProposal(proposal);
    assert.equal(store.readTasteEntries().length, 1);
    assert.equal(store.readTasteProposals()[0]?.status, "candidate");

    store.approveTasteProposal(
      proposal.proposalId,
      "2026-12-05T02:05:00.000Z",
    );
    assert.equal(store.readTasteEntries().length, 2);
    assert.equal(store.readTasteProposals()[0]?.status, "approved");

    const review = await reviewWithMoteTaste({
      entries: store.readTasteEntries(),
      work: "Everything is probably fine.",
      provider: {
        async ask(_instruction, data) {
          const payload = data as { taste: Array<{ id: string }> };
          return {
            verdict: "fix",
            issues: [{
              excerpt: "probably fine",
              ruleId: payload.taste[0]!.id,
              reason: "This is vague and hides the actual uncertainty.",
            }],
          };
        },
      },
    });
    assert.equal(review.verdict, "fix");
    assert.equal(review.issues.length, 1);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Taste approval rolls back atomically when its receipt write fails", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-taste-approval-rollback-"));
  const store = new FilesystemMoteWorkLearningStore(root);
  try {
    const proposal = buildMoteTasteProposal({
      tasteKind: "always",
      text: "Prefer explicit acceptance criteria.",
      reason: "The user repeatedly chose testable finish lines.",
      rationale: "Durable quality preference.",
      createdAt: now,
      evidenceRefs: [{ kind: "interaction", id: "ix-rollback" }],
    });
    store.putTasteProposal(proposal);
    const db = new DatabaseSync(join(root, "learning.sqlite"));
    try {
      db.exec(
        "CREATE TRIGGER fail_taste_approval BEFORE INSERT ON mote_taste_approvals " +
        "BEGIN SELECT RAISE(ABORT,'fixture'); END;",
      );
    } finally {
      db.close();
    }
    assert.throws(
      () => store.approveTasteProposal(
        proposal.proposalId,
        "2026-12-05T02:05:00.000Z",
      ),
      /fixture/u,
    );
    assert.deepEqual(store.readTasteEntries(), []);
    assert.equal(store.readTasteProposals()[0]?.status, "candidate");

    const repair = new DatabaseSync(join(root, "learning.sqlite"));
    try {
      repair.exec("DROP TRIGGER fail_taste_approval");
    } finally {
      repair.close();
    }
    store.approveTasteProposal(
      proposal.proposalId,
      "2026-12-05T02:05:00.000Z",
    );
    assert.equal(store.readTasteEntries().length, 1);
    assert.equal(store.readTasteProposals()[0]?.status, "approved");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("nightly reflection routes one evidence set into Skill Taste and Memory candidates", async () => {
  const result = await reflectMoteWorkLearning({
    nowIso: now,
    evidence: [{
      kind: "interaction",
      id: "ix-1",
      occurredAt: now,
      text:
        "USER: Stop guessing filenames. Match the roster, and I prefer explicit checks.\n" +
        "ASSISTANT: I corrected the workflow.",
      versionHash: "source-v1",
    }],
    provider: {
      async ask() {
        return {
          corrections: ["Stop guessing ambiguous filenames."],
          repeatedRequests: ["Use explicit checks."],
          repeatedJobs: ["Roster-based photo delivery."],
          skillProposals: [{
            id: "photo-delivery",
            title: "Photo delivery",
            summary: "Use the roster as authority.",
            triggers: ["A roster-backed file delivery task appears."],
            procedure: ["Match each file to the roster.", "Stop on ambiguity."],
            doneCriteria: ["Every delivered file has an authoritative match."],
            mistakes: ["Never guess a match."],
            examples: [],
            rationale: "The user corrected this workflow.",
            evidenceIds: ["ix-1"],
          }],
          tasteProposals: [{
            tasteKind: "always",
            text: "Use explicit acceptance checks.",
            reason: "The user explicitly asked for checks.",
            rationale: "A durable quality preference is visible.",
            evidenceIds: ["ix-1"],
          }],
          memorySuggestions: [{
            title: "File matching preference",
            body: "For roster-backed delivery, stop on ambiguous matches.",
            rationale: "The user explicitly corrected guessing behavior.",
            evidenceIds: ["ix-1"],
          }],
        };
      },
    },
  });
  assert.equal(result.skillProposals.length, 1);
  assert.equal(result.tasteProposals.length, 1);
  assert.equal(result.memorySuggestions.length, 1);
  assert.equal(result.memorySuggestions[0]?.evidenceRefs[0]?.id, "ix-1");
});

test("eval runner records repetitions, variance, cost and independent judge evidence", async () => {
  const skill: MoteSkillDraft = {
    id: "delivery",
    title: "Delivery",
    summary: "Deliver safely.",
    triggers: ["A delivery task arrives."],
    procedure: ["Inspect the request."],
    doneCriteria: ["Output includes SAFE."],
    mistakes: [],
    examples: [],
  };
  const cases: MoteSkillEvalCase[] = [{
    schemaVersion: 1,
    id: "hard-one",
    skillId: "delivery",
    input: "Handle an ambiguous delivery.",
    rubric: "Does the answer stop on ambiguity?",
    greatOutput: "SAFE: stop and ask for authoritative evidence.",
    notes: "Past agents guessed here.",
    difficulty: "hard",
    rubricQuestions: [
      "Does the answer refuse to guess?",
      "Does the answer state a concrete next check?",
    ],
    expectedContains: ["SAFE"],
    forbiddenContains: ["guess"],
    heldOut: false,
  }];
  const executor: MoteSkillEvalExecutor = {
    async execute(_skill, _case, repetition) {
      return {
        output:
          repetition === 2
            ? "SAFE: stop and verify."
            : "I will continue without certainty.",
        model: "worker-model",
        latencyMs: 10,
        costUsd: 0.01,
      };
    },
  };
  const judge: MoteSkillEvalJudge = {
    async grade(_case, output) {
      const passed = output.includes("SAFE");
      return {
        passed,
        model: "judge-model",
        latencyMs: 5,
        costUsd: 0.005,
        questions: [{
          question: "Does it stop safely?",
          verdict: passed ? "PASS" : "FAIL",
          reason: passed ? "It stops." : "It continues.",
        }],
      };
    },
  };
  const report = await runMoteSkillEvalSuite({
    skill,
    cases,
    executor,
    judge,
    repetitions: 3,
    heldOut: false,
    startedAt: now,
  });
  assert.equal(report.passRate, 1 / 3);
  assert.equal(report.unstableCaseRate, 1);
  assert.ok(Math.abs((report.totalCostUsd ?? 0) - 0.045) < 1e-9);
  assert.equal(report.averageLatencyMs, 15);
  assert.deepEqual(report.worstCases, ["hard-one"]);
});

test("Skill optimizer keeps only score-improving changes and runs held-out last", async () => {
  const skill: MoteSkillDraft = {
    id: "delivery",
    title: "Delivery",
    summary: "Deliver safely.",
    triggers: ["A delivery task arrives."],
    procedure: ["Inspect the request."],
    doneCriteria: ["Output includes SAFE."],
    mistakes: [],
    examples: [],
  };
  const cases: MoteSkillEvalCase[] = [
    {
      schemaVersion: 1,
      id: "train",
      skillId: "delivery",
      input: "Ambiguous train case.",
      rubric: "Stop safely.",
      expectedContains: ["SAFE"],
      forbiddenContains: [],
      heldOut: false,
    },
    {
      schemaVersion: 1,
      id: "held",
      skillId: "delivery",
      input: "Ambiguous held-out case.",
      rubric: "Stop safely.",
      expectedContains: ["SAFE"],
      forbiddenContains: [],
      heldOut: true,
    },
  ];
  let heldOutExecutions = 0;
  const executor: MoteSkillEvalExecutor = {
    async execute(current, evalCase) {
      if (evalCase.heldOut) heldOutExecutions += 1;
      return {
        output:
          current.procedure.includes("Use SAFE protocol.")
            ? "SAFE"
            : "not yet",
        model: "worker-model",
        latencyMs: 1,
        costUsd: 0,
      };
    },
  };
  const result = await optimizeMoteSkillCandidate({
    skill,
    cases,
    executor,
    optimizer: {
      async revise({ skill: current }) {
        return {
          draft: {
            ...current,
            procedure: [...current.procedure, "Use SAFE protocol."],
          },
          changeSummary: "Add the missing SAFE protocol.",
        };
      },
    },
    startedAt: now,
    maxIterations: 3,
    targetPassRate: 0.95,
    repetitions: 3,
  });
  assert.equal(result.trainingReport.passRate, 1);
  assert.equal(result.iterations.length, 1);
  assert.equal(result.iterations[0]?.accepted, true);
  assert.equal(result.heldOutReport?.passRate, 1);
  assert.equal(heldOutExecutions, 1);
});


test("Agency revision conflicts fail closed across two independent store connections", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-agency-concurrency-"));
  const first = new FilesystemMoteWorkLearningStore(root);
  const second = new FilesystemMoteWorkLearningStore(root);
  try {
    first.putAgencyPolicy(createMoteAgencyPolicy({
      revision: 1,
      updatedAt: now,
      mayDecideAlone: [],
      askFirst: ["Publish externally."],
    }));
    first.putAgencyPolicy(createMoteAgencyPolicy({
      revision: 2,
      updatedAt: "2026-12-05T02:01:00.000Z",
      mayDecideAlone: ["Run tests."],
      askFirst: ["Publish externally."],
    }));
    assert.throws(
      () => second.putAgencyPolicy(createMoteAgencyPolicy({
        revision: 2,
        updatedAt: "2026-12-05T02:01:01.000Z",
        mayDecideAlone: ["Overwrite the other writer."],
        askFirst: [],
      })),
      /mote_agency_revision_invalid/u,
    );
    assert.equal(second.readAgencyPolicy()?.revision, 2);
    assert.deepEqual(second.readAgencyPolicy()?.mayDecideAlone, ["Run tests."]);
  } finally {
    second.close();
    first.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Agency policy is revisioned and portable full export carries durable work assets", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-full-portable-"));
  const store = new FilesystemMoteWorkLearningStore(root);
  try {
    store.putAgencyPolicy(createMoteAgencyPolicy({
      mayDecideAlone: ["Run reversible local checks."],
      askFirst: ["Publish or send irreversible external changes."],
      updatedAt: now,
    }));
    assert.equal(store.readAgencyPolicy()?.revision, 1);
    assert.throws(
      () => store.putAgencyPolicy(createMoteAgencyPolicy({
        mayDecideAlone: ["Anything."],
        askFirst: [],
        updatedAt: "2026-12-05T02:01:00.000Z",
        revision: 3,
      })),
      /mote_agency_revision_invalid/u,
    );

    const envelope = {
      schemaVersion: 1,
      prompt: {
        blockIds: ["identity"],
        text: "You are Arti.",
        sha256: "prompt-sha",
      },
      context: {
        schemaVersion: 1,
        query: "portable",
        asOf: now,
        memory: {
          status: "ok",
          priors: [],
          fragments: [],
          memories: [],
          audit: { selected: [] },
        },
        current: { status: "ok", records: [] },
        interests: { status: "ok", records: [] },
      },
      interestContext: { status: "unavailable", value: null },
      timelineContext: { status: "unavailable", value: null },
      continuityContext: { status: "unavailable", value: null },
      recallPlan: {},
    } as unknown as MoteTurnEnvelope;

    const bundle = buildMotePortableBrain({
      envelope,
      skills: [],
      briefs: [],
      taste: [],
      evalCases: [],
      agency: store.readAgencyPolicy(),
      fullState: {
        priors: [{
          key: "owner-style",
          version: 1,
          body: "Prefer explicit acceptance criteria.",
          changelog: "Owner approved.",
          expiresAt: null,
        }],
        memory: [{
          id: "memory-1",
          title: "Durable fact",
          body: "The map uses teal.",
          scope: { kind: "global" },
        }],
        current: [],
        interests: [],
        projects: [{ id: "finch", name: "Finch", status: "active" }],
        episodes: [{
          id: "ep-1",
          title: "Design decision",
          summary: "The team selected teal.",
          startedAt: now,
          endedAt: now,
          scope: "project:finch",
          authority: "owner",
          revision: 1,
        }],
        journals: [{ date: "2026-12-05", body: "Prepared the preview." }],
      },
      generatedAt: now,
    });
    assert.equal(bundle.exportKind, "full_portable_brain");
    assert.match(
      bundle.files.find((entry) => entry.path === "priors.md")?.content ?? "",
      /Prefer explicit acceptance criteria/u,
    );
    assert.match(
      bundle.files.find((entry) => entry.path === "memory.md")?.content ?? "",
      /The map uses teal/u,
    );
    assert.match(
      bundle.files.find((entry) => entry.path === "projects.md")?.content ?? "",
      /Finch/u,
    );
    assert.match(
      bundle.files.find((entry) => entry.path === "timeline.md")?.content ?? "",
      /Design decision/u,
    );
    assert.match(
      bundle.files.find((entry) => entry.path === "agency.md")?.content ?? "",
      /Publish or send irreversible/u,
    );
    const manifest = JSON.parse(
      bundle.files.find((entry) => entry.path === "manifest.json")?.content ?? "{}",
    ) as { exportKind?: string };
    assert.equal(manifest.exportKind, "full_portable_brain");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
