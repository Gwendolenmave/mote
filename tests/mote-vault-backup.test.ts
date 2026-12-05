import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  createMoteVaultBackup,
  restoreMoteVaultBackup,
  verifyMoteVaultBackup,
} from "../adapters/backup/mote-vault.js";
import { SqliteMoteCurrentStore } from "../adapters/current/sqlite/mote-current-store.js";
import { SqliteMoteInterestStore } from "../adapters/interests/sqlite/mote-interest-store.js";
import { SqliteMoteMemoryStore } from "../adapters/memory/sqlite/mote-memory-store.js";
import { SqliteMoteProjectStore } from "../adapters/projects/sqlite/mote-project-store.js";
import { SqliteMoteEpisodeStore } from "../adapters/episodes/sqlite/mote-episode-store.js";
import { SqliteMoteContinuityStore } from "../adapters/continuity/sqlite/mote-continuity-store.js";
import { SqliteMoteEvidenceStore } from "../adapters/evidence/sqlite/mote-evidence-store.js";
import { SqliteMoteLearningAuthorityStore } from "../adapters/learning/sqlite-learning-db.js";
import { FilesystemMoteLearningStore } from "../adapters/learning/filesystem-mote-learning-store.js";
import { FilesystemMoteWorkLearningStore } from "../adapters/learning/filesystem-mote-work-store.js";
import {
  buildMoteContextReceipt,
  buildMoteInteractionSnapshot,
} from "../core/domain/interaction-evidence.js";
import { buildAgentActivityIdentity } from "../core/domain/agent-activity.js";
import { deriveMoteEpisodeId } from "../core/domain/episode.js";
import { createOwnerInterest } from "../core/domain/interest.js";
import { buildMoteLearningProposal } from "../core/domain/learning.js";
import { createMoteAgencyPolicy } from "../core/domain/agency.js";
import { createMoteBrief } from "../core/domain/brief.js";

function seedVault(vault: string): {
  readonly interestId: string;
} {
  mkdirSync(vault, { recursive: true });

  const memory = new SqliteMoteMemoryStore(join(vault, "memory.sqlite"));
  try {
    const outcome = memory.appendJoint(
      [{
        schemaVersion: 1,
        eventId: "vault-memory-created",
        occurredAt: "2026-12-02T00:00:00.000Z",
        event: {
          type: "memory_created",
          memoryId: "vault-memory",
          content: "The vault belongs to the user.",
          evidence: {
            kind: "owner_statement",
            source: { kind: "manual_entry", entryId: "vault-manual" },
          },
          scope: { kind: "global" },
          visibility: { kind: "shared" },
        },
      }],
      [{
        eventId: "vault-memory-confirmed",
        occurredAt: "2026-12-02T00:00:01.000Z",
        actor: { kind: "owner" },
        event: {
          type: "owner_confirmed",
          memoryId: "vault-memory",
        },
      }],
    );
    assert.equal(outcome.status, "appended");
  } finally {
    memory.close();
  }

  const current = new SqliteMoteCurrentStore(join(vault, "current.sqlite"));
  try {
    assert.equal(current.append([{
      schemaVersion: 1,
      eventId: "vault-current-created",
      occurredAt: "2026-12-02T00:00:00.000Z",
      event: {
        type: "current_state_created",
        currentId: "vault-current",
        value: "The user is testing a coordinated backup.",
        validFrom: "2026-12-02T00:00:00.000Z",
        validUntil: null,
        source: { kind: "manual_entry", entryId: "vault-current-manual" },
      },
    }]).status, "appended");
  } finally {
    current.close();
  }

  const interest = createOwnerInterest("portable context");
  const interests = new SqliteMoteInterestStore(
    join(vault, "interests.sqlite"),
  );
  try {
    assert.equal(interests.append([{
      schemaVersion: 1,
      eventId: "vault-interest-created",
      occurredAt: "2026-12-02T00:00:00.000Z",
      event: {
        type: "interest_created",
        interestId: interest.id,
        topic: interest.topic,
        origin: interest.origin,
      },
    }]).status, "appended");
    assert.equal(
      interests.reserveRun(
        "vault-run",
        "arti",
        interest.id,
        "2026-12-02T12:00:00.000Z",
      ),
      null,
    );
    interests.advanceRun(
      "vault-run",
      "arti",
      "reserved",
      "NO_ACTION",
      JSON.stringify({ reason: "fixture" }),
    );
  } finally {
    interests.close();
  }

  const projects = new SqliteMoteProjectStore(
    join(vault, "projects.sqlite"),
  );
  try {
    assert.equal(projects.append([{
      schemaVersion: 1,
      eventId: "vault-project-created",
      occurredAt: "2026-12-02T00:00:00.000Z",
      event: {
        type: "project_created",
        projectId: "finch",
        name: "Project Finch",
      },
    }]).status, "appended");
  } finally {
    projects.close();
  }

  const episodeSource = {
    kind: "manual_entry" as const,
    entryId: "vault-episode-manual",
    sourceHash: "e".repeat(64),
  };
  const episodes = new SqliteMoteEpisodeStore(
    join(vault, "episodes.sqlite"),
  );
  try {
    assert.equal(episodes.append([{
      schemaVersion: 1,
      eventId: "vault-episode-created",
      occurredAt: "2026-12-02T00:00:00.000Z",
      actor: { kind: "owner" },
      event: {
        type: "episode_created",
        snapshot: {
          episodeId: deriveMoteEpisodeId(episodeSource),
          title: "Vault continuity test",
          summary: "The user tested a coordinated vault backup.",
          claims: [],
          startedAt: "2026-12-02T00:00:00.000Z",
          endedAt: "2026-12-02T00:10:00.000Z",
          scope: { kind: "global" },
          source: episodeSource,
          provenance: { kind: "owner_authored" },
          revision: 0,
        },
      },
    }]).status, "appended");
  } finally {
    episodes.close();
  }

  const continuity = new SqliteMoteContinuityStore(
    join(vault, "continuity.sqlite"),
  );
  try {
    const identity = buildAgentActivityIdentity({
      agentId: "arti",
      source: "mcp",
      conversationId: "vault-session",
      externalTurnKey: "vault-turn",
      jobId: "context",
    });
    assert.equal(continuity.appendActivity({
      schemaVersion: 1,
      identity,
      occurredAt: "2026-12-02T12:00:00.000Z",
      kind: "recall",
      scope: { kind: "global" },
      note: "Vault continuity fixture.",
      continuation: null,
      delivery: {
        kind: "no_send",
        reason: "fixture",
        text: null,
      },
      contextRefs: [],
      operationRefs: [],
    }).status, "appended");
  } finally {
    continuity.close();
  }

  const evidence = new SqliteMoteEvidenceStore(
    join(vault, "evidence.sqlite"),
  );
  try {
    const receipt = buildMoteContextReceipt({
      source: "vault-fixture",
      conversationId: "vault-session",
      turnId: "vault-turn",
      requestedAt: "2026-12-02T12:00:00.000Z",
      query: "backup evidence",
      scope: { kind: "global" },
      references: [],
    });
    const text = (role: "user" | "assistant", messageId: string, content: string) => ({
      messageId,
      role,
      kind: "text" as const,
      content,
      occurredAt: "2026-12-02T12:00:00.000Z",
      contentSha256: createHash("sha256").update(content, "utf8").digest("hex"),
    });
    const snapshot = buildMoteInteractionSnapshot({
      source: receipt.source,
      conversationId: receipt.conversationId,
      turnId: receipt.turnId,
      userMessage: text("user", "vault-user-message", "The backup test is trusted."),
      assistantMessage: text("assistant", "vault-assistant-message", "The receipt is durable."),
      scope: { kind: "global" },
      sourceRevision: "vault-fixture-v1",
      contextReceipt: receipt,
    });
    assert.equal(evidence.appendContextReceipt(receipt).status, "appended");
    assert.equal(evidence.appendInteraction([{
      schemaVersion: 1,
      eventId: "vault-interaction-created",
      occurredAt: "2026-12-02T12:00:00.000Z",
      event: { type: "interaction_created", snapshot },
    }]).status, "appended");
  } finally {
    evidence.close();
  }

  return { interestId: interest.id };
}

test("coordinated vault backup restores six authorities plus trusted evidence with identical digests", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-vault-backup-"));
  const vault = join(root, "vault");
  const backup = join(root, "backup");
  const restored = join(root, "restored");
  const fixture = seedVault(vault);

  try {
    const receipt = createMoteVaultBackup({
      vaultPath: vault,
      backupPath: backup,
      now: () => new Date("2026-12-02T12:34:56.000Z"),
    });

    assert.equal(receipt.schemaVersion, 6);
    assert.equal(receipt.createdAt, "2026-12-02T12:34:56.000Z");
    assert.deepEqual(verifyMoteVaultBackup(backup), receipt);
    assert.deepEqual(
      restoreMoteVaultBackup({
        backupPath: backup,
        destinationPath: restored,
      }),
      receipt,
    );

    const memory = new SqliteMoteMemoryStore(
      join(restored, "memory.sqlite"),
      { readOnly: true },
    );
    const current = new SqliteMoteCurrentStore(
      join(restored, "current.sqlite"),
      { readOnly: true },
    );
    const interests = new SqliteMoteInterestStore(
      join(restored, "interests.sqlite"),
      { readOnly: true },
    );
    const projects = new SqliteMoteProjectStore(
      join(restored, "projects.sqlite"),
      { readOnly: true },
    );
    const episodes = new SqliteMoteEpisodeStore(
      join(restored, "episodes.sqlite"),
      { readOnly: true },
    );
    const continuity = new SqliteMoteContinuityStore(
      join(restored, "continuity.sqlite"),
      { readOnly: true },
    );
    const evidence = new SqliteMoteEvidenceStore(
      join(restored, "evidence.sqlite"),
      { readOnly: true },
    );
    try {
      assert.equal(
        memory.authorityDigest(),
        receipt.files.memory.authoritySha256,
      );
      assert.equal(
        current.authorityDigest(),
        receipt.files.current.authoritySha256,
      );
      assert.equal(
        interests.authorityDigest(),
        receipt.files.interests.authoritySha256,
      );
      assert.equal(
        projects.authorityDigest(),
        receipt.files.projects.authoritySha256,
      );
      assert.equal(
        episodes.authorityDigest(),
        receipt.files.episodes.authoritySha256,
      );
      assert.equal(
        continuity.authorityDigest(),
        receipt.files.continuity.authoritySha256,
      );
      assert.equal(
        evidence.authorityDigest(),
        receipt.files.evidence.authoritySha256,
      );
      assert.equal(memory.read().memoryEvents.length, 1);
      assert.equal(current.readAll()[0]?.currentId, "vault-current");
      assert.equal(interests.readInterests()[0]?.id, fixture.interestId);
      assert.equal(interests.doctor().runCounts.NO_ACTION, 1);
      assert.equal(projects.readProjects()[0]?.projectId, "finch");
      assert.equal(
        episodes.readAll()[0]?.snapshot.title,
        "Vault continuity test",
      );
      assert.equal(continuity.readActivities({ limit: 10 }).length, 1);
      assert.equal(evidence.readContextReceipts().length, 1);
      assert.equal(evidence.readInteractions().length, 1);
    } finally {
      memory.close();
      current.close();
      interests.close();
      projects.close();
      episodes.close();
      continuity.close();
      evidence.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("whole-vault backup restores durable Work Learning state with the same authority digest", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-vault-learning-backup-"));
  const vault = join(root, "vault");
  const backup = join(root, "backup");
  const restored = join(root, "restored");
  seedVault(vault);

  const learning = new FilesystemMoteLearningStore(vault);
  const work = new FilesystemMoteWorkLearningStore(vault);
  try {
    const proposal = buildMoteLearningProposal({
      createdAt: "2026-12-02T12:00:00.000Z",
      rationale: "The owner taught a repeatable backup-safe procedure.",
      evidenceRefs: [{ kind: "other", id: "backup-learning-fixture" }],
      draft: {
        id: "backup-safe",
        title: "Backup safe",
        summary: "Preserve durable work state.",
        triggers: ["A whole-vault backup is requested."],
        procedure: ["Include the Work Learning authority."],
        doneCriteria: ["Restored Skills remain active."],
        mistakes: [],
        examples: [],
      },
    });
    learning.submitProposal(proposal);
    learning.approveProposal(proposal.proposalId, "2026-12-02T12:01:00.000Z");
    work.putAgencyPolicy(createMoteAgencyPolicy({
      revision: 1,
      updatedAt: "2026-12-02T12:02:00.000Z",
      mayDecideAlone: ["Run reversible local checks."],
      askFirst: ["Publish externally."],
    }));
    work.putBrief(createMoteBrief({
      createdAt: "2026-12-02T12:03:00.000Z",
      draft: {
        title: "Restore learning state",
        goal: "Prove Work Learning survives restore.",
        contextRefs: [],
        doneLooksLike: ["Skill, Agency and Brief are present."],
        avoid: [],
        checks: ["Open the restored learning authority."],
      },
    }));
  } finally {
    work.close();
    learning.close();
  }

  try {
    const receipt = createMoteVaultBackup({
      vaultPath: vault,
      backupPath: backup,
      now: () => new Date("2026-12-02T12:34:56.000Z"),
    });
    restoreMoteVaultBackup({
      backupPath: backup,
      destinationPath: restored,
    });

    const authority = new SqliteMoteLearningAuthorityStore(
      join(restored, "learning.sqlite"),
      { readOnly: true },
    );
    const restoredLearning = new FilesystemMoteLearningStore(restored, { readOnly: true });
    const restoredWork = new FilesystemMoteWorkLearningStore(restored, { readOnly: true });
    try {
      assert.equal(
        authority.authorityDigest(),
        receipt.files.learning.authoritySha256,
      );
      assert.equal(restoredLearning.readSkills()[0]?.id, "backup-safe");
      assert.equal(restoredWork.readAgencyPolicy()?.revision, 1);
      assert.equal(restoredWork.readBriefs()[0]?.title, "Restore learning state");
    } finally {
      restoredWork.close();
      restoredLearning.close();
      authority.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Work Learning writes during backup invalidate the coordinated snapshot", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-vault-learning-race-"));
  const vault = join(root, "vault");
  const backup = join(root, "backup");
  seedVault(vault);
  const work = new FilesystemMoteWorkLearningStore(vault);
  try {
    work.putAgencyPolicy(createMoteAgencyPolicy({
      revision: 1,
      updatedAt: "2026-12-02T12:00:00.000Z",
      mayDecideAlone: [],
      askFirst: ["Publish externally."],
    }));
  } finally {
    work.close();
  }

  try {
    assert.throws(
      () => createMoteVaultBackup({
        vaultPath: vault,
        backupPath: backup,
        hooks: {
          afterLearningBackup() {
            const concurrent = new FilesystemMoteWorkLearningStore(vault);
            try {
              concurrent.putAgencyPolicy(createMoteAgencyPolicy({
                revision: 2,
                updatedAt: "2026-12-02T12:05:00.000Z",
                mayDecideAlone: ["Run tests."],
                askFirst: ["Publish externally."],
              }));
            } finally {
              concurrent.close();
            }
          },
        },
      }),
      /mote_vault_changed_during_backup/u,
    );
    assert.equal(existsSync(backup), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("any authority change during the multi-file backup window invalidates the whole snapshot", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-vault-race-"));
  const vault = join(root, "vault");
  const backup = join(root, "backup");
  seedVault(vault);

  try {
    assert.throws(
      () => createMoteVaultBackup({
        vaultPath: vault,
        backupPath: backup,
        now: () => new Date("2026-12-02T12:34:56.000Z"),
        hooks: {
          afterMemoryBackup() {
            const current = new SqliteMoteCurrentStore(
              join(vault, "current.sqlite"),
            );
            try {
              assert.equal(current.append([{
                schemaVersion: 1,
                eventId: "vault-current-raced",
                occurredAt: "2026-12-02T12:00:00.000Z",
                event: {
                  type: "current_state_created",
                  currentId: "vault-current-raced",
                  value: "A write happened during the backup window.",
                  validFrom: "2026-12-02T12:00:00.000Z",
                  validUntil: null,
                  source: {
                    kind: "manual_entry",
                    entryId: "vault-race-manual",
                  },
                },
              }]).status, "appended");
            } finally {
              current.close();
            }
          },
        },
      }),
      /mote_vault_changed_during_backup/u,
    );
    assert.equal(
      existsSync(backup),
      false,
      "an inconsistent snapshot must never publish a receipt directory",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("project registry writes also invalidate a whole-vault snapshot", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-vault-project-race-"));
  const vault = join(root, "vault");
  const backup = join(root, "backup");
  seedVault(vault);

  try {
    assert.throws(
      () => createMoteVaultBackup({
        vaultPath: vault,
        backupPath: backup,
        now: () => new Date("2026-12-02T12:34:56.000Z"),
        hooks: {
          afterInterestBackup() {
            const projects = new SqliteMoteProjectStore(
              join(vault, "projects.sqlite"),
            );
            try {
              assert.equal(projects.append([{
                schemaVersion: 1,
                eventId: "vault-project-raced",
                occurredAt: "2026-12-02T12:30:00.000Z",
                event: {
                  type: "project_renamed",
                  projectId: "finch",
                  name: "Finch Changed During Backup",
                },
              }]).status, "appended");
            } finally {
              projects.close();
            }
          },
        },
      }),
      /mote_vault_changed_during_backup/u,
    );
    assert.equal(existsSync(backup), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("backup upgrades an old core vault by initializing new empty authorities", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-vault-upgrade-"));
  const vault = join(root, "vault");
  const backup = join(root, "backup");
  mkdirSync(vault, { recursive: true });

  const memory = new SqliteMoteMemoryStore(join(vault, "memory.sqlite"));
  const current = new SqliteMoteCurrentStore(join(vault, "current.sqlite"));
  const interests = new SqliteMoteInterestStore(join(vault, "interests.sqlite"));
  memory.close();
  current.close();
  interests.close();

  try {
    const receipt = createMoteVaultBackup({
      vaultPath: vault,
      backupPath: backup,
      now: () => new Date("2026-12-02T12:34:56.000Z"),
    });
    assert.equal(receipt.schemaVersion, 6);
    assert.equal(existsSync(join(vault, "projects.sqlite")), true);
    assert.equal(existsSync(join(vault, "episodes.sqlite")), true);
    assert.equal(existsSync(join(vault, "continuity.sqlite")), true);
    assert.equal(existsSync(join(vault, "evidence.sqlite")), true);
    assert.equal(existsSync(join(vault, "learning.sqlite")), true);
    assert.deepEqual(verifyMoteVaultBackup(backup), receipt);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pre-learning v5 backups still verify and restore with an empty Learning authority", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-vault-v5-compat-"));
  const vault = join(root, "vault");
  const backup = join(root, "backup");
  const restored = join(root, "restored");
  seedVault(vault);

  try {
    createMoteVaultBackup({
      vaultPath: vault,
      backupPath: backup,
      now: () => new Date("2026-12-02T12:34:56.000Z"),
    });
    const receiptPath = join(backup, "receipt.json");
    const receipt = JSON.parse(readFileSync(receiptPath, "utf8")) as {
      schemaVersion: number;
      files: Record<string, unknown>;
    };
    receipt.schemaVersion = 5;
    delete receipt.files["learning"];
    rmSync(join(backup, "learning.sqlite"), { force: true });
    writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + "\n", "utf8");

    const verified = verifyMoteVaultBackup(backup);
    assert.equal(verified.schemaVersion, 5);
    restoreMoteVaultBackup({
      backupPath: backup,
      destinationPath: restored,
    });
    assert.equal(existsSync(join(restored, "learning.sqlite")), true);
    const learning = new SqliteMoteLearningAuthorityStore(
      join(restored, "learning.sqlite"),
      { readOnly: true },
    );
    try {
      assert.equal(learning.schemaVersion, 1);
    } finally {
      learning.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("tampering any backed-up SQLite byte makes verification and restore fail closed", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-vault-tamper-"));
  const vault = join(root, "vault");
  const backup = join(root, "backup");
  const restored = join(root, "restored");
  seedVault(vault);

  try {
    createMoteVaultBackup({
      vaultPath: vault,
      backupPath: backup,
      now: () => new Date("2026-12-02T12:34:56.000Z"),
    });
    appendFileSync(join(backup, "current.sqlite"), Buffer.from([0]));

    assert.throws(
      () => verifyMoteVaultBackup(backup),
      /mote_vault_backup_file_hash_mismatch/u,
    );
    assert.throws(
      () => restoreMoteVaultBackup({
        backupPath: backup,
        destinationPath: restored,
      }),
      /mote_vault_backup_file_hash_mismatch/u,
    );
    assert.equal(existsSync(restored), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
