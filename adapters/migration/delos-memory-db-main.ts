import { resolve } from "node:path";

import { SqliteMoteMemoryStore } from "../memory/sqlite/mote-memory-store.js";
import { readDelosMemoryLogRows } from "./delos-memory-db.js";
import {
  importDelosMemoryLogMigration,
  type DelosMemoryMigrationOptions,
} from "./delos-memory.js";

interface Args {
  readonly databasePath: string;
  readonly vaultPath: string;
  readonly sourceRepository: string;
  readonly sourceVersion: string;
  readonly options: DelosMemoryMigrationOptions;
}

function usage(): string {
  return [
    "Usage:",
    "  delos-memory-db --database LEGACY.sqlite --vault DIR",
    "    --owner-actor VALUE --agent-actor VALUE --agent-id ID",
    "    --source-repository REPO --source-version VERSION",
    "    [--signal-actor VALUE]",
    "    [--owner-proposal-origin VALUE]",
    "    [--agent-proposal-origin VALUE]",
    "    [--signal-proposal-origin VALUE]",
    "",
    "The legacy database is opened read-only. Global memory_events.seq order",
    "is preserved in the Mote append-only ledger.",
  ].join("\n");
}

function parse(argv: readonly string[]): Args | null {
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
    if (values.has(flag)) throw new Error("duplicate argument: " + flag);
    values.set(flag, value);
  }

  const allowed = new Set([
    "--database",
    "--vault",
    "--owner-actor",
    "--agent-actor",
    "--agent-id",
    "--source-repository",
    "--source-version",
    "--signal-actor",
    "--owner-proposal-origin",
    "--agent-proposal-origin",
    "--signal-proposal-origin",
  ]);
  for (const flag of values.keys()) {
    if (!allowed.has(flag)) throw new Error("unknown argument: " + flag);
  }

  const required = (flag: string): string => {
    const value = values.get(flag)?.trim();
    if (!value) throw new Error("missing required argument: " + flag);
    return value;
  };

  return {
    databasePath: resolve(required("--database")),
    vaultPath: resolve(required("--vault")),
    sourceRepository: required("--source-repository"),
    sourceVersion: required("--source-version"),
    options: {
      legacyOwnerActor: required("--owner-actor"),
      legacyAgentActor: required("--agent-actor"),
      legacyAgentId: required("--agent-id"),
      ...(values.get("--signal-actor") === undefined
        ? {}
        : { legacySignalActor: values.get("--signal-actor")!.trim() }),
      ...(values.get("--owner-proposal-origin") === undefined
        ? {}
        : {
            legacyOwnerProposalOrigin:
              values.get("--owner-proposal-origin")!.trim(),
          }),
      ...(values.get("--agent-proposal-origin") === undefined
        ? {}
        : {
            legacyAgentProposalOrigin:
              values.get("--agent-proposal-origin")!.trim(),
          }),
      ...(values.get("--signal-proposal-origin") === undefined
        ? {}
        : {
            legacySignalProposalOrigin:
              values.get("--signal-proposal-origin")!.trim(),
          }),
    },
  };
}

function main(): void {
  let args: Args | null;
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

  const rows = readDelosMemoryLogRows(args.databasePath);
  const store = new SqliteMoteMemoryStore(
    resolve(args.vaultPath, "memory.sqlite"),
  );
  try {
    const result = importDelosMemoryLogMigration({
      store,
      rows,
      options: args.options,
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
