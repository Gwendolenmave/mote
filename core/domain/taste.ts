import { createHash } from "node:crypto";

import type { MoteLearningEvidenceRef } from "./learning.js";

export type MoteTasteEntryKind =
  | "love"
  | "hate"
  | "always"
  | "never"
  | "bar";

export interface MoteTasteEntry {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly kind: MoteTasteEntryKind;
  readonly text: string;
  readonly reason: string;
  readonly createdAt: string;
  readonly source: "owner" | "approved_reflection";
  readonly sourceRefs: readonly string[];
  readonly evidenceRefs: readonly MoteLearningEvidenceRef[];
}

export interface MoteTasteProposal {
  readonly schemaVersion: 1;
  readonly proposalId: string;
  readonly kind: "taste";
  readonly createdAt: string;
  readonly tasteKind: MoteTasteEntryKind;
  readonly text: string;
  readonly reason: string;
  readonly rationale: string;
  readonly evidenceRefs: readonly MoteLearningEvidenceRef[];
  readonly proposalHash: string;
}

function bounded(value: string, code: string, max: number): string {
  const normalized = value.trim();
  if (normalized.length === 0 || Array.from(normalized).length > max) {
    throw new Error(code);
  }
  return normalized;
}

function instant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_taste_time_invalid");
  return new Date(ms).toISOString();
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

function evidence(
  refs: readonly MoteLearningEvidenceRef[],
): readonly MoteLearningEvidenceRef[] {
  if (!Array.isArray(refs) || refs.length > 32) {
    throw new Error("mote_taste_evidence_invalid");
  }
  return Object.freeze(refs.map((ref) => ({
    kind: ref.kind,
    id: bounded(ref.id, "mote_taste_evidence_invalid", 256),
    versionHash:
      ref.versionHash === undefined || ref.versionHash === null
        ? null
        : bounded(
            ref.versionHash,
            "mote_taste_evidence_invalid",
            256,
          ),
  })));
}

export function createOwnerTasteEntry(input: {
  readonly kind: MoteTasteEntryKind;
  readonly text: string;
  readonly reason: string;
  readonly createdAt: string;
  readonly sourceRefs?: readonly string[];
}): MoteTasteEntry {
  const createdAt = instant(input.createdAt);
  const text = bounded(input.text, "mote_taste_text_invalid", 4000);
  const reason = bounded(input.reason, "mote_taste_reason_invalid", 3000);
  const sourceRefs = Object.freeze((input.sourceRefs ?? []).map((value) =>
    bounded(value, "mote_taste_source_ref_invalid", 2000)
  ));
  if (sourceRefs.length > 32) throw new Error("mote_taste_source_ref_invalid");
  return Object.freeze({
    schemaVersion: 1,
    id: "taste-" + hash({
      kind: input.kind,
      text,
      reason,
      createdAt,
      sourceRefs,
    }).slice(0, 24),
    kind: input.kind,
    text,
    reason,
    createdAt,
    source: "owner",
    sourceRefs,
    evidenceRefs: [],
  });
}

export function buildMoteTasteProposal(input: {
  readonly tasteKind: MoteTasteEntryKind;
  readonly text: string;
  readonly reason: string;
  readonly rationale: string;
  readonly createdAt: string;
  readonly evidenceRefs: readonly MoteLearningEvidenceRef[];
}): MoteTasteProposal {
  if (!["love", "hate", "always", "never", "bar"].includes(input.tasteKind)) {
    throw new Error("mote_taste_kind_invalid");
  }
  const createdAt = instant(input.createdAt);
  const text = bounded(input.text, "mote_taste_text_invalid", 4000);
  const reason = bounded(input.reason, "mote_taste_reason_invalid", 3000);
  const rationale = bounded(
    input.rationale,
    "mote_taste_rationale_invalid",
    3000,
  );
  const evidenceRefs = evidence(input.evidenceRefs);
  if (evidenceRefs.length === 0) throw new Error("mote_taste_evidence_invalid");
  const proposalHash = hash({
    tasteKind: input.tasteKind,
    text,
    reason,
    rationale,
    evidenceRefs,
  });
  return Object.freeze({
    schemaVersion: 1,
    proposalId:
      "taste-" + input.tasteKind + "-" + proposalHash.slice(0, 24),
    kind: "taste",
    createdAt,
    tasteKind: input.tasteKind,
    text,
    reason,
    rationale,
    evidenceRefs,
    proposalHash,
  });
}

export function validateMoteTasteProposal(
  input: MoteTasteProposal,
): MoteTasteProposal {
  if (input.schemaVersion !== 1 || input.kind !== "taste") {
    throw new Error("mote_taste_proposal_invalid");
  }
  const rebuilt = buildMoteTasteProposal({
    tasteKind: input.tasteKind,
    text: input.text,
    reason: input.reason,
    rationale: input.rationale,
    createdAt: input.createdAt,
    evidenceRefs: input.evidenceRefs,
  });
  if (
    rebuilt.proposalId !== input.proposalId ||
    rebuilt.proposalHash !== input.proposalHash
  ) {
    throw new Error("mote_taste_proposal_digest_mismatch");
  }
  return rebuilt;
}

export function validateMoteTasteEntry(
  input: MoteTasteEntry,
): MoteTasteEntry {
  if (input.schemaVersion !== 1) throw new Error("mote_taste_entry_invalid");
  const createdAt = instant(input.createdAt);
  const text = bounded(input.text, "mote_taste_text_invalid", 4000);
  const reason = bounded(input.reason, "mote_taste_reason_invalid", 3000);
  if (!["love", "hate", "always", "never", "bar"].includes(input.kind)) {
    throw new Error("mote_taste_kind_invalid");
  }
  if (input.source === "owner") {
    const rebuilt = createOwnerTasteEntry({
      kind: input.kind,
      text,
      reason,
      createdAt,
      sourceRefs: input.sourceRefs,
    });
    if (rebuilt.id !== input.id) throw new Error("mote_taste_entry_invalid");
    return rebuilt;
  }
  if (input.source !== "approved_reflection") {
    throw new Error("mote_taste_entry_invalid");
  }
  const refs = evidence(input.evidenceRefs);
  if (refs.length === 0) throw new Error("mote_taste_evidence_invalid");
  return Object.freeze({
    schemaVersion: 1,
    id: bounded(input.id, "mote_taste_entry_invalid", 128),
    kind: input.kind,
    text,
    reason,
    createdAt,
    source: input.source,
    sourceRefs: Object.freeze(
      (input.sourceRefs ?? []).map((value) =>
        bounded(value, "mote_taste_source_ref_invalid", 2000)
      ),
    ),
    evidenceRefs: refs,
  });
}

export function approveMoteTasteProposal(
  proposal: MoteTasteProposal,
  approvedAtValue: string,
): MoteTasteEntry {
  const approvedAt = instant(approvedAtValue);
  return Object.freeze({
    schemaVersion: 1,
    id: "taste-" + proposal.proposalHash.slice(0, 24),
    kind: proposal.tasteKind,
    text: proposal.text,
    reason: proposal.reason,
    createdAt: approvedAt,
    source: "approved_reflection",
    sourceRefs: [],
    evidenceRefs: proposal.evidenceRefs,
  });
}

export function renderMoteTasteMarkdown(
  entries: readonly MoteTasteEntry[],
): string {
  const group = (kind: MoteTasteEntryKind, title: string): string => {
    const selected = entries.filter((entry) => entry.kind === kind);
    return [
      "## " + title,
      "",
      selected.length === 0
        ? "_None recorded._"
        : selected.map((entry) =>
            "- " + entry.text + "\n  - Why: " + entry.reason +
            (entry.sourceRefs.length === 0
              ? ""
              : "\n  - References: " + entry.sourceRefs.join(", "))
          ).join("\n"),
    ].join("\n");
  };
  return [
    "# Taste",
    "",
    "User-owned quality preferences and approved evidence-backed patterns.",
    "",
    group("love", "Work I love"),
    "",
    group("hate", "Work I hate"),
    "",
    group("always", "Always"),
    "",
    group("never", "Never"),
    "",
    group("bar", "The bar"),
  ].join("\n").trim() + "\n";
}
