import { resolve } from "node:path";

import { SqliteMoteEpisodeStore } from "../episodes/sqlite/mote-episode-store.js";
import {
  importDelosEpisodeMigration,
  readDelosEpisodeProjectionDatabase,
} from "./delos-episode-db.js";

function usage(): string {
  return [
    "Usage:",
    "  mote:migrate-episodes --source DB --vault DIR",
    "    --source-repository REPO --source-version VERSION",
    "",
    "Reads the frozen Delos episodes.db projection read-only. Only validated",
    "published Episode state is imported. Pending/corrupt rows are quarantined",
    "in the machine receipt; worker/frontier state is never treated as history.",
  ].join("\n");
}

function parse(argv: readonly string[]) {
  if (argv.includes("--help") || argv.includes("-h")) return null;
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (
      flag === undefined ||
      value === undefined ||
      !flag.startsWith("--") ||
      value.startsWith("--")
    ) {
      throw new Error(usage());
    }
    if (
      flag !== "--source" &&
      flag !== "--vault" &&
      flag !== "--source-repository" &&
      flag !== "--source-version"
    ) {
      throw new Error("unknown argument: " + flag);
    }
    if (values.has(flag)) {
      throw new Error("duplicate argument: " + flag);
    }
    values.set(flag, value);
  }

  const source = values.get("--source")?.trim();
  const vault = values.get("--vault")?.trim();
  const sourceRepository =
    values.get("--source-repository")?.trim();
  const sourceVersion =
    values.get("--source-version")?.trim();
  if (!source || !vault || !sourceRepository || !sourceVersion) {
    throw new Error(usage());
  }

  return {
    source: resolve(source),
    vault: resolve(vault),
    sourceRepository,
    sourceVersion,
  };
}

function main(): void {
  let args: ReturnType<typeof parse>;
  try {
    args = parse(process.argv.slice(2));
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : String(error),
    );
    process.exitCode = 2;
    return;
  }

  if (args === null) {
    console.log(usage());
    return;
  }

  const snapshot =
    readDelosEpisodeProjectionDatabase(args.source);
  const store = new SqliteMoteEpisodeStore(
    resolve(args.vault, "episodes.sqlite"),
  );
  try {
    const result = importDelosEpisodeMigration({
      store,
      snapshot,
      audit: {
        sourceRepository: args.sourceRepository,
        sourceVersion: args.sourceVersion,
        importedAt: new Date().toISOString(),
      },
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.outcome.status === "rejected") {
      process.exitCode = 1;
    }
  } finally {
    store.close();
  }
}

main();
