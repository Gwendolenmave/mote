import type { MoteBriefRecord } from "../domain/brief.js";

export interface MoteWorkHandoff {
  readonly markdown: string;
  readonly decisionsMarkdown: string;
}

function latest(
  briefs: readonly MoteBriefRecord[],
): readonly MoteBriefRecord[] {
  return [...briefs]
    .sort((left, right) =>
      right.createdAt.localeCompare(left.createdAt) ||
      left.id.localeCompare(right.id)
    )
    .slice(0, 12);
}

function bullets(values: readonly string[]): string {
  return values.length === 0
    ? "_None._"
    : values.map((value) => "- " + value).join("\n");
}

export function buildMoteWorkHandoff(
  briefs: readonly MoteBriefRecord[],
): MoteWorkHandoff {
  const recent = latest(briefs);
  const completed = recent
    .filter((brief) => brief.status === "completed")
    .map((brief) =>
      brief.title + ": " + (brief.resultSummary ?? "completed")
    );
  const left = recent
    .filter((brief) => brief.status === "draft" || brief.status === "active")
    .map((brief) =>
      brief.title + " [" + brief.status + "] — " + brief.goal
    );
  const refs = [...new Set(
    recent.flatMap((brief) => [...brief.contextRefs, ...brief.resultRefs]),
  )].slice(0, 40);
  const failed = recent.flatMap((brief) =>
    brief.failedAttempts.map((attempt) =>
      brief.title + ": " + attempt
    )
  ).slice(0, 30);
  const decisions = recent.flatMap((brief) =>
    brief.decisions.map((decision) => ({
      brief: brief.title,
      text: decision.text,
      reason: decision.reason,
    }))
  ).slice(0, 40);

  const decisionsMarkdown = [
    "# Decisions",
    "",
    decisions.length === 0
      ? "_No Brief-backed decisions recorded in this export._"
      : decisions.map((decision) =>
          "## " + decision.text + "\n\n" +
          "- Why: " + decision.reason + "\n" +
          "- Brief: " + decision.brief
        ).join("\n\n"),
  ].join("\n").trim() + "\n";

  const markdown = [
    "# Handoff",
    "",
    "Derived from saved Brief execution records. It is a handoff view, not an authority.",
    "",
    "## What we decided, and why",
    "",
    decisions.length === 0
      ? "_None recorded._"
      : decisions.slice(0, 12).map((decision) =>
          "- " + decision.text + " — " + decision.reason
        ).join("\n"),
    "",
    "## Finished",
    "",
    bullets(completed),
    "",
    "## What's left",
    "",
    bullets(left),
    "",
    "## Files and references that matter",
    "",
    bullets(refs),
    "",
    "## What we tried that didn't work",
    "",
    bullets(failed),
  ].join("\n").trim() + "\n";

  return Object.freeze({ markdown, decisionsMarkdown });
}
