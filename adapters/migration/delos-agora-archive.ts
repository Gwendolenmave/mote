import {
  lstatSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { join, resolve } from "node:path";

export interface DelosAgoraArchiveRead {
  readonly archiveRoot: string;
  readonly commitFiles: readonly string[];
  readonly commits: readonly unknown[];
}

/**
 * Read Delos Agora's authoritative commit files using the same replay order
 * as FileArchive: lexicographically sorted *.json filenames.
 *
 * The source tree is never created, repaired or written. Derived index files
 * are intentionally ignored because commit files are the authority.
 */
export function readDelosAgoraArchive(
  archiveRoot: string,
): DelosAgoraArchiveRead {
  const root = resolve(archiveRoot);
  const commitsDir = join(root, "commits");

  const rootStat = statSync(root);
  if (!rootStat.isDirectory()) {
    throw new Error("delos_agora_archive_root_not_directory");
  }
  const commitsStat = statSync(commitsDir);
  if (!commitsStat.isDirectory()) {
    throw new Error("delos_agora_commits_not_directory");
  }

  const names = readdirSync(commitsDir)
    .filter((name) => name.endsWith(".json"))
    .sort();

  const commits: unknown[] = [];
  for (const name of names) {
    const path = join(commitsDir, name);
    const entry = lstatSync(path);
    if (!entry.isFile() || entry.isSymbolicLink()) {
      throw new Error("delos_agora_commit_not_regular_file:" + name);
    }

    const text = readFileSync(path, "utf8");
    try {
      commits.push(JSON.parse(text) as unknown);
    } catch {
      throw new Error("delos_agora_commit_json_invalid:" + name);
    }
  }

  return {
    archiveRoot: root,
    commitFiles: names,
    commits,
  };
}
