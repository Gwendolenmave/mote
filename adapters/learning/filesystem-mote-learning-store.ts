import type { DatabaseSync } from "node:sqlite";

import {
  MOTE_SKILL_ID,
  validateMoteLearningProposal,
  validateMoteSkillEvalCase,
  type MoteLearningProposal,
  type MoteSkillEvalCase,
  type MoteSkillRecord,
} from "../../core/domain/learning.js";
import {
  MOTE_LEARNING_SQLITE_SCHEMA_VERSION,
  backupMoteLearningDb,
  moteLearningAuthorityDigest,
  openMoteLearningDb,
  withMoteLearningTransaction,
} from "./sqlite-learning-db.js";

interface ApprovalReceipt {
  readonly schemaVersion: 1;
  readonly proposalId: string;
  readonly skillId: string;
  readonly revision: number;
  readonly approvedAt: string;
}

function instant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_learning_approval_time_invalid");
  return new Date(ms).toISOString();
}

function safeId(value: string, code: string): string {
  const id = value.trim();
  if (!/^[a-z0-9][a-z0-9._:-]{0,127}$/u.test(id)) throw new Error(code);
  return id;
}

function skillId(value: string): string {
  const id = value.trim().toLowerCase();
  if (!MOTE_SKILL_ID.test(id)) throw new Error("mote_skill_id_invalid");
  return id;
}

function canonical(value: unknown): string {
  return JSON.stringify(value);
}

export class FilesystemMoteLearningStore {
  private readonly db: DatabaseSync;

  constructor(
    readonly vaultRoot: string,
    options: { readonly readOnly?: boolean } = {},
  ) {
    this.db = openMoteLearningDb(vaultRoot, options);
  }

  get schemaVersion(): number {
    return MOTE_LEARNING_SQLITE_SCHEMA_VERSION;
  }

  submitProposal(proposal: MoteLearningProposal): {
    readonly status: "created" | "already_exists";
    readonly proposal: MoteLearningProposal;
  } {
    const checked = validateMoteLearningProposal(proposal);
    return withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT proposal_hash,payload FROM mote_skill_proposals WHERE proposal_id=?",
      ).get(checked.proposalId) as
        | { proposal_hash: string; payload: string }
        | undefined;
      if (row !== undefined) {
        const existing = validateMoteLearningProposal(
          JSON.parse(row.payload) as MoteLearningProposal,
        );
        if (
          row.proposal_hash !== checked.proposalHash ||
          existing.proposalHash !== checked.proposalHash
        ) {
          throw new Error("mote_learning_proposal_id_conflict");
        }
        return { status: "already_exists" as const, proposal: existing };
      }
      this.db.prepare(
        "INSERT INTO mote_skill_proposals(proposal_id,proposal_hash,payload) VALUES(?,?,?)",
      ).run(checked.proposalId, checked.proposalHash, canonical(checked));
      return { status: "created" as const, proposal: checked };
    });
  }

  readProposal(proposalId: string): MoteLearningProposal {
    const id = safeId(proposalId, "mote_learning_proposal_id_invalid");
    const row = this.db.prepare(
      "SELECT payload FROM mote_skill_proposals WHERE proposal_id=?",
    ).get(id) as { payload: string } | undefined;
    if (row === undefined) throw new Error("mote_learning_proposal_missing");
    return validateMoteLearningProposal(
      JSON.parse(row.payload) as MoteLearningProposal,
    );
  }

  listProposals(): ReadonlyArray<{
    readonly proposal: MoteLearningProposal;
    readonly status: "candidate" | "approved";
    readonly receipt: ApprovalReceipt | null;
  }> {
    const rows = this.db.prepare(
      "SELECT p.payload AS proposal_payload,a.payload AS receipt_payload " +
        "FROM mote_skill_proposals p LEFT JOIN mote_skill_approvals a " +
        "ON a.proposal_id=p.proposal_id ORDER BY p.proposal_id",
    ).all() as Array<{
      proposal_payload: string;
      receipt_payload: string | null;
    }>;
    return rows.map((row) => {
      const proposal = validateMoteLearningProposal(
        JSON.parse(row.proposal_payload) as MoteLearningProposal,
      );
      const receipt = row.receipt_payload === null
        ? null
        : JSON.parse(row.receipt_payload) as ApprovalReceipt;
      return {
        proposal,
        status: receipt === null ? "candidate" as const : "approved" as const,
        receipt,
      };
    });
  }

  approveProposal(
    proposalIdValue: string,
    approvedAtValue: string,
  ): MoteSkillRecord {
    const proposalId = safeId(
      proposalIdValue,
      "mote_learning_proposal_id_invalid",
    );
    const approvedAt = instant(approvedAtValue);
    return withMoteLearningTransaction(this.db, () => {
      const proposalRow = this.db.prepare(
        "SELECT payload FROM mote_skill_proposals WHERE proposal_id=?",
      ).get(proposalId) as { payload: string } | undefined;
      if (proposalRow === undefined) throw new Error("mote_learning_proposal_missing");
      const proposal = validateMoteLearningProposal(
        JSON.parse(proposalRow.payload) as MoteLearningProposal,
      );
      const id = skillId(proposal.draft.id);

      const approvalRow = this.db.prepare(
        "SELECT skill_id,revision,approved_at,payload FROM mote_skill_approvals WHERE proposal_id=?",
      ).get(proposalId) as
        | {
            skill_id: string;
            revision: number;
            approved_at: string;
            payload: string;
          }
        | undefined;
      if (approvalRow !== undefined) {
        if (approvalRow.skill_id !== id) {
          throw new Error("mote_learning_receipt_invalid");
        }
        const version = this.db.prepare(
          "SELECT payload FROM mote_skill_versions WHERE skill_id=? AND revision=?",
        ).get(id, approvalRow.revision) as { payload: string } | undefined;
        if (version === undefined) throw new Error("mote_skill_record_missing");
        const current = this.db.prepare(
          "SELECT revision FROM mote_skill_current WHERE skill_id=?",
        ).get(id) as { revision: number } | undefined;
        if (current === undefined || current.revision < approvalRow.revision) {
          this.db.prepare(
            "INSERT INTO mote_skill_current(skill_id,revision) VALUES(?,?) " +
              "ON CONFLICT(skill_id) DO UPDATE SET revision=excluded.revision " +
              "WHERE mote_skill_current.revision < excluded.revision",
          ).run(id, approvalRow.revision);
        }
        return JSON.parse(version.payload) as MoteSkillRecord;
      }

      const current = this.db.prepare(
        "SELECT COALESCE(MAX(revision),0) AS revision FROM mote_skill_versions WHERE skill_id=?",
      ).get(id) as { revision: number };
      const revision = current.revision + 1;
      const record: MoteSkillRecord = Object.freeze({
        schemaVersion: 1,
        ...proposal.draft,
        revision,
        approvedAt,
        sourceProposalId: proposal.proposalId,
      });
      const receipt: ApprovalReceipt = {
        schemaVersion: 1,
        proposalId,
        skillId: id,
        revision,
        approvedAt,
      };
      this.db.prepare(
        "INSERT INTO mote_skill_versions(skill_id,revision,payload) VALUES(?,?,?)",
      ).run(id, revision, canonical(record));
      this.db.prepare(
        "INSERT INTO mote_skill_approvals(proposal_id,skill_id,revision,approved_at,payload) VALUES(?,?,?,?,?)",
      ).run(proposalId, id, revision, approvedAt, canonical(receipt));
      this.db.prepare(
        "INSERT INTO mote_skill_current(skill_id,revision) VALUES(?,?) " +
          "ON CONFLICT(skill_id) DO UPDATE SET revision=excluded.revision",
      ).run(id, revision);
      return record;
    });
  }

  readSkills(): readonly MoteSkillRecord[] {
    const rows = this.db.prepare(
      "SELECT v.payload FROM mote_skill_current c " +
        "JOIN mote_skill_versions v ON v.skill_id=c.skill_id AND v.revision=c.revision " +
        "ORDER BY c.skill_id",
    ).all() as Array<{ payload: string }>;
    return rows.map((row) => JSON.parse(row.payload) as MoteSkillRecord);
  }

  putEvalCase(evalCase: MoteSkillEvalCase): {
    readonly status: "created" | "already_exists";
    readonly evalCase: MoteSkillEvalCase;
  } {
    const checked = validateMoteSkillEvalCase(evalCase);
    return withMoteLearningTransaction(this.db, () => {
      const row = this.db.prepare(
        "SELECT payload FROM mote_skill_eval_cases WHERE skill_id=? AND case_id=?",
      ).get(checked.skillId, checked.id) as { payload: string } | undefined;
      if (row !== undefined) {
        const existing = validateMoteSkillEvalCase(
          JSON.parse(row.payload) as MoteSkillEvalCase,
        );
        if (canonical(existing) !== canonical(checked)) {
          throw new Error("mote_skill_eval_id_conflict");
        }
        return { status: "already_exists" as const, evalCase: existing };
      }
      this.db.prepare(
        "INSERT INTO mote_skill_eval_cases(skill_id,case_id,payload) VALUES(?,?,?)",
      ).run(checked.skillId, checked.id, canonical(checked));
      return { status: "created" as const, evalCase: checked };
    });
  }

  readEvalCases(id?: string): readonly MoteSkillEvalCase[] {
    const rows = id === undefined
      ? this.db.prepare(
          "SELECT payload FROM mote_skill_eval_cases ORDER BY skill_id,case_id",
        ).all()
      : this.db.prepare(
          "SELECT payload FROM mote_skill_eval_cases WHERE skill_id=? ORDER BY case_id",
        ).all(skillId(id));
    return (rows as Array<{ payload: string }>).map((row) =>
      validateMoteSkillEvalCase(JSON.parse(row.payload) as MoteSkillEvalCase)
    );
  }

  authorityDigest(): string {
    return moteLearningAuthorityDigest(this.db);
  }

  backupTo(destinationPath: string): {
    readonly schemaVersion: number;
    readonly integrity: "ok";
  } {
    return backupMoteLearningDb(this.db, destinationPath);
  }

  close(): void {
    this.db.close();
  }
}
