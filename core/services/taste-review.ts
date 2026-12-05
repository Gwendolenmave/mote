import type { MoteTasteEntry } from "../domain/taste.js";

export type MoteTasteReviewVerdict = "ship" | "fix" | "start_over";

export interface MoteTasteReviewIssue {
  readonly excerpt: string;
  readonly ruleId: string;
  readonly reason: string;
}

export interface MoteTasteReviewResult {
  readonly verdict: MoteTasteReviewVerdict;
  readonly issues: readonly MoteTasteReviewIssue[];
}

export interface MoteTasteReviewProvider {
  ask(instruction: string, data: unknown): Promise<Record<string, unknown>>;
}

const INSTRUCTION = [
  "You are a strict editor.",
  "Review the work only against the supplied Taste entries.",
  "Return JSON {verdict,issues}. verdict must be ship, fix, or start_over.",
  "Each issue must contain excerpt, ruleId, and reason.",
  "Do not rewrite the work. Do not invent a rule.",
].join(" ");

function text(value: unknown, code: string, max: number): string {
  if (typeof value !== "string") throw new Error(code);
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > max) throw new Error(code);
  return normalized;
}

export async function reviewWithMoteTaste(input: {
  readonly entries: readonly MoteTasteEntry[];
  readonly work: string;
  readonly provider: MoteTasteReviewProvider;
}): Promise<MoteTasteReviewResult> {
  if (input.entries.length === 0) {
    return { verdict: "ship", issues: [] };
  }
  const work = text(input.work, "mote_taste_review_work_invalid", 100_000);
  const raw = await input.provider.ask(INSTRUCTION, {
    taste: input.entries.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      text: entry.text,
      reason: entry.reason,
    })),
    work,
  });
  const verdict = raw["verdict"];
  if (
    verdict !== "ship" &&
    verdict !== "fix" &&
    verdict !== "start_over"
  ) {
    throw new Error("mote_taste_review_verdict_invalid");
  }
  const rawIssues = raw["issues"];
  if (!Array.isArray(rawIssues) || rawIssues.length > 64) {
    throw new Error("mote_taste_review_issues_invalid");
  }
  const ids = new Set(input.entries.map((entry) => entry.id));
  const issues = rawIssues.map((rawIssue) => {
    if (
      typeof rawIssue !== "object" ||
      rawIssue === null ||
      Array.isArray(rawIssue)
    ) {
      throw new Error("mote_taste_review_issues_invalid");
    }
    const issue = rawIssue as Record<string, unknown>;
    const ruleId = text(
      issue["ruleId"],
      "mote_taste_review_rule_invalid",
      128,
    );
    if (!ids.has(ruleId)) throw new Error("mote_taste_review_unknown_rule");
    return Object.freeze({
      excerpt: text(
        issue["excerpt"],
        "mote_taste_review_excerpt_invalid",
        3000,
      ),
      ruleId,
      reason: text(
        issue["reason"],
        "mote_taste_review_reason_invalid",
        3000,
      ),
    });
  });
  return Object.freeze({
    verdict,
    issues: Object.freeze(issues),
  });
}
