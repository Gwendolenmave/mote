import {
  buildMoteLearningProposal,
  type MoteLearningEvidenceKind,
  type MoteLearningEvidenceRef,
  type MoteLearningProposal,
  type MoteSkillDraft,
} from "../domain/learning.js";

export interface MoteLearningEvidenceItem {
  readonly kind: MoteLearningEvidenceKind;
  readonly id: string;
  readonly occurredAt: string;
  readonly text: string;
  readonly versionHash?: string | null;
}

export interface MoteLearningReflectionProvider {
  ask(
    instruction: string,
    data: unknown,
  ): Promise<Record<string, unknown>>;
}

export interface MoteLearningReflectionResult {
  readonly proposals: readonly MoteLearningProposal[];
}

const INSTRUCTION = [
  "Review only the supplied evidence and identify reusable working procedures",
  "that the user repeatedly taught, corrected, or made materially clearer.",
  "Return JSON {proposals:[...]}. Each proposal must have:",
  "{id,title,summary,triggers,procedure,doneCriteria,mistakes,examples,rationale,evidenceIds}.",
  "Return at most 4 proposals. Zero proposals is healthy.",
  "Do not invent preferences or facts. Do not directly modify Memory or persona.",
  "Prefer concrete repeatable procedures over vague advice.",
].join(" ");

function text(value: unknown, code: string, max: number): string {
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
  allowEmpty = false,
): readonly string[] {
  if (!Array.isArray(value) || value.length > maxItems) throw new Error(code);
  const output = value.map((entry) => text(entry, code, maxChars));
  if (!allowEmpty && output.length === 0) throw new Error(code);
  return output;
}

function instant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_learning_evidence_time_invalid");
  return new Date(ms).toISOString();
}

function evidenceItem(
  item: MoteLearningEvidenceItem,
): MoteLearningEvidenceItem {
  const body = item.text.trim();
  if (body.length === 0 || body.length > 16_000) {
    throw new Error("mote_learning_evidence_text_invalid");
  }
  if (item.id.trim().length === 0 || item.id.length > 256) {
    throw new Error("mote_learning_evidence_id_invalid");
  }
  return {
    kind: item.kind,
    id: item.id.trim(),
    occurredAt: instant(item.occurredAt),
    text: body,
    ...(item.versionHash === undefined
      ? {}
      : { versionHash: item.versionHash }),
  };
}

export async function reflectMoteLearning(input: {
  readonly evidence: readonly MoteLearningEvidenceItem[];
  readonly provider: MoteLearningReflectionProvider;
  readonly nowIso: string;
}): Promise<MoteLearningReflectionResult> {
  if (!Array.isArray(input.evidence) || input.evidence.length > 128) {
    throw new Error("mote_learning_evidence_invalid");
  }
  const evidence = input.evidence.map(evidenceItem);
  if (evidence.length === 0) return { proposals: [] };

  const raw = await input.provider.ask(INSTRUCTION, {
    evidence: evidence.map((entry) => ({
      kind: entry.kind,
      id: entry.id,
      occurredAt: entry.occurredAt,
      text: entry.text,
      versionHash: entry.versionHash ?? null,
    })),
  });
  const rawProposals = raw["proposals"];
  if (!Array.isArray(rawProposals) || rawProposals.length > 4) {
    throw new Error("mote_learning_reflection_invalid");
  }

  const byId = new Map(evidence.map((entry) => [entry.id, entry]));
  const proposals: MoteLearningProposal[] = [];
  for (const rawProposal of rawProposals) {
    if (
      typeof rawProposal !== "object" ||
      rawProposal === null ||
      Array.isArray(rawProposal)
    ) {
      throw new Error("mote_learning_reflection_invalid");
    }
    const proposal = rawProposal as Record<string, unknown>;
    const evidenceIds = strings(
      proposal["evidenceIds"],
      "mote_learning_reflection_evidence_invalid",
      32,
      256,
    );
    const refs: MoteLearningEvidenceRef[] = evidenceIds.map((id) => {
      const source = byId.get(id);
      if (source === undefined) {
        throw new Error("mote_learning_reflection_unknown_evidence");
      }
      return {
        kind: source.kind,
        id: source.id,
        versionHash: source.versionHash ?? null,
      };
    });
    const draft: MoteSkillDraft = {
      id: text(proposal["id"], "mote_learning_reflection_skill_invalid", 96),
      title: text(
        proposal["title"],
        "mote_learning_reflection_skill_invalid",
        160,
      ),
      summary: text(
        proposal["summary"],
        "mote_learning_reflection_skill_invalid",
        1200,
      ),
      triggers: strings(
        proposal["triggers"],
        "mote_learning_reflection_skill_invalid",
        16,
        400,
      ),
      procedure: strings(
        proposal["procedure"],
        "mote_learning_reflection_skill_invalid",
        32,
        1200,
      ),
      doneCriteria: strings(
        proposal["doneCriteria"],
        "mote_learning_reflection_skill_invalid",
        24,
        800,
      ),
      mistakes: strings(
        proposal["mistakes"],
        "mote_learning_reflection_skill_invalid",
        24,
        800,
        true,
      ),
      examples: strings(
        proposal["examples"],
        "mote_learning_reflection_skill_invalid",
        16,
        2000,
        true,
      ),
    };
    proposals.push(buildMoteLearningProposal({
      createdAt: input.nowIso,
      rationale: text(
        proposal["rationale"],
        "mote_learning_reflection_rationale_invalid",
        2000,
      ),
      evidenceRefs: refs,
      draft,
    }));
  }
  return { proposals: Object.freeze(proposals) };
}
