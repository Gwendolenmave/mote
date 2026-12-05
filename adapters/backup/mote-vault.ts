import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import { DatabaseSync } from "node:sqlite";

import { SqliteMoteCurrentStore } from "../current/sqlite/mote-current-store.js";
import { SqliteMoteInterestStore } from "../interests/sqlite/mote-interest-store.js";
import { SqliteMoteMemoryStore } from "../memory/sqlite/mote-memory-store.js";
import { SqliteMoteProjectStore } from "../projects/sqlite/mote-project-store.js";
import { SqliteMoteEpisodeStore } from "../episodes/sqlite/mote-episode-store.js";
import { SqliteMoteContinuityStore } from "../continuity/sqlite/mote-continuity-store.js";
import { SqliteMoteEvidenceStore } from "../evidence/sqlite/mote-evidence-store.js";
import { SqliteMoteLearningAuthorityStore } from "../learning/sqlite-learning-db.js";

export const MOTE_VAULT_BACKUP_SCHEMA_VERSION = 6 as const;

export interface MoteVaultBackupFileReceipt {
  readonly file:
    | "memory.sqlite"
    | "current.sqlite"
    | "interests.sqlite"
    | "projects.sqlite"
    | "episodes.sqlite"
    | "continuity.sqlite"
    | "evidence.sqlite"
    | "learning.sqlite";
  readonly schemaVersion: number;
  readonly authoritySha256: string;
  readonly fileSha256: string;
}

interface MoteVaultBackupReceiptV5 {
  readonly schemaVersion: 5;
  readonly createdAt: string;
  readonly files: {
    readonly memory: MoteVaultBackupFileReceipt;
    readonly current: MoteVaultBackupFileReceipt;
    readonly interests: MoteVaultBackupFileReceipt;
    readonly projects: MoteVaultBackupFileReceipt;
    readonly episodes: MoteVaultBackupFileReceipt;
    readonly continuity: MoteVaultBackupFileReceipt;
    readonly evidence: MoteVaultBackupFileReceipt;
  };
}

export interface MoteVaultBackupReceiptV6 {
  readonly schemaVersion: typeof MOTE_VAULT_BACKUP_SCHEMA_VERSION;
  readonly createdAt: string;
  readonly files: {
    readonly memory: MoteVaultBackupFileReceipt;
    readonly current: MoteVaultBackupFileReceipt;
    readonly interests: MoteVaultBackupFileReceipt;
    readonly projects: MoteVaultBackupFileReceipt;
    readonly episodes: MoteVaultBackupFileReceipt;
    readonly continuity: MoteVaultBackupFileReceipt;
    readonly evidence: MoteVaultBackupFileReceipt;
    readonly learning: MoteVaultBackupFileReceipt;
  };
}

export type MoteVaultBackupReceipt =
  | MoteVaultBackupReceiptV5
  | MoteVaultBackupReceiptV6;

export interface MoteVaultBackupHooks {
  /** Test/fault seam: any durable write here must invalidate the snapshot. */
  readonly afterMemoryBackup?: () => void;
  /** Test/fault seam: any durable write here must invalidate the snapshot. */
  readonly afterCurrentBackup?: () => void;
  /** Test/fault seam for project-registry consistency. */
  readonly afterInterestBackup?: () => void;
  /** Test/fault seam for Work Learning consistency. */
  readonly afterLearningBackup?: () => void;
}

const FILES = {
  memory: "memory.sqlite",
  current: "current.sqlite",
  interests: "interests.sqlite",
  projects: "projects.sqlite",
  episodes: "episodes.sqlite",
  continuity: "continuity.sqlite",
  evidence: "evidence.sqlite",
  learning: "learning.sqlite",
} as const;

function canonicalInstant(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error("mote_vault_backup_clock_invalid");
  }
  return value.toISOString();
}

function assertOutsideVault(vaultPath: string, targetPath: string): void {
  const rel = relative(vaultPath, targetPath);
  if (
    rel === "" ||
    (!rel.startsWith("..") && !isAbsolute(rel))
  ) {
    throw new Error("mote_vault_backup_target_inside_source");
  }
}

function hashFile(path: string): string {
  const hash = createHash("sha256");
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const count = readSync(fd, buffer, 0, buffer.length, null);
      if (count === 0) break;
      hash.update(buffer.subarray(0, count));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

function syncFile(path: string): void {
  // Windows rejects fsync on a read-only handle. Opening the already-created
  // staging file read/write lets FlushFileBuffers provide the same file-level
  // durability barrier without changing its contents.
  const fd = openSync(path, process.platform === "win32" ? "r+" : "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function syncDirectory(path: string): void {
  // Windows does not expose a fsync-able directory handle through Node. Every
  // staged file is still flushed before the atomic rename; directory fsync is
  // retained on POSIX where the platform supports it.
  if (process.platform === "win32") return;
  const fd = openSync(path, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function validateSqliteIntegrity(path: string): void {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db
      .prepare("PRAGMA integrity_check")
      .get() as { integrity_check: string };
    if (row.integrity_check !== "ok") {
      throw new Error(
        "mote_vault_backup_integrity_failed:" +
          row.integrity_check,
      );
    }
  } finally {
    db.close();
  }
}

function exactFileReceipt(
  file: string,
  raw: unknown,
): MoteVaultBackupFileReceipt {
  if (
    typeof raw !== "object" ||
    raw === null ||
    Array.isArray(raw)
  ) {
    throw new Error("mote_vault_receipt_file_invalid");
  }
  const item = raw as Record<string, unknown>;
  if (
    item["file"] !== file ||
    typeof item["schemaVersion"] !== "number" ||
    !Number.isSafeInteger(item["schemaVersion"]) ||
    typeof item["authoritySha256"] !== "string" ||
    !/^[a-f0-9]{64}$/u.test(item["authoritySha256"]) ||
    typeof item["fileSha256"] !== "string" ||
    !/^[a-f0-9]{64}$/u.test(item["fileSha256"])
  ) {
    throw new Error("mote_vault_receipt_file_invalid");
  }
  return {
    file: file as MoteVaultBackupFileReceipt["file"],
    schemaVersion: item["schemaVersion"],
    authoritySha256: item["authoritySha256"],
    fileSha256: item["fileSha256"],
  };
}

export function readMoteVaultBackupReceipt(
  backupPath: string,
): MoteVaultBackupReceipt {
  let raw: unknown;
  try {
    raw = JSON.parse(
      readFileSync(join(resolve(backupPath), "receipt.json"), "utf8"),
    ) as unknown;
  } catch {
    throw new Error("mote_vault_receipt_invalid_json");
  }
  if (
    typeof raw !== "object" ||
    raw === null ||
    Array.isArray(raw)
  ) {
    throw new Error("mote_vault_receipt_invalid");
  }
  const receipt = raw as Record<string, unknown>;
  const schemaVersion = receipt["schemaVersion"];
  if (
    (schemaVersion !== 5 && schemaVersion !== MOTE_VAULT_BACKUP_SCHEMA_VERSION) ||
    typeof receipt["createdAt"] !== "string" ||
    !Number.isFinite(Date.parse(receipt["createdAt"])) ||
    typeof receipt["files"] !== "object" ||
    receipt["files"] === null ||
    Array.isArray(receipt["files"])
  ) {
    throw new Error("mote_vault_receipt_invalid");
  }
  const files = receipt["files"] as Record<string, unknown>;
  const common = {
    createdAt: new Date(Date.parse(receipt["createdAt"])).toISOString(),
    files: {
      memory: exactFileReceipt(FILES.memory, files["memory"]),
      current: exactFileReceipt(FILES.current, files["current"]),
      interests: exactFileReceipt(FILES.interests, files["interests"]),
      projects: exactFileReceipt(FILES.projects, files["projects"]),
      episodes: exactFileReceipt(FILES.episodes, files["episodes"]),
      continuity: exactFileReceipt(FILES.continuity, files["continuity"]),
      evidence: exactFileReceipt(FILES.evidence, files["evidence"]),
    },
  };
  if (schemaVersion === 5) {
    return {
      schemaVersion: 5,
      ...common,
    };
  }
  return {
    schemaVersion: MOTE_VAULT_BACKUP_SCHEMA_VERSION,
    createdAt: common.createdAt,
    files: {
      ...common.files,
      learning: exactFileReceipt(FILES.learning, files["learning"]),
    },
  };
}

function verifyBackupFile(
  path: string,
  expected: MoteVaultBackupFileReceipt,
  openStore:
    | ((path: string) => SqliteMoteMemoryStore)
    | ((path: string) => SqliteMoteCurrentStore)
    | ((path: string) => SqliteMoteInterestStore)
    | ((path: string) => SqliteMoteProjectStore)
    | ((path: string) => SqliteMoteEpisodeStore)
    | ((path: string) => SqliteMoteContinuityStore)
    | ((path: string) => SqliteMoteEvidenceStore)
    | ((path: string) => SqliteMoteLearningAuthorityStore),
): void {
  if (!existsSync(path)) {
    throw new Error("mote_vault_backup_file_missing:" + expected.file);
  }
  if (hashFile(path) !== expected.fileSha256) {
    throw new Error("mote_vault_backup_file_hash_mismatch:" + expected.file);
  }
  validateSqliteIntegrity(path);

  const store = openStore(path) as
    | SqliteMoteMemoryStore
    | SqliteMoteCurrentStore
    | SqliteMoteInterestStore
    | SqliteMoteProjectStore
    | SqliteMoteEpisodeStore
    | SqliteMoteContinuityStore
    | SqliteMoteEvidenceStore
    | SqliteMoteLearningAuthorityStore;
  try {
    if (store.schemaVersion !== expected.schemaVersion) {
      throw new Error(
        "mote_vault_backup_schema_mismatch:" + expected.file,
      );
    }
    if (store.authorityDigest() !== expected.authoritySha256) {
      throw new Error(
        "mote_vault_backup_authority_mismatch:" + expected.file,
      );
    }
  } finally {
    store.close();
  }
}

export function verifyMoteVaultBackup(
  backupPath: string,
): MoteVaultBackupReceipt {
  const root = resolve(backupPath);
  const receipt = readMoteVaultBackupReceipt(root);

  verifyBackupFile(
    join(root, FILES.memory),
    receipt.files.memory,
    (path) => new SqliteMoteMemoryStore(path, { readOnly: true }),
  );
  verifyBackupFile(
    join(root, FILES.current),
    receipt.files.current,
    (path) => new SqliteMoteCurrentStore(path, { readOnly: true }),
  );
  verifyBackupFile(
    join(root, FILES.interests),
    receipt.files.interests,
    (path) => new SqliteMoteInterestStore(path, { readOnly: true }),
  );
  verifyBackupFile(
    join(root, FILES.projects),
    receipt.files.projects,
    (path) => new SqliteMoteProjectStore(path, { readOnly: true }),
  );
  verifyBackupFile(
    join(root, FILES.episodes),
    receipt.files.episodes,
    (path) => new SqliteMoteEpisodeStore(path, { readOnly: true }),
  );
  verifyBackupFile(
    join(root, FILES.continuity),
    receipt.files.continuity,
    (path) => new SqliteMoteContinuityStore(path, { readOnly: true }),
  );
  verifyBackupFile(
    join(root, FILES.evidence),
    receipt.files.evidence,
    (path) => new SqliteMoteEvidenceStore(path, { readOnly: true }),
  );
  if (receipt.schemaVersion === MOTE_VAULT_BACKUP_SCHEMA_VERSION) {
    verifyBackupFile(
      join(root, FILES.learning),
      receipt.files.learning,
      (path) => new SqliteMoteLearningAuthorityStore(path, { readOnly: true }),
    );
  }

  return receipt;
}

export function createMoteVaultBackup(input: {
  readonly vaultPath: string;
  readonly backupPath: string;
  readonly now?: () => Date;
  readonly hooks?: MoteVaultBackupHooks;
}): MoteVaultBackupReceiptV6 {
  const vaultPath = resolve(input.vaultPath);
  const backupPath = resolve(input.backupPath);
  assertOutsideVault(vaultPath, backupPath);

  if (existsSync(backupPath)) {
    throw new Error("mote_vault_backup_target_exists");
  }

  const sourcePaths = {
    memory: join(vaultPath, FILES.memory),
    current: join(vaultPath, FILES.current),
    interests: join(vaultPath, FILES.interests),
    projects: join(vaultPath, FILES.projects),
    episodes: join(vaultPath, FILES.episodes),
    continuity: join(vaultPath, FILES.continuity),
    evidence: join(vaultPath, FILES.evidence),
    learning: join(vaultPath, FILES.learning),
  };
  // Memory, Current and Interests were part of every pre-registry Mote
  // vault and remain required. Projects and Episodes were added later; the
  // first backup after an upgrade initializes their canonical empty schemas
  // instead of forcing the owner to run unrelated product commands first.
  for (const path of [
    sourcePaths.memory,
    sourcePaths.current,
    sourcePaths.interests,
  ]) {
    if (!existsSync(path)) {
      throw new Error("mote_vault_source_file_missing:" + path);
    }
  }
  if (!existsSync(sourcePaths.projects)) {
    const store = new SqliteMoteProjectStore(sourcePaths.projects);
    store.close();
  }
  if (!existsSync(sourcePaths.episodes)) {
    const store = new SqliteMoteEpisodeStore(sourcePaths.episodes);
    store.close();
  }
  if (!existsSync(sourcePaths.continuity)) {
    const store = new SqliteMoteContinuityStore(sourcePaths.continuity);
    store.close();
  }
  if (!existsSync(sourcePaths.evidence)) {
    const store = new SqliteMoteEvidenceStore(sourcePaths.evidence);
    store.close();
  }
  if (!existsSync(sourcePaths.learning)) {
    const store = new SqliteMoteLearningAuthorityStore(sourcePaths.learning);
    store.close();
  }

  mkdirSync(dirname(backupPath), { recursive: true });
  const staging = backupPath +
    ".staging-" +
    process.pid +
    "-" +
    randomUUID();
  mkdirSync(staging, { recursive: false });

  const memory = new SqliteMoteMemoryStore(sourcePaths.memory);
  const current = new SqliteMoteCurrentStore(sourcePaths.current);
  const interests = new SqliteMoteInterestStore(sourcePaths.interests);
  const projects = new SqliteMoteProjectStore(sourcePaths.projects);
  const episodes = new SqliteMoteEpisodeStore(sourcePaths.episodes);
  const continuity = new SqliteMoteContinuityStore(sourcePaths.continuity);
  const evidence = new SqliteMoteEvidenceStore(sourcePaths.evidence);
  const learning = new SqliteMoteLearningAuthorityStore(sourcePaths.learning);

  let completed = false;
  try {
    const before = {
      memory: memory.authorityDigest(),
      current: current.authorityDigest(),
      interests: interests.authorityDigest(),
      projects: projects.authorityDigest(),
      episodes: episodes.authorityDigest(),
      continuity: continuity.authorityDigest(),
      evidence: evidence.authorityDigest(),
      learning: learning.authorityDigest(),
    };

    const memoryBackup = join(staging, FILES.memory);
    const currentBackup = join(staging, FILES.current);
    const interestBackup = join(staging, FILES.interests);
    const projectBackup = join(staging, FILES.projects);
    const episodeBackup = join(staging, FILES.episodes);
    const continuityBackup = join(staging, FILES.continuity);
    const evidenceBackup = join(staging, FILES.evidence);
    const learningBackup = join(staging, FILES.learning);

    const memoryReport = memory.backupTo(memoryBackup);
    input.hooks?.afterMemoryBackup?.();
    const currentReport = current.backupTo(currentBackup);
    input.hooks?.afterCurrentBackup?.();
    const interestReport = interests.backupTo(interestBackup);
    input.hooks?.afterInterestBackup?.();
    const projectReport = projects.backupTo(projectBackup);
    const episodeReport = episodes.backupTo(episodeBackup);
    const continuityReport = continuity.backupTo(continuityBackup);
    const evidenceReport = evidence.backupTo(evidenceBackup);
    const learningReport = learning.backupTo(learningBackup);
    input.hooks?.afterLearningBackup?.();

    const after = {
      memory: memory.authorityDigest(),
      current: current.authorityDigest(),
      interests: interests.authorityDigest(),
      projects: projects.authorityDigest(),
      episodes: episodes.authorityDigest(),
      continuity: continuity.authorityDigest(),
      evidence: evidence.authorityDigest(),
      learning: learning.authorityDigest(),
    };

    if (
      before.memory !== after.memory ||
      before.current !== after.current ||
      before.interests !== after.interests ||
      before.projects !== after.projects ||
      before.episodes !== after.episodes ||
      before.continuity !== after.continuity ||
      before.evidence !== after.evidence ||
      before.learning !== after.learning
    ) {
      throw new Error("mote_vault_changed_during_backup");
    }

    const receipt: MoteVaultBackupReceiptV6 = {
      schemaVersion: MOTE_VAULT_BACKUP_SCHEMA_VERSION,
      createdAt: canonicalInstant((input.now ?? (() => new Date()))()),
      files: {
        memory: {
          file: FILES.memory,
          schemaVersion: memoryReport.schemaVersion,
          authoritySha256: before.memory,
          fileSha256: hashFile(memoryBackup),
        },
        current: {
          file: FILES.current,
          schemaVersion: currentReport.schemaVersion,
          authoritySha256: before.current,
          fileSha256: hashFile(currentBackup),
        },
        interests: {
          file: FILES.interests,
          schemaVersion: interestReport.schemaVersion,
          authoritySha256: before.interests,
          fileSha256: hashFile(interestBackup),
        },
        projects: {
          file: FILES.projects,
          schemaVersion: projectReport.schemaVersion,
          authoritySha256: before.projects,
          fileSha256: hashFile(projectBackup),
        },
        episodes: {
          file: FILES.episodes,
          schemaVersion: episodeReport.schemaVersion,
          authoritySha256: before.episodes,
          fileSha256: hashFile(episodeBackup),
        },
        continuity: {
          file: FILES.continuity,
          schemaVersion: continuityReport.schemaVersion,
          authoritySha256: before.continuity,
          fileSha256: hashFile(continuityBackup),
        },
        evidence: {
          file: FILES.evidence,
          schemaVersion: evidenceReport.schemaVersion,
          authoritySha256: before.evidence,
          fileSha256: hashFile(evidenceBackup),
        },
        learning: {
          file: FILES.learning,
          schemaVersion: learningReport.schemaVersion,
          authoritySha256: before.learning,
          fileSha256: hashFile(learningBackup),
        },
      },
    };

    writeFileSync(
      join(staging, "receipt.json"),
      JSON.stringify(receipt, null, 2) + "\n",
      "utf8",
    );

    for (const name of [
      FILES.memory,
      FILES.current,
      FILES.interests,
      FILES.projects,
      FILES.episodes,
      FILES.continuity,
      FILES.evidence,
      FILES.learning,
      "receipt.json",
    ]) {
      syncFile(join(staging, name));
    }
    syncDirectory(staging);

    // Verify the exact staged bytes before publishing the directory receipt.
    verifyMoteVaultBackup(staging);

    memory.close();
    current.close();
    interests.close();
    projects.close();
    episodes.close();
    continuity.close();
    evidence.close();
    learning.close();

    renameSync(staging, backupPath);
    syncDirectory(dirname(backupPath));
    completed = true;
    return receipt;
  } finally {
    if (!completed) {
      try {
        memory.close();
      } catch {}
      try {
        current.close();
      } catch {}
      try {
        interests.close();
      } catch {}
      try {
        projects.close();
      } catch {}
      try {
        episodes.close();
      } catch {}
      try {
        continuity.close();
      } catch {}
      try {
        evidence.close();
      } catch {}
      try {
        learning.close();
      } catch {}
      rmSync(staging, { recursive: true, force: true });
    }
  }
}

export function restoreMoteVaultBackup(input: {
  readonly backupPath: string;
  readonly destinationPath: string;
}): MoteVaultBackupReceipt {
  const backupPath = resolve(input.backupPath);
  const destinationPath = resolve(input.destinationPath);
  const receipt = verifyMoteVaultBackup(backupPath);

  if (existsSync(destinationPath)) {
    throw new Error("mote_vault_restore_destination_exists");
  }
  mkdirSync(dirname(destinationPath), { recursive: true });

  const staging = destinationPath +
    ".staging-" +
    process.pid +
    "-" +
    randomUUID();
  mkdirSync(staging, { recursive: false });

  let completed = false;
  try {
    const restoreFiles = [
      FILES.memory,
      FILES.current,
      FILES.interests,
      FILES.projects,
      FILES.episodes,
      FILES.continuity,
      FILES.evidence,
      ...(receipt.schemaVersion === MOTE_VAULT_BACKUP_SCHEMA_VERSION
        ? [FILES.learning]
        : []),
    ];
    for (const file of restoreFiles) {
      const destination = join(staging, file);
      copyFileSync(join(backupPath, file), destination);
      syncFile(destination);
    }
    if (receipt.schemaVersion === 5) {
      const learning = new SqliteMoteLearningAuthorityStore(
        join(staging, FILES.learning),
      );
      learning.close();
      syncFile(join(staging, FILES.learning));
    }
    writeFileSync(
      join(staging, "receipt.json"),
      JSON.stringify(receipt, null, 2) + "\n",
      "utf8",
    );
    syncFile(join(staging, "receipt.json"));
    syncDirectory(staging);

    // Restore is accepted only if the staged copy independently verifies.
    verifyMoteVaultBackup(staging);

    renameSync(staging, destinationPath);
    syncDirectory(dirname(destinationPath));
    completed = true;
    return receipt;
  } finally {
    if (!completed) {
      rmSync(staging, { recursive: true, force: true });
    }
  }
}
