import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  importDelosMemoryMigration,
  type DelosMemoryMigrationOptions,
} from "./delos-memory.js";
import { SqliteMoteMemoryStore } from "../memory/sqlite/mote-memory-store.js";

interface Args {
  readonly memoryPath: string;
  readonly governancePath: string;
  readonly vaultPath: string;
  readonly sourceRepository: string;
  readonly sourceVersion: string;
  readonly options: DelosMemoryMigrationOptions;
}

function usage(): string {
  return [
    "Usage:",
    "  mote:migrate-memory --memory FILE --governance FILE --vault DIR",
    "    --owner-actor NAME --agent-actor NAME --agent-id ID",
    "    --source-repository REPO --source-version VERSION",
    "    [--signal-actor NAME]",
    "    [--owner-proposal-origin NAME]",
    "    [--agent-proposal-origin NAME]",
    "    [--signal-proposal-origin NAME]",
    "",
    "The legacy actor/origin labels are supplied at runtime so the Mote",
    "candidate does not embed private product role names.",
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

  const required = (flag: string): string => {
    const value = values.get(flag)?.trim();
    if (!value) throw new Error("missing required argument: " + flag);
    return value;
  };

  const allowed = new Set([
    "--memory",
    "--governance",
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

  return {
    memoryPath: resolve(required("--memory")),
    governancePath: resolve(required("--governance")),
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

function parseArrayFile(path: string, label: string): readonly unknown[] {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (Array.isArray(value)) return value;
  if (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as Record<string, unknown>)["events"])
  ) {
    return (value as { events: readonly unknown[] }).events;
  }
  throw new Error(label + " export must be an event array or {events:[...]}");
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

  const memoryEvents = parseArrayFile(args.memoryPath, "memory");
  const governanceEvents = parseArrayFile(
    args.governancePath,
    "governance",
  );
  const store = new SqliteMoteMemoryStore(
    resolve(args.vaultPath, "memory.sqlite"),
  );
  try {
    const result = importDelosMemoryMigration({
      store,
      memoryEvents,
      governanceEvents,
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
