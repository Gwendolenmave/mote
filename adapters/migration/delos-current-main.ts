import { resolve } from "node:path";

import {
  importDelosCurrentMigration,
  readDelosCurrentDatabase,
} from "./delos-current-db.js";
import { SqliteMoteCurrentStore } from "../current/sqlite/mote-current-store.js";

function usage(): string {
  return [
    "Usage:",
    "  mote:migrate-current --source DB --vault DIR",
    "    --source-repository REPO --source-version VERSION",
    "",
    "Reads the frozen Delos Current Situation SQLite database read-only and",
    "imports its lifecycle into the Mote current-state authority.",
  ].join("\n");
}

function parse(argv: readonly string[]): {
  readonly source: string;
  readonly vault: string;
  readonly sourceRepository: string;
  readonly sourceVersion: string;
} | null {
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
    values.set(flag, value);
  }

  const source = values.get("--source")?.trim();
  const vault = values.get("--vault")?.trim();
  const sourceRepository = values.get("--source-repository")?.trim();
  const sourceVersion = values.get("--source-version")?.trim();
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
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
    return;
  }

  if (args === null) {
    console.log(usage());
    return;
  }

  const snapshot = readDelosCurrentDatabase(args.source);
  const store = new SqliteMoteCurrentStore(
    resolve(args.vault, "current.sqlite"),
  );
  try {
    const result = importDelosCurrentMigration({
      store,
      snapshot,
      audit: {
        sourceRepository: args.sourceRepository,
        sourceVersion: args.sourceVersion,
        importedAt: new Date().toISOString(),
      },
    });
    console.log(JSON.stringify(result, null, 2));
    if (result.outcome.status === "rejected") process.exitCode = 1;
  } finally {
    store.close();
  }
}

main();
