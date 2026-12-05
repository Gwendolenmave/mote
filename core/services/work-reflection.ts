import { createHash } from "node:crypto";

import {
  buildMoteLearningProposal,
  type MoteLearningEvidenceRef,
  type MoteLearningProposal,
  type MoteSkillDraft,
} from "../domain/learning.js";
import {
  buildMoteTasteProposal,
  type MoteTasteProposal,
  type MoteTasteEntryKind,
} from "../domain/taste.js";
import type {
  MoteLearningEvidenceItem,
  MoteLearningReflectionProvider,
} from "./learning-reflection.js";

export interface MoteMemorySuggestion {
  readonly schemaVersion: 1;
  readonly suggestionId: string;
  readonly createdAt: string;
  readonly title: string;
  readonly body: string;
  readonly rationale: string;
  readonly evidenceRefs: readonly MoteLearningEvidenceRef[];
  readonly suggestionHash: string;
}

export interface MoteNightlyReflection {
  readonly schemaVersion: 1;
  readonly createdAt: string;
  readonly corrections: readonly string[];
  readonly repeatedRequests: readonly string[];
  readonly repeatedJobs: readonly string[];
  readonly skillProposals: readonly MoteLearningProposal[];
  readonly tasteProposals: readonly MoteTasteProposal[];
  readonly memorySuggestions: readonly MoteMemorySuggestion[];
}

const INSTRUCTION = [
  "You are Mote's nightly work-learning reflection lane.",
  "Use only the supplied evidence.",
  "Identify: corrections the user made, things they had to ask for twice,",
  "and jobs that repeated or were manually taught.",
  "Then propose durable changes in three separate categories:",
  "1) skillProposals for repeatable procedures;",
  "2) tasteProposals for evidence-backed quality preferences or rejection rules;",
  "3) memorySuggestions for durable facts, preferences, or decisions.",
  "Never directly modify any authority. Zero proposals is healthy.",
  "Return JSON with corrections,repeatedRequests,repeatedJobs,skillProposals,",
  "tasteProposals,memorySuggestions.",
  "Every proposal must cite evidenceIds from the supplied evidence.",
  "A skill proposal has id,title,summary,triggers,procedure,doneCriteria,",
  "mistakes,examples,rationale,evidenceIds.",
  "A taste proposal has tasteKind (love|hate|always|never|bar),text,reason,",
  "rationale,evidenceIds.",
  "A memory suggestion has title,body,rationale,evidenceIds.",
  "Do not turn one-off temporary details into durable memory.",
].join(" ");

function bounded(value: unknown, code: string, max: number): string {
  if (typeof value !== "string") throw new Error(code);
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > max) throw new Error(code);
  return normalized;
}

function strings(
  value: unknown,
  code: string,
  maxItems: number,
  maxChars: number,
): readonly string[] {
  if (!Array.isArray(value) || value.length > maxItems) throw new Error(code);
  return Object.freeze(
    value.map((entry) => bounded(entry, code, maxChars)),
  );
}

function object(value: unknown, code: string): Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new Error(code);
  }
  return value as Record<string, unknown>;
}

function instant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_nightly_time_invalid");
  return new Date(ms).toISOString();
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map((key) =>
      JSON.stringify(key) + ":" + canonical(record[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

function refs(
  evidenceIds: readonly string[],
  byId: ReadonlyMap<string, MoteLearningEvidenceItem>,
): readonly MoteLearningEvidenceRef[] {
  if (evidenceIds.length === 0) {
    throw new Error("mote_nightly_evidence_required");
  }
  return Object.freeze(evidenceIds.map((id) => {
    const source = byId.get(id);
    if (source === undefined) throw new Error("mote_nightly_unknown_evidence");
    return Object.freeze({
      kind: source.kind,
      id: source.id,
      versionHash: source.versionHash ?? null,
    });
  }));
}

export function buildMoteMemorySuggestion(input: {
  readonly createdAt: string;
  readonly title: string;
  readonly body: string;
  readonly rationale: string;
  readonly evidenceRefs: readonly MoteLearningEvidenceRef[];
}): MoteMemorySuggestion {
  const createdAt = instant(input.createdAt);
  const title = bounded(input.title, "mote_nightly_memory_invalid", 256);
  const body = bounded(input.body, "mote_nightly_memory_invalid", 2000);
  const rationale = bounded(
    input.rationale,
    "mote_nightly_memory_invalid",
    3000,
  );
  if (input.evidenceRefs.length === 0) {
    throw new Error("mote_nightly_memory_evidence_invalid");
  }
  const suggestionHash = createHash("sha256").update(
    canonical({
      title,
      body,
      rationale,
      evidenceRefs: input.evidenceRefs,
    }),
    "utf8",
  ).digest("hex");
  return Object.freeze({
    schemaVersion: 1,
    suggestionId: "memory-" + suggestionHash.slice(0, 24),
    createdAt,
    title,
    body,
    rationale,
    evidenceRefs: Object.freeze([...input.evidenceRefs]),
    suggestionHash,
  });
}

export function validateMoteMemorySuggestion(
  input: MoteMemorySuggestion,
): MoteMemorySuggestion {
  if (input.schemaVersion !== 1) {
    throw new Error("mote_nightly_memory_invalid");
  }
  const rebuilt = buildMoteMemorySuggestion({
    createdAt: input.createdAt,
    title: input.title,
    body: input.body,
    rationale: input.rationale,
    evidenceRefs: input.evidenceRefs,
  });
  if (
    rebuilt.suggestionId !== input.suggestionId ||
    rebuilt.suggestionHash !== input.suggestionHash
  ) {
    throw new Error("mote_memory_suggestion_digest_mismatch");
  }
  return rebuilt;
}

export async function reflectMoteWorkLearning(input: {
  readonly evidence: readonly MoteLearningEvidenceItem[];
  readonly provider: MoteLearningReflectionProvider;
  readonly nowIso: string;
}): Promise<MoteNightlyReflection> {
  const createdAt = instant(input.nowIso);
  if (!Array.isArray(input.evidence) || input.evidence.length > 256) {
    throw new Error("mote_nightly_evidence_invalid");
  }
  if (input.evidence.length === 0) {
    return Object.freeze({
      schemaVersion: 1,
      createdAt,
      corrections: [],
      repeatedRequests: [],
      repeatedJobs: [],
      skillProposals: [],
      tasteProposals: [],
      memorySuggestions: [],
    });
  }
  const evidence = input.evidence.map((entry) => ({
    ...entry,
    id: bounded(entry.id, "mote_nightly_evidence_invalid", 256),
    text: bounded(entry.text, "mote_nightly_evidence_invalid", 16000),
    occurredAt: instant(entry.occurredAt),
  }));
  const byId = new Map(evidence.map((entry) => [entry.id, entry]));

  const raw = await input.provider.ask(INSTRUCTION, {
    evidence: evidence.map((entry) => ({
      kind: entry.kind,
      id: entry.id,
      occurredAt: entry.occurredAt,
      text: entry.text,
      versionHash: entry.versionHash ?? null,
    })),
  });

  const corrections = strings(
    raw["corrections"] ?? [],
    "mote_nightly_corrections_invalid",
    64,
    2000,
  );
  const repeatedRequests = strings(
    raw["repeatedRequests"] ?? [],
    "mote_nightly_repeated_requests_invalid",
    64,
    2000,
  );
  const repeatedJobs = strings(
    raw["repeatedJobs"] ?? [],
    "mote_nightly_repeated_jobs_invalid",
    64,
    2000,
  );

  const rawSkills = raw["skillProposals"];
  const rawTaste = raw["tasteProposals"];
  const rawMemory = raw["memorySuggestions"];
  if (
    !Array.isArray(rawSkills) ||
    !Array.isArray(rawTaste) ||
    !Array.isArray(rawMemory) ||
    rawSkills.length > 8 ||
    rawTaste.length > 8 ||
    rawMemory.length > 8
  ) {
    throw new Error("mote_nightly_proposals_invalid");
  }

  const skillProposals = rawSkills.map((item) => {
    const proposal = object(item, "mote_nightly_skill_invalid");
    const evidenceIds = strings(
      proposal["evidenceIds"],
      "mote_nightly_skill_invalid",
      32,
      256,
    );
    const draft: MoteSkillDraft = {
      id: bounded(proposal["id"], "mote_nightly_skill_invalid", 96),
      title: bounded(proposal["title"], "mote_nightly_skill_invalid", 160),
      summary: bounded(
        proposal["summary"],
        "mote_nightly_skill_invalid",
        1200,
      ),
      triggers: strings(
        proposal["triggers"],
        "mote_nightly_skill_invalid",
        16,
        400,
      ),
      procedure: strings(
        proposal["procedure"],
        "mote_nightly_skill_invalid",
        32,
        1200,
      ),
      doneCriteria: strings(
        proposal["doneCriteria"],
        "mote_nightly_skill_invalid",
        24,
        800,
      ),
      mistakes: strings(
        proposal["mistakes"] ?? [],
        "mote_nightly_skill_invalid",
        24,
        800,
      ),
      examples: strings(
        proposal["examples"] ?? [],
        "mote_nightly_skill_invalid",
        16,
        2000,
      ),
    };
    return buildMoteLearningProposal({
      createdAt,
      rationale: bounded(
        proposal["rationale"],
        "mote_nightly_skill_invalid",
        3000,
      ),
      evidenceRefs: refs(evidenceIds, byId),
      draft,
    });
  });

  const tasteProposals = rawTaste.map((item) => {
    const proposal = object(item, "mote_nightly_taste_invalid");
    const tasteKind = proposal["tasteKind"];
    if (
      tasteKind !== "love" &&
      tasteKind !== "hate" &&
      tasteKind !== "always" &&
      tasteKind !== "never" &&
      tasteKind !== "bar"
    ) {
      throw new Error("mote_nightly_taste_invalid");
    }
    return buildMoteTasteProposal({
      tasteKind: tasteKind as MoteTasteEntryKind,
      text: bounded(proposal["text"], "mote_nightly_taste_invalid", 4000),
      reason: bounded(
        proposal["reason"],
        "mote_nightly_taste_invalid",
        3000,
      ),
      rationale: bounded(
        proposal["rationale"],
        "mote_nightly_taste_invalid",
        3000,
      ),
      createdAt,
      evidenceRefs: refs(
        strings(
          proposal["evidenceIds"],
          "mote_nightly_taste_invalid",
          32,
          256,
        ),
        byId,
      ),
    });
  });

  const memorySuggestions = rawMemory.map((item) => {
    const proposal = object(item, "mote_nightly_memory_invalid");
    return buildMoteMemorySuggestion({
      createdAt,
      title: bounded(
        proposal["title"],
        "mote_nightly_memory_invalid",
        256,
      ),
      body: bounded(
        proposal["body"],
        "mote_nightly_memory_invalid",
        2000,
      ),
      rationale: bounded(
        proposal["rationale"],
        "mote_nightly_memory_invalid",
        3000,
      ),
      evidenceRefs: refs(
        strings(
          proposal["evidenceIds"],
          "mote_nightly_memory_invalid",
          32,
          256,
        ),
        byId,
      ),
    });
  });

  return Object.freeze({
    schemaVersion: 1,
    createdAt,
    corrections,
    repeatedRequests,
    repeatedJobs,
    skillProposals: Object.freeze(skillProposals),
    tasteProposals: Object.freeze(tasteProposals),
    memorySuggestions: Object.freeze(memorySuggestions),
  });
}
