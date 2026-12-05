import { createHash } from "node:crypto";

export const MOTE_SKILL_ID = /^[a-z0-9][a-z0-9._-]{0,95}$/u;
export const MOTE_LEARNING_PROPOSAL_ID = /^[a-z0-9][a-z0-9._:-]{0,127}$/u;

export interface MoteSkillDraft {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly triggers: readonly string[];
  readonly procedure: readonly string[];
  readonly doneCriteria: readonly string[];
  readonly mistakes: readonly string[];
  readonly examples: readonly string[];
}

export interface MoteSkillRecord extends MoteSkillDraft {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly approvedAt: string;
  readonly sourceProposalId: string;
}

export type MoteLearningEvidenceKind =
  | "journal"
  | "activity"
  | "interaction"
  | "episode"
  | "other";

export interface MoteLearningEvidenceRef {
  readonly kind: MoteLearningEvidenceKind;
  readonly id: string;
  readonly versionHash?: string | null;
}

export interface MoteLearningProposal {
  readonly schemaVersion: 1;
  readonly proposalId: string;
  readonly kind: "skill";
  readonly createdAt: string;
  readonly rationale: string;
  readonly evidenceRefs: readonly MoteLearningEvidenceRef[];
  readonly draft: MoteSkillDraft;
  readonly proposalHash: string;
}

export interface MoteSkillEvalCase {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly skillId: string;
  readonly input: string;
  readonly rubric: string;
  readonly greatOutput?: string;
  readonly notes?: string;
  readonly difficulty?: "normal" | "hard";
  readonly rubricQuestions?: readonly string[];
  readonly expectedContains: readonly string[];
  readonly forbiddenContains: readonly string[];
  readonly heldOut: boolean;
}

export interface MoteSkillEvalResult {
  readonly caseId: string;
  readonly skillId: string;
  readonly passed: boolean;
  readonly missing: readonly string[];
  readonly forbidden: readonly string[];
}

function boundedText(
  value: string,
  code: string,
  max: number,
): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > max) {
    throw new Error(code);
  }
  return normalized;
}

function boundedList(
  values: readonly string[],
  code: string,
  maxItems: number,
  maxChars: number,
  allowEmpty = false,
): readonly string[] {
  if (!Array.isArray(values) || values.length > maxItems) {
    throw new Error(code);
  }
  const normalized = values.map((value) =>
    boundedText(value, code, maxChars)
  );
  if (!allowEmpty && normalized.length === 0) {
    throw new Error(code);
  }
  return Object.freeze(normalized);
}

function canonicalInstant(value: string, code: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(code);
  return new Date(ms).toISOString();
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalJson).join(",") + "]";
  }
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return "{" + Object.keys(object).sort().map(
      (key) => JSON.stringify(key) + ":" + canonicalJson(object[key]),
    ).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

export function validateMoteSkillDraft(
  input: MoteSkillDraft,
): MoteSkillDraft {
  const id = input.id.trim().toLowerCase();
  if (!MOTE_SKILL_ID.test(id)) throw new Error("mote_skill_id_invalid");
  return Object.freeze({
    id,
    title: boundedText(input.title, "mote_skill_title_invalid", 160),
    summary: boundedText(input.summary, "mote_skill_summary_invalid", 1200),
    triggers: boundedList(
      input.triggers,
      "mote_skill_triggers_invalid",
      16,
      400,
    ),
    procedure: boundedList(
      input.procedure,
      "mote_skill_procedure_invalid",
      32,
      1200,
    ),
    doneCriteria: boundedList(
      input.doneCriteria,
      "mote_skill_done_criteria_invalid",
      24,
      800,
    ),
    mistakes: boundedList(
      input.mistakes,
      "mote_skill_mistakes_invalid",
      24,
      800,
      true,
    ),
    examples: boundedList(
      input.examples,
      "mote_skill_examples_invalid",
      16,
      2000,
      true,
    ),
  });
}

export function buildMoteLearningProposal(input: {
  readonly createdAt: string;
  readonly rationale: string;
  readonly evidenceRefs: readonly MoteLearningEvidenceRef[];
  readonly draft: MoteSkillDraft;
}): MoteLearningProposal {
  const createdAt = canonicalInstant(
    input.createdAt,
    "mote_learning_created_at_invalid",
  );
  const rationale = boundedText(
    input.rationale,
    "mote_learning_rationale_invalid",
    2000,
  );
  if (
    !Array.isArray(input.evidenceRefs) ||
    input.evidenceRefs.length === 0 ||
    input.evidenceRefs.length > 32
  ) {
    throw new Error("mote_learning_evidence_invalid");
  }
  const evidenceRefs = input.evidenceRefs.map((entry) => {
    if (
      !["journal", "activity", "interaction", "episode", "other"].includes(
        entry.kind,
      )
    ) {
      throw new Error("mote_learning_evidence_invalid");
    }
    const id = boundedText(
      entry.id,
      "mote_learning_evidence_invalid",
      256,
    );
    const versionHash =
      entry.versionHash === undefined || entry.versionHash === null
        ? null
        : boundedText(
            entry.versionHash,
            "mote_learning_evidence_invalid",
            256,
          );
    return Object.freeze({ kind: entry.kind, id, versionHash });
  });
  const draft = validateMoteSkillDraft(input.draft);
  const proposalHash = createHash("sha256").update(
    canonicalJson({ rationale, evidenceRefs, draft }),
    "utf8",
  ).digest("hex");
  const proposalId =
    "skill-" + draft.id + "-" + proposalHash.slice(0, 24);
  return Object.freeze({
    schemaVersion: 1,
    proposalId,
    kind: "skill",
    createdAt,
    rationale,
    evidenceRefs: Object.freeze(evidenceRefs),
    draft,
    proposalHash,
  });
}

export function validateMoteLearningProposal(
  input: MoteLearningProposal,
): MoteLearningProposal {
  if (
    input.schemaVersion !== 1 ||
    input.kind !== "skill" ||
    !MOTE_LEARNING_PROPOSAL_ID.test(input.proposalId)
  ) {
    throw new Error("mote_learning_proposal_invalid");
  }
  const rebuilt = buildMoteLearningProposal({
    createdAt: input.createdAt,
    rationale: input.rationale,
    evidenceRefs: input.evidenceRefs,
    draft: input.draft,
  });
  if (
    rebuilt.proposalId !== input.proposalId ||
    rebuilt.proposalHash !== input.proposalHash
  ) {
    throw new Error("mote_learning_proposal_digest_mismatch");
  }
  return rebuilt;
}

export function validateMoteSkillEvalCase(
  input: MoteSkillEvalCase,
): MoteSkillEvalCase {
  if (input.schemaVersion !== 1) {
    throw new Error("mote_skill_eval_schema_invalid");
  }
  const id = boundedText(input.id, "mote_skill_eval_id_invalid", 128);
  const skillId = input.skillId.trim().toLowerCase();
  if (!MOTE_SKILL_ID.test(skillId)) {
    throw new Error("mote_skill_eval_skill_invalid");
  }
  return Object.freeze({
    schemaVersion: 1,
    id,
    skillId,
    input: boundedText(input.input, "mote_skill_eval_input_invalid", 8000),
    rubric: boundedText(input.rubric, "mote_skill_eval_rubric_invalid", 4000),
    ...(input.greatOutput === undefined ? {} : {
      greatOutput: boundedText(
        input.greatOutput,
        "mote_skill_eval_great_output_invalid",
        16000,
      ),
    }),
    ...(input.notes === undefined ? {} : {
      notes: boundedText(input.notes, "mote_skill_eval_notes_invalid", 8000),
    }),
    ...(input.difficulty === undefined ? {} : {
      difficulty:
        input.difficulty === "normal" || input.difficulty === "hard"
          ? input.difficulty
          : (() => { throw new Error("mote_skill_eval_difficulty_invalid"); })(),
    }),
    ...(input.rubricQuestions === undefined ? {} : {
      rubricQuestions: boundedList(
        input.rubricQuestions,
        "mote_skill_eval_questions_invalid",
        12,
        1000,
        true,
      ),
    }),
    expectedContains: boundedList(
      input.expectedContains,
      "mote_skill_eval_expected_invalid",
      32,
      500,
      true,
    ),
    forbiddenContains: boundedList(
      input.forbiddenContains,
      "mote_skill_eval_forbidden_invalid",
      32,
      500,
      true,
    ),
    heldOut: input.heldOut === true,
  });
}

export function scoreMoteSkillEvalOutput(
  evalCase: MoteSkillEvalCase,
  output: string,
): MoteSkillEvalResult {
  const checked = validateMoteSkillEvalCase(evalCase);
  const normalized = output.toLocaleLowerCase();
  const missing = checked.expectedContains.filter(
    (entry) => !normalized.includes(entry.toLocaleLowerCase()),
  );
  const forbidden = checked.forbiddenContains.filter(
    (entry) => normalized.includes(entry.toLocaleLowerCase()),
  );
  return Object.freeze({
    caseId: checked.id,
    skillId: checked.skillId,
    passed: missing.length === 0 && forbidden.length === 0,
    missing: Object.freeze(missing),
    forbidden: Object.freeze(forbidden),
  });
}

export function renderMoteSkillMarkdown(skill: MoteSkillRecord): string {
  const section = (title: string, values: readonly string[]): string =>
    values.length === 0
      ? ""
      : "\n## " + title + "\n\n" +
        values.map((value, index) => (index + 1) + ". " + value).join("\n") +
        "\n";
  return [
    "# " + skill.title,
    "",
    skill.summary,
    "",
    "- Skill ID: `" + skill.id + "`",
    "- Revision: " + skill.revision,
    "- Approved: " + skill.approvedAt,
    section("Triggers", skill.triggers),
    section("Procedure", skill.procedure),
    section("Done criteria", skill.doneCriteria),
    section("Known mistakes", skill.mistakes),
    section("Examples", skill.examples),
  ].join("\n").trim() + "\n";
}
