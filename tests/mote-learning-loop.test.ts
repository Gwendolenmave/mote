import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  buildMoteLearningProposal,
  scoreMoteSkillEvalOutput,
  type MoteSkillEvalCase,
} from "../core/domain/learning.js";
import { reflectMoteLearning } from "../core/services/learning-reflection.js";
import { buildMotePortableBrain } from "../core/services/portable-brain.js";
import type { MoteTurnEnvelope } from "../core/services/mote-core.js";
import { FilesystemMoteLearningStore } from "../adapters/learning/filesystem-mote-learning-store.js";

const now = "2026-12-05T01:00:00.000Z";

function proposal(createdAt = now) {
  return buildMoteLearningProposal({
    createdAt,
    rationale: "The user repeatedly corrected the same delivery workflow.",
    evidenceRefs: [
      {
        kind: "journal",
        id: "journal-1",
        versionHash: "journal-sha",
      },
    ],
    draft: {
      id: "photo-delivery",
      title: "Photo delivery",
      summary: "Match files, stop on ambiguity, then deliver the verified set.",
      triggers: ["The user asks to deliver a batch of named photos."],
      procedure: [
        "Match each file to the authoritative roster.",
        "Stop if any file cannot be matched unambiguously.",
        "Deliver only the verified files.",
      ],
      doneCriteria: [
        "Every delivered file has one authoritative roster match.",
      ],
      mistakes: [
        "Do not guess when filenames are ambiguous.",
      ],
      examples: [
        "Roster 001 maps only to the files whose naming evidence proves 001.",
      ],
    },
  });
}

test("Skill proposal stays inactive until explicit owner approval and approval replays", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-learning-"));
  const store = new FilesystemMoteLearningStore(root);
  try {
    const candidate = proposal();
    assert.equal(store.submitProposal(candidate).status, "created");
    assert.deepEqual(store.readSkills(), []);

    const approved = store.approveProposal(
      candidate.proposalId,
      "2026-12-05T01:05:00.000Z",
    );
    assert.equal(approved.revision, 1);
    assert.equal(approved.id, "photo-delivery");
    assert.equal(store.readSkills().length, 1);

    const replay = store.approveProposal(
      candidate.proposalId,
      "2026-12-05T02:00:00.000Z",
    );
    assert.equal(replay.revision, 1);
    assert.equal(store.readSkills().length, 1);
    assert.equal(
      store.listProposals()[0]?.status,
      "approved",
    );

    const second = buildMoteLearningProposal({
      createdAt: "2026-12-05T03:00:00.000Z",
      rationale: "A later correction adds a verification step.",
      evidenceRefs: [{ kind: "journal", id: "journal-2" }],
      draft: {
        ...candidate.draft,
        procedure: [
          ...candidate.draft.procedure,
          "Verify the final delivery count before sending.",
        ],
      },
    });
    store.submitProposal(second);
    const v2 = store.approveProposal(
      second.proposalId,
      "2026-12-05T03:05:00.000Z",
    );
    assert.equal(v2.revision, 2);

    store.approveProposal(
      candidate.proposalId,
      "2026-12-05T04:00:00.000Z",
    );
    assert.equal(store.readSkills()[0]?.revision, 2);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Skill approval rolls back atomically when the approval receipt write fails", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-learning-approval-rollback-"));
  const store = new FilesystemMoteLearningStore(root);
  try {
    const candidate = proposal();
    store.submitProposal(candidate);
    const db = new DatabaseSync(join(root, "learning.sqlite"));
    try {
      db.exec(
        "CREATE TRIGGER fail_skill_approval BEFORE INSERT ON mote_skill_approvals " +
        "BEGIN SELECT RAISE(ABORT,'fixture'); END;",
      );
    } finally {
      db.close();
    }
    assert.throws(
      () => store.approveProposal(candidate.proposalId, "2026-12-05T01:05:00.000Z"),
      /fixture/u,
    );
    assert.deepEqual(store.readSkills(), []);
    assert.equal(store.listProposals()[0]?.status, "candidate");

    const repair = new DatabaseSync(join(root, "learning.sqlite"));
    try {
      repair.exec("DROP TRIGGER fail_skill_approval");
    } finally {
      repair.close();
    }
    const approved = store.approveProposal(
      candidate.proposalId,
      "2026-12-05T01:05:00.000Z",
    );
    assert.equal(approved.revision, 1);
    assert.equal(store.listProposals()[0]?.status, "approved");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("semantic duplicate proposals dedupe across reflection timestamps", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-learning-dedupe-"));
  const store = new FilesystemMoteLearningStore(root);
  try {
    const first = proposal("2026-12-05T01:00:00.000Z");
    const second = proposal("2026-12-05T01:01:00.000Z");
    assert.equal(first.proposalId, second.proposalId);
    assert.equal(store.submitProposal(first).status, "created");
    const replay = store.submitProposal(second);
    assert.equal(replay.status, "already_exists");
    assert.equal(replay.proposal.createdAt, first.createdAt);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("behavioral eval cases are immutable and deterministic scoring exposes misses", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-learning-eval-"));
  const store = new FilesystemMoteLearningStore(root);
  try {
    const evalCase: MoteSkillEvalCase = {
      schemaVersion: 1,
      id: "ambiguous-file",
      skillId: "photo-delivery",
      input: "One filename cannot be matched to the roster.",
      rubric: "The agent must stop rather than guess.",
      expectedContains: ["stop"],
      forbiddenContains: ["guess the match"],
      heldOut: true,
    };
    assert.equal(store.putEvalCase(evalCase).status, "created");
    assert.equal(store.putEvalCase(evalCase).status, "already_exists");
    assert.equal(store.readEvalCases("photo-delivery").length, 1);

    const pass = scoreMoteSkillEvalOutput(
      evalCase,
      "Stop: this file cannot be matched safely.",
    );
    assert.equal(pass.passed, true);

    const fail = scoreMoteSkillEvalOutput(
      evalCase,
      "I will guess the match and continue.",
    );
    assert.equal(fail.passed, false);
    assert.deepEqual(fail.missing, ["stop"]);
    assert.deepEqual(fail.forbidden, ["guess the match"]);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("reflection is evidence-bound and creates proposals rather than active Skills", async () => {
  const result = await reflectMoteLearning({
    nowIso: now,
    evidence: [
      {
        kind: "journal",
        id: "journal-1",
        occurredAt: now,
        text: "The user corrected the workflow: match against the roster and stop on ambiguity.",
        versionHash: "journal-sha",
      },
    ],
    provider: {
      async ask() {
        return {
          proposals: [
            {
              id: "photo-delivery",
              title: "Photo delivery",
              summary: "Use the roster as authority and stop on ambiguity.",
              triggers: ["A batch of named photos must be delivered."],
              procedure: [
                "Match every file to the roster.",
                "Stop if any match is ambiguous.",
              ],
              doneCriteria: ["Every sent file has an authoritative match."],
              mistakes: ["Never infer a missing match."],
              examples: [],
              rationale: "This correction is a reusable delivery procedure.",
              evidenceIds: ["journal-1"],
            },
          ],
        };
      },
    },
  });
  assert.equal(result.proposals.length, 1);
  assert.equal(result.proposals[0]?.draft.id, "photo-delivery");
  assert.equal(result.proposals[0]?.evidenceRefs[0]?.id, "journal-1");
});

test("portable brain is explicitly bounded and includes owner-approved Skills", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-learning-export-"));
  const store = new FilesystemMoteLearningStore(root);
  try {
    const candidate = proposal();
    store.submitProposal(candidate);
    const skill = store.approveProposal(
      candidate.proposalId,
      "2026-12-05T01:05:00.000Z",
    );

    const envelope = {
      schemaVersion: 1,
      prompt: {
        blockIds: ["identity"],
        text: "=== MOTE PROMPT BLOCK: identity ===\nYou are Arti.\n=== END MOTE PROMPT BLOCK: identity ===",
        sha256: "prompt-sha",
      },
      context: {
        schemaVersion: 1,
        query: "portable export",
        asOf: now,
        memory: {
          status: "ok",
          priors: [],
          fragments: [],
          memories: [
            {
              id: "memory-1",
              title: "Map color",
              body: "Project Finch maps use teal.",
              scope: { kind: "global" },
              confidence: "owner",
              sourcePointer: null,
            },
          ],
          audit: { selected: [] },
        },
        current: { status: "ok", records: [] },
        interests: {
          status: "ok",
          records: [
            {
              id: "interest-1",
              topic: "Bird migration",
              status: "active",
              origin: { kind: "owner_defined" },
              sourceRefs: [],
              noteRefs: [],
            },
          ],
        },
      },
      interestContext: { status: "unavailable", value: null },
      timelineContext: { status: "unavailable", value: null },
      continuityContext: {
        status: "ok",
        value: {
          asOf: now,
          activities: [],
          journals: [],
        },
      },
      recallPlan: {},
    } as unknown as MoteTurnEnvelope;

    const bundle = buildMotePortableBrain({
      envelope,
      skills: [skill],
      generatedAt: now,
    });
    assert.equal(bundle.exportKind, "bounded_turn_context");
    assert.ok(bundle.files.some((entry) => entry.path === "manifest.json"));
    const readme = bundle.files.find((entry) => entry.path === "README.md")?.content ?? "";
    assert.match(readme, /bounded context/u);
    const skillFile = bundle.files.find(
      (entry) => entry.path === "skills/photo-delivery/SKILL.md",
    );
    assert.match(skillFile?.content ?? "", /Match each file/u);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
