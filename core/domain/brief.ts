import { createHash } from "node:crypto";

export type MoteBriefStatus = "draft" | "active" | "completed" | "cancelled";

export interface MoteBriefDraft {
  readonly title: string;
  readonly goal: string;
  readonly contextRefs: readonly string[];
  readonly doneLooksLike: readonly string[];
  readonly avoid: readonly string[];
  readonly checks: readonly string[];
}

export interface MoteBriefRecord extends MoteBriefDraft {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly createdAt: string;
  readonly status: MoteBriefStatus;
  readonly resultSummary: string | null;
  readonly resultRefs: readonly string[];
  readonly failedAttempts: readonly string[];
  readonly decisions: readonly {
    readonly text: string;
    readonly reason: string;
  }[];
}

function bounded(value: string, code: string, max: number): string {
  const normalized = value.trim();
  if (normalized.length === 0 || Array.from(normalized).length > max) {
    throw new Error(code);
  }
  return normalized;
}

function list(
  values: readonly string[],
  code: string,
  maxItems: number,
  maxChars: number,
  allowEmpty = false,
): readonly string[] {
  if (!Array.isArray(values) || values.length > maxItems) throw new Error(code);
  const normalized = values.map((value) => bounded(value, code, maxChars));
  if (!allowEmpty && normalized.length === 0) throw new Error(code);
  return Object.freeze(normalized);
}

function instant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_brief_time_invalid");
  return new Date(ms).toISOString();
}

export function deriveMoteBriefId(input: {
  readonly createdAt: string;
  readonly title: string;
  readonly goal: string;
}): string {
  return "brief-" + createHash("sha256").update(
    [instant(input.createdAt), input.title.trim(), input.goal.trim()].join("\0"),
    "utf8",
  ).digest("hex").slice(0, 24);
}

export function createMoteBrief(input: {
  readonly createdAt: string;
  readonly draft: MoteBriefDraft;
}): MoteBriefRecord {
  const createdAt = instant(input.createdAt);
  const title = bounded(input.draft.title, "mote_brief_title_invalid", 180);
  const goal = bounded(input.draft.goal, "mote_brief_goal_invalid", 4000);
  const record: MoteBriefRecord = {
    schemaVersion: 1,
    id: deriveMoteBriefId({ createdAt, title, goal }),
    createdAt,
    status: "draft",
    title,
    goal,
    contextRefs: list(
      input.draft.contextRefs,
      "mote_brief_context_refs_invalid",
      64,
      1000,
      true,
    ),
    doneLooksLike: list(
      input.draft.doneLooksLike,
      "mote_brief_done_invalid",
      32,
      1200,
    ),
    avoid: list(
      input.draft.avoid,
      "mote_brief_avoid_invalid",
      32,
      1200,
      true,
    ),
    checks: list(
      input.draft.checks,
      "mote_brief_checks_invalid",
      32,
      1200,
    ),
    resultSummary: null,
    resultRefs: [],
    failedAttempts: [],
    decisions: [],
  };
  return Object.freeze(record);
}

export function validateMoteBriefRecord(
  input: MoteBriefRecord,
): MoteBriefRecord {
  if (input.schemaVersion !== 1) throw new Error("mote_brief_schema_invalid");
  const createdAt = instant(input.createdAt);
  const title = bounded(input.title, "mote_brief_title_invalid", 180);
  const goal = bounded(input.goal, "mote_brief_goal_invalid", 4000);
  const expectedId = deriveMoteBriefId({ createdAt, title, goal });
  if (input.id !== expectedId) throw new Error("mote_brief_id_invalid");
  if (!["draft", "active", "completed", "cancelled"].includes(input.status)) {
    throw new Error("mote_brief_status_invalid");
  }
  const base = createMoteBrief({
    createdAt,
    draft: {
      title,
      goal,
      contextRefs: input.contextRefs,
      doneLooksLike: input.doneLooksLike,
      avoid: input.avoid,
      checks: input.checks,
    },
  });
  const details = {
    resultSummary: input.resultSummary,
    resultRefs: input.resultRefs,
    failedAttempts: input.failedAttempts,
    decisions: input.decisions,
  };
  if (input.status === "draft") return base;
  const active = transitionMoteBrief(base, {
    status: input.status === "cancelled" ? "cancelled" : "active",
    ...details,
  });
  if (input.status !== "completed") return active;
  return transitionMoteBrief(active, {
    status: "completed",
    ...details,
  });
}

export function transitionMoteBrief(
  brief: MoteBriefRecord,
  input: {
    readonly status: MoteBriefStatus;
    readonly resultSummary?: string | null;
    readonly resultRefs?: readonly string[];
    readonly failedAttempts?: readonly string[];
    readonly decisions?: readonly {
      readonly text: string;
      readonly reason: string;
    }[];
  },
): MoteBriefRecord {
  const allowed: Readonly<Record<MoteBriefStatus, readonly MoteBriefStatus[]>> = {
    draft: ["draft", "active", "cancelled"],
    active: ["active", "completed", "cancelled"],
    completed: ["completed"],
    cancelled: ["cancelled"],
  };
  if (!allowed[brief.status].includes(input.status)) {
    throw new Error("mote_brief_transition_invalid");
  }
  const resultSummary =
    input.resultSummary === undefined || input.resultSummary === null
      ? brief.resultSummary
      : bounded(
          input.resultSummary,
          "mote_brief_result_invalid",
          6000,
        );
  const resultRefs =
    input.resultRefs === undefined
      ? brief.resultRefs
      : list(
          input.resultRefs,
          "mote_brief_result_refs_invalid",
          64,
          1000,
          true,
        );
  const failedAttempts =
    input.failedAttempts === undefined
      ? brief.failedAttempts
      : list(
          input.failedAttempts,
          "mote_brief_failed_attempts_invalid",
          32,
          1500,
          true,
        );
  const decisions = input.decisions === undefined
    ? brief.decisions
    : input.decisions.map((decision) => Object.freeze({
        text: bounded(decision.text, "mote_brief_decision_invalid", 1500),
        reason: bounded(decision.reason, "mote_brief_decision_invalid", 2000),
      }));
  if (decisions.length > 32) throw new Error("mote_brief_decision_invalid");
  if (input.status === "completed" && resultSummary === null) {
    throw new Error("mote_brief_completed_result_required");
  }
  return Object.freeze({
    ...brief,
    status: input.status,
    resultSummary,
    resultRefs: Object.freeze([...resultRefs]),
    failedAttempts: Object.freeze([...failedAttempts]),
    decisions: Object.freeze([...decisions]),
  });
}

export function renderMoteBriefMarkdown(brief: MoteBriefRecord): string {
  const section = (title: string, values: readonly string[]): string =>
    "\n## " + title + "\n\n" +
    (values.length === 0 ? "_None._" : values.map((v) => "- " + v).join("\n")) +
    "\n";
  const decisions = brief.decisions.length === 0
    ? "_None._"
    : brief.decisions.map((item) =>
        "- " + item.text + "\n  - Why: " + item.reason
      ).join("\n");
  return [
    "# " + brief.title,
    "",
    "- Brief ID: `" + brief.id + "`",
    "- Status: " + brief.status,
    "- Created: " + brief.createdAt,
    "",
    "## Goal",
    "",
    brief.goal,
    section("Context", brief.contextRefs),
    section("Done looks like", brief.doneLooksLike),
    section("Avoid", brief.avoid),
    section("Check your work", brief.checks),
    "",
    "## Result",
    "",
    brief.resultSummary ?? "_Not completed._",
    section("Result refs", brief.resultRefs),
    section("Tried and did not work", brief.failedAttempts),
    "",
    "## Decisions",
    "",
    decisions,
  ].join("\n").trim() + "\n";
}
