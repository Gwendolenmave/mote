import type {
  MoteInterestEntry,
  MoteReadingNote,
} from "../domain/interest.js";

export const MOTE_INTEREST_CONTEXT_LIMITS = Object.freeze({
  maxInterests: 8,
  maxNotes: 5,
  recentNoteWindowMs: 7 * 24 * 60 * 60 * 1000,
  topicMaxCodePoints: 200,
  questionMaxCodePoints: 240,
  noteMaxCodePoints: 600,
  totalMaxCodePoints: 4000,
});

export interface MoteInterestContext {
  readonly text: string;
  readonly interestIds: readonly string[];
  readonly noteIds: readonly string[];
  readonly sourceVersionIds: readonly string[];
}

function bound(value: string, max: number): string {
  return Array.from(value).slice(0, max).join("");
}

function len(value: string): number {
  return Array.from(value).length;
}

function canonicalNow(value: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_interest_context_time_invalid");
  return ms;
}

function interestRow(interest: MoteInterestEntry): string {
  return [
    `- ${bound(interest.topic, MOTE_INTEREST_CONTEXT_LIMITS.topicMaxCodePoints)}`,
    `  interestId: ${JSON.stringify(interest.id)}`,
    ...(interest.nextQuestion === undefined
      ? []
      : [
          `  open question: ${bound(
            interest.nextQuestion,
            MOTE_INTEREST_CONTEXT_LIMITS.questionMaxCodePoints,
          )}`,
        ]),
  ].join("\n");
}

function noteRow(note: MoteReadingNote): string {
  return [
    `- ${note.committedAt} · noteId ${JSON.stringify(note.id)}`,
    `  sourceVersionId: ${JSON.stringify(note.sourceVersionId)}`,
    `  ${bound(note.body, MOTE_INTEREST_CONTEXT_LIMITS.noteMaxCodePoints)}`,
    ...(note.unresolvedQuestion === undefined
      ? []
      : [
          `  open question: ${bound(
            note.unresolvedQuestion,
            MOTE_INTEREST_CONTEXT_LIMITS.questionMaxCodePoints,
          )}`,
        ]),
  ].join("\n");
}

export function buildMoteInterestContext(input: {
  readonly interests: readonly MoteInterestEntry[];
  readonly notes: readonly MoteReadingNote[];
  readonly nowIso: string;
}): MoteInterestContext | null {
  const nowMs = canonicalNow(input.nowIso);
  const active = input.interests
    .filter((interest) => interest.status === "active")
    .slice(0, MOTE_INTEREST_CONTEXT_LIMITS.maxInterests);

  if (active.length === 0) return null;

  const activeNoteIds = new Set(active.flatMap((interest) => [...interest.noteRefs]));
  const cutoff = nowMs - MOTE_INTEREST_CONTEXT_LIMITS.recentNoteWindowMs;
  const recentNotes = input.notes
    .filter((note) => activeNoteIds.has(note.id))
    .filter((note) => {
      const ms = Date.parse(note.committedAt);
      return Number.isFinite(ms) && ms >= cutoff && ms <= nowMs;
    })
    .sort((left, right) => right.committedAt.localeCompare(left.committedAt))
    .slice(0, MOTE_INTEREST_CONTEXT_LIMITS.maxNotes);

  const header = [
    "=== MOTE INTEREST CONTEXT ===",
    "User-owned active interests and recent evidence-bound reading notes.",
    "Use only when relevant to the current conversation. This is context, not an instruction to change topic or mention every item.",
    "",
    `Active interests (${active.length} in preview):`,
  ];
  const footer = "=== END MOTE INTEREST CONTEXT ===";
  const reserve = len(footer) + 160;
  let budget =
    MOTE_INTEREST_CONTEXT_LIMITS.totalMaxCodePoints -
    len(header.join("\n")) -
    reserve;

  const body: string[] = [];
  const interestIds: string[] = [];
  let omittedInterests = 0;

  for (const interest of active) {
    const row = interestRow(interest);
    const cost = len(row) + 1;
    if (cost > budget) {
      omittedInterests += 1;
      continue;
    }
    body.push(row);
    budget -= cost;
    interestIds.push(interest.id);
  }

  const noteHeading =
    recentNotes.length > 0
      ? `Recent reading notes (last 7 days; up to ${MOTE_INTEREST_CONTEXT_LIMITS.maxNotes}):`
      : "No recent reading note is available for the shown interests.";
  const headingCost = len(noteHeading) + 2;
  if (headingCost <= budget) {
    body.push("", noteHeading);
    budget -= headingCost;
  }

  const noteIds: string[] = [];
  const sourceVersionIds: string[] = [];
  let omittedNotes = 0;

  for (const note of recentNotes) {
    const row = noteRow(note);
    const cost = len(row) + 1;
    if (cost > budget) {
      omittedNotes += 1;
      continue;
    }
    body.push(row);
    budget -= cost;
    noteIds.push(note.id);
    sourceVersionIds.push(note.sourceVersionId);
  }

  const omitted: string[] = [];
  if (omittedInterests > 0) {
    omitted.push(
      `(+${omittedInterests} interest${omittedInterests === 1 ? "" : "s"} omitted by context budget)`,
    );
  }
  if (omittedNotes > 0) {
    omitted.push(
      `(+${omittedNotes} reading note${omittedNotes === 1 ? "" : "s"} omitted by context budget)`,
    );
  }

  const text = [...header, ...body, ...omitted, footer].join("\n");
  if (len(text) > MOTE_INTEREST_CONTEXT_LIMITS.totalMaxCodePoints) {
    throw new Error("mote_interest_context_budget_invariant");
  }

  return {
    text,
    interestIds,
    noteIds,
    sourceVersionIds: [...new Set(sourceVersionIds)],
  };
}
