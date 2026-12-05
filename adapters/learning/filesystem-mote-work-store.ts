import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import {
  transitionMoteBrief,
  validateMoteBriefRecord,
  type MoteBriefRecord,
} from "../../core/domain/brief.js";
import {
  approveMoteTasteProposal,
  validateMoteTasteEntry,
  validateMoteTasteProposal,
  type MoteTasteEntry,
  type MoteTasteProposal,
} from "../../core/domain/taste.js";
import type { MoteSkillEvalSuiteReport } from "../../core/services/skill-eval-runner.js";
import {
  validateMoteAgencyPolicy,
  type MoteAgencyPolicy,
} from "../../core/domain/agency.js";
import {
  validateMoteMemorySuggestion,
  type MoteMemorySuggestion,
} from "../../core/services/work-reflection.js";
import {
  openMoteLearningDb,
  withMoteLearningTransaction,
} from "./sqlite-learning-db.js";

function safeId(value: string, code: string): string {
  const normalized = value.trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/u.test(normalized)) throw new Error(code);
  return normalized;
}

function canonical(value: unknown): string {
  return JSON.stringify(value);
}

function same(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

export class FilesystemMoteWorkLearningStore {
  private readonly db: DatabaseSync;

  constructor(
    readonly vaultRoot: string,
    options: { readonly readOnly?: boolean } = {},
  ) {
    this.db = openMoteLearningDb(vaultRoot, options);
  }

  putBrief(brief: MoteBriefRecord): {
    readonly status: "created" | "already_exists";
    readonly brief: MoteBriefRecord;
  } {
    const checked = validateMoteBriefRecord(brief);
    return withMoteLearningTransaction(this.db, () => {
      const current = this.db.prepare(
        "SELECT r.payload FROM mote_brief_current c " +
          "JOIN mote_brief_revisions r ON r.brief_id=c.brief_id AND r.revision=c.revision " +
          "WHERE c.brief_id=?",
      ).get(checked.id) as { payload: string } | undefined;
      if (current !== undefined) {
        const existing = validateMoteBriefRecord(
          JSON.parse(current.payload) as MoteBriefRecord,
        );
        if (!same(existing, checked)) throw new Error("mote_brief_id_conflict");
        return { status: "already_exists" as const, brief: existing };
      }
      this.db.prepare(
        "INSERT INTO mote_brief_revisions(brief_id,revision,payload) VALUES(?,?,?)",
      ).run(checked.id, 1, canonical(checked));
      this.db.prepare(
        "INSERT INTO mote_brief_current(brief_id,revision) VALUES(?,?)",
      ).run(checked.id, 1);
      return { status: "created" as const, brief: checked };
    });
  }

  updateBrief(brief: MoteBriefRecord): MoteBriefRecord {
    const checked = validateMoteBriefRecord(brief);
    return withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT c.revision,r.payload FROM mote_brief_current c " +
          "JOIN mote_brief_revisions r ON r.brief_id=c.brief_id AND r.revision=c.revision " +
          "WHERE c.brief_id=?",
      ).get(checked.id) as { revision: number; payload: string } | undefined;
      if (row === undefined) throw new Error("mote_brief_missing");
      const existing = validateMoteBriefRecord(
        JSON.parse(row.payload) as MoteBriefRecord,
      );
      const expected = transitionMoteBrief(existing, {
        status: checked.status,
        resultSummary: checked.resultSummary,
        resultRefs: checked.resultRefs,
        failedAttempts: checked.failedAttempts,
        decisions: checked.decisions,
      });
      if (!same(expected, checked)) throw new Error("mote_brief_transition_conflict");
      if (same(existing, checked)) return existing;
      const revision = row.revision + 1;
      this.db.prepare(
        "INSERT INTO mote_brief_revisions(brief_id,revision,payload) VALUES(?,?,?)",
      ).run(checked.id, revision, canonical(checked));
      const changed = this.db.prepare(
        "UPDATE mote_brief_current SET revision=? WHERE brief_id=? AND revision=?",
      ).run(revision, checked.id, row.revision);
      if (Number(changed.changes) !== 1) throw new Error("mote_brief_revision_conflict");
      return checked;
    });
  }

  readBrief(id: string): MoteBriefRecord {
    const briefId = safeId(id, "mote_brief_id_invalid");
    const row = this.db.prepare(
      "SELECT r.payload FROM mote_brief_current c " +
        "JOIN mote_brief_revisions r ON r.brief_id=c.brief_id AND r.revision=c.revision " +
        "WHERE c.brief_id=?",
    ).get(briefId) as { payload: string } | undefined;
    if (row === undefined) throw new Error("mote_brief_missing");
    return validateMoteBriefRecord(JSON.parse(row.payload) as MoteBriefRecord);
  }

  readBriefs(): readonly MoteBriefRecord[] {
    const rows = this.db.prepare(
      "SELECT r.payload FROM mote_brief_current c " +
        "JOIN mote_brief_revisions r ON r.brief_id=c.brief_id AND r.revision=c.revision " +
        "ORDER BY c.brief_id",
    ).all() as Array<{ payload: string }>;
    return rows.map((row) =>
      validateMoteBriefRecord(JSON.parse(row.payload) as MoteBriefRecord)
    );
  }

  putTasteEntry(entry: MoteTasteEntry): {
    readonly status: "created" | "already_exists";
    readonly entry: MoteTasteEntry;
  } {
    const checked = validateMoteTasteEntry(entry);
    return withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT payload FROM mote_taste_entries WHERE taste_id=?",
      ).get(checked.id) as { payload: string } | undefined;
      if (row !== undefined) {
        const existing = validateMoteTasteEntry(
          JSON.parse(row.payload) as MoteTasteEntry,
        );
        if (!same(existing, checked)) throw new Error("mote_taste_entry_id_conflict");
        return { status: "already_exists" as const, entry: existing };
      }
      this.db.prepare(
        "INSERT INTO mote_taste_entries(taste_id,payload) VALUES(?,?)",
      ).run(checked.id, canonical(checked));
      return { status: "created" as const, entry: checked };
    });
  }

  readTasteEntries(): readonly MoteTasteEntry[] {
    const rows = this.db.prepare(
      "SELECT payload FROM mote_taste_entries ORDER BY taste_id",
    ).all() as Array<{ payload: string }>;
    return rows.map((row) =>
      validateMoteTasteEntry(JSON.parse(row.payload) as MoteTasteEntry)
    );
  }

  putTasteProposal(proposal: MoteTasteProposal): {
    readonly status: "created" | "already_exists";
    readonly proposal: MoteTasteProposal;
  } {
    const checked = validateMoteTasteProposal(proposal);
    return withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT proposal_hash,payload FROM mote_taste_proposals WHERE proposal_id=?",
      ).get(checked.proposalId) as
        | { proposal_hash: string; payload: string }
        | undefined;
      if (row !== undefined) {
        const existing = validateMoteTasteProposal(
          JSON.parse(row.payload) as MoteTasteProposal,
        );
        if (
          row.proposal_hash !== checked.proposalHash ||
          existing.proposalHash !== checked.proposalHash
        ) {
          throw new Error("mote_taste_proposal_id_conflict");
        }
        return { status: "already_exists" as const, proposal: existing };
      }
      this.db.prepare(
        "INSERT INTO mote_taste_proposals(proposal_id,proposal_hash,payload) VALUES(?,?,?)",
      ).run(checked.proposalId, checked.proposalHash, canonical(checked));
      return { status: "created" as const, proposal: checked };
    });
  }

  readTasteProposals(): ReadonlyArray<{
    readonly proposal: MoteTasteProposal;
    readonly status: "candidate" | "approved";
  }> {
    const rows = this.db.prepare(
      "SELECT p.payload AS proposal_payload,a.proposal_id AS approved " +
        "FROM mote_taste_proposals p LEFT JOIN mote_taste_approvals a " +
        "ON a.proposal_id=p.proposal_id ORDER BY p.proposal_id",
    ).all() as Array<{ proposal_payload: string; approved: string | null }>;
    return rows.map((row) => ({
      proposal: validateMoteTasteProposal(
        JSON.parse(row.proposal_payload) as MoteTasteProposal,
      ),
      status: row.approved === null ? "candidate" as const : "approved" as const,
    }));
  }

  approveTasteProposal(
    proposalIdValue: string,
    approvedAt: string,
  ): MoteTasteEntry {
    const proposalId = safeId(
      proposalIdValue,
      "mote_taste_proposal_id_invalid",
    );
    return withMoteLearningTransaction(this.db, () => {
      const existingApproval = this.db.prepare(
        "SELECT taste_entry_id FROM mote_taste_approvals WHERE proposal_id=?",
      ).get(proposalId) as { taste_entry_id: string } | undefined;
      if (existingApproval !== undefined) {
        const row = this.db.prepare(
          "SELECT payload FROM mote_taste_entries WHERE taste_id=?",
        ).get(existingApproval.taste_entry_id) as { payload: string } | undefined;
        if (row === undefined) throw new Error("mote_taste_receipt_invalid");
        return validateMoteTasteEntry(JSON.parse(row.payload) as MoteTasteEntry);
      }

      const proposalRow = this.db.prepare(
        "SELECT payload FROM mote_taste_proposals WHERE proposal_id=?",
      ).get(proposalId) as { payload: string } | undefined;
      if (proposalRow === undefined) throw new Error("mote_taste_proposal_missing");
      const proposal = validateMoteTasteProposal(
        JSON.parse(proposalRow.payload) as MoteTasteProposal,
      );
      const entry = approveMoteTasteProposal(proposal, approvedAt);
      const existingEntry = this.db.prepare(
        "SELECT payload FROM mote_taste_entries WHERE taste_id=?",
      ).get(entry.id) as { payload: string } | undefined;
      if (existingEntry === undefined) {
        this.db.prepare(
          "INSERT INTO mote_taste_entries(taste_id,payload) VALUES(?,?)",
        ).run(entry.id, canonical(entry));
      } else if (!same(
        validateMoteTasteEntry(JSON.parse(existingEntry.payload) as MoteTasteEntry),
        entry,
      )) {
        throw new Error("mote_taste_entry_id_conflict");
      }
      this.db.prepare(
        "INSERT INTO mote_taste_approvals(proposal_id,taste_entry_id,approved_at,payload) VALUES(?,?,?,?)",
      ).run(
        proposalId,
        entry.id,
        entry.createdAt,
        canonical({
          schemaVersion: 1,
          proposalId,
          tasteEntryId: entry.id,
          approvedAt: entry.createdAt,
        }),
      );
      return entry;
    });
  }

  putEvalResult(report: MoteSkillEvalSuiteReport): string {
    const safeSkill = safeId(report.skillId, "mote_eval_skill_invalid");
    const safeRun = safeId(report.runId, "mote_eval_run_invalid");
    withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT payload FROM mote_eval_results WHERE skill_id=? AND run_id=?",
      ).get(safeSkill, safeRun) as { payload: string } | undefined;
      if (row !== undefined) {
        if (row.payload !== canonical(report)) throw new Error("mote_eval_run_id_conflict");
        return;
      }
      this.db.prepare(
        "INSERT INTO mote_eval_results(skill_id,run_id,payload) VALUES(?,?,?)",
      ).run(safeSkill, safeRun, canonical(report));
    });
    return "learning.sqlite:mote_eval_results:" + safeSkill + ":" + safeRun;
  }

  readEvalResults(skillIdValue: string): readonly MoteSkillEvalSuiteReport[] {
    const skillId = safeId(skillIdValue, "mote_eval_skill_invalid");
    const rows = this.db.prepare(
      "SELECT payload FROM mote_eval_results WHERE skill_id=? ORDER BY run_id",
    ).all(skillId) as Array<{ payload: string }>;
    return rows.map((row) => JSON.parse(row.payload) as MoteSkillEvalSuiteReport);
  }

  putMemorySuggestion(suggestion: MoteMemorySuggestion): {
    readonly status: "created" | "already_exists";
    readonly suggestion: MoteMemorySuggestion;
  } {
    const checked = validateMoteMemorySuggestion(suggestion);
    return withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT suggestion_hash,payload FROM mote_memory_suggestions WHERE suggestion_id=?",
      ).get(checked.suggestionId) as
        | { suggestion_hash: string; payload: string }
        | undefined;
      if (row !== undefined) {
        const existing = validateMoteMemorySuggestion(
          JSON.parse(row.payload) as MoteMemorySuggestion,
        );
        if (
          row.suggestion_hash !== checked.suggestionHash ||
          existing.suggestionHash !== checked.suggestionHash
        ) {
          throw new Error("mote_memory_suggestion_id_conflict");
        }
        return { status: "already_exists" as const, suggestion: existing };
      }
      this.db.prepare(
        "INSERT INTO mote_memory_suggestions(suggestion_id,suggestion_hash,payload) VALUES(?,?,?)",
      ).run(checked.suggestionId, checked.suggestionHash, canonical(checked));
      return { status: "created" as const, suggestion: checked };
    });
  }

  readMemorySuggestions(): ReadonlyArray<{
    readonly suggestion: MoteMemorySuggestion;
    readonly status: "candidate" | "submitted";
  }> {
    const rows = this.db.prepare(
      "SELECT s.payload AS suggestion_payload,r.suggestion_id AS submitted " +
        "FROM mote_memory_suggestions s LEFT JOIN mote_memory_suggestion_receipts r " +
        "ON r.suggestion_id=s.suggestion_id ORDER BY s.suggestion_id",
    ).all() as Array<{ suggestion_payload: string; submitted: string | null }>;
    return rows.map((row) => ({
      suggestion: validateMoteMemorySuggestion(
        JSON.parse(row.suggestion_payload) as MoteMemorySuggestion,
      ),
      status: row.submitted === null ? "candidate" as const : "submitted" as const,
    }));
  }

  readMemorySuggestion(idValue: string): MoteMemorySuggestion {
    const id = safeId(idValue, "mote_memory_suggestion_id_invalid");
    const row = this.db.prepare(
      "SELECT payload FROM mote_memory_suggestions WHERE suggestion_id=?",
    ).get(id) as { payload: string } | undefined;
    if (row === undefined) throw new Error("mote_memory_suggestion_missing");
    return validateMoteMemorySuggestion(
      JSON.parse(row.payload) as MoteMemorySuggestion,
    );
  }

  recordMemorySuggestionSubmission(input: {
    readonly suggestionId: string;
    readonly receipt: unknown;
    readonly submittedAt: string;
  }): void {
    const id = safeId(input.suggestionId, "mote_memory_suggestion_id_invalid");
    const payload = canonical({
      schemaVersion: 1,
      suggestionId: id,
      submittedAt: input.submittedAt,
      receipt: input.receipt,
    });
    withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT payload FROM mote_memory_suggestion_receipts WHERE suggestion_id=?",
      ).get(id) as { payload: string } | undefined;
      if (row !== undefined) {
        if (row.payload !== payload) {
          throw new Error("mote_memory_suggestion_receipt_conflict");
        }
        return;
      }
      this.db.prepare(
        "INSERT INTO mote_memory_suggestion_receipts(suggestion_id,payload) VALUES(?,?)",
      ).run(id, payload);
    });
  }

  readAgencyPolicy(): MoteAgencyPolicy | null {
    const row = this.db.prepare(
      "SELECT payload FROM mote_agency_revisions ORDER BY revision DESC LIMIT 1",
    ).get() as { payload: string } | undefined;
    return row === undefined
      ? null
      : validateMoteAgencyPolicy(JSON.parse(row.payload) as MoteAgencyPolicy);
  }

  putAgencyPolicy(policy: MoteAgencyPolicy): MoteAgencyPolicy {
    const checked = validateMoteAgencyPolicy(policy);
    return withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT COALESCE(MAX(revision),0) AS revision FROM mote_agency_revisions",
      ).get() as { revision: number };
      if (checked.revision !== row.revision + 1) {
        throw new Error("mote_agency_revision_invalid");
      }
      this.db.prepare(
        "INSERT INTO mote_agency_revisions(revision,payload) VALUES(?,?)",
      ).run(checked.revision, canonical(checked));
      return checked;
    });
  }

  readNightlyReport(
    dateValue: string,
    evidenceDigest: string,
  ): { readonly report: unknown; readonly completedAt: string | null } | null {
    const date = dateValue.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
      throw new Error("mote_nightly_date_invalid");
    }
    if (!/^[a-f0-9]{64}$/u.test(evidenceDigest)) {
      throw new Error("mote_nightly_evidence_digest_invalid");
    }
    const row = this.db.prepare(
      "SELECT payload,completed_at FROM mote_nightly_reports " +
        "WHERE report_date=? AND evidence_digest=?",
    ).get(date, evidenceDigest) as
      | { payload: string; completed_at: string | null }
      | undefined;
    return row === undefined
      ? null
      : {
          report: JSON.parse(row.payload) as unknown,
          completedAt: row.completed_at,
        };
  }

  stageNightlyReport(input: {
    readonly date: string;
    readonly evidenceDigest: string;
    readonly report: unknown;
  }): void {
    const date = input.date.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
      throw new Error("mote_nightly_date_invalid");
    }
    if (!/^[a-f0-9]{64}$/u.test(input.evidenceDigest)) {
      throw new Error("mote_nightly_evidence_digest_invalid");
    }
    const payload = canonical(input.report);
    withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT payload FROM mote_nightly_reports " +
          "WHERE report_date=? AND evidence_digest=?",
      ).get(date, input.evidenceDigest) as { payload: string } | undefined;
      if (row !== undefined) {
        if (row.payload !== payload) {
          throw new Error("mote_nightly_report_conflict");
        }
        return;
      }
      this.db.prepare(
        "INSERT INTO mote_nightly_reports" +
          "(report_date,evidence_digest,payload,completed_at) VALUES(?,?,?,NULL)",
      ).run(date, input.evidenceDigest, payload);
    });
  }

  completeNightlyReport(input: {
    readonly date: string;
    readonly evidenceDigest: string;
    readonly completedAt: string;
  }): void {
    const date = input.date.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
      throw new Error("mote_nightly_date_invalid");
    }
    if (!/^[a-f0-9]{64}$/u.test(input.evidenceDigest)) {
      throw new Error("mote_nightly_evidence_digest_invalid");
    }
    const completedAt = new Date(Date.parse(input.completedAt)).toISOString();
    withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT completed_at FROM mote_nightly_reports " +
          "WHERE report_date=? AND evidence_digest=?",
      ).get(date, input.evidenceDigest) as
        | { completed_at: string | null }
        | undefined;
      if (row === undefined) throw new Error("mote_nightly_report_missing");
      if (row.completed_at !== null) return;
      this.db.prepare(
        "UPDATE mote_nightly_reports SET completed_at=? " +
          "WHERE report_date=? AND evidence_digest=? AND completed_at IS NULL",
      ).run(completedAt, date, input.evidenceDigest);
    });
  }

  putNightlyReport(input: {
    readonly date: string;
    readonly report: unknown;
  }): string {
    const digest = createHash("sha256")
      .update(canonical(input.report), "utf8")
      .digest("hex");
    this.stageNightlyReport({
      date: input.date,
      evidenceDigest: digest,
      report: input.report,
    });
    this.completeNightlyReport({
      date: input.date,
      evidenceDigest: digest,
      completedAt: new Date().toISOString(),
    });
    return "learning.sqlite:mote_nightly_reports:" + input.date + ":" + digest;
  }

  close(): void {
    this.db.close();
  }
}
