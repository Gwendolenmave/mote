import { resolve } from "node:path";

import { readDelosAgoraArchive } from "./delos-agora-archive.js";
import {
  importDelosAgoraMigration,
  type DelosAgoraMigrationOptions,
} from "./delos-agora.js";
import { SqliteMoteInterestStore } from "../interests/sqlite/mote-interest-store.js";

interface Args {
  readonly archivePath: string;
  readonly vaultPath: string;
  readonly sourceRepository: string;
  readonly sourceVersion: string;
  readonly options: DelosAgoraMigrationOptions;
}

function usage(): string {
  return [
    "Usage:",
    "  mote:migrate-agora --archive DIR --vault DIR --agent-id ID",
    "    --source-repository REPO --source-version VERSION",
    "    [--owner-label LABEL]",
    "    [--agent-label LABEL]",
    "    [--conversation-label LABEL]",
    "",
    "DIR must be a Delos Agora archive root containing commits/*.json.",
    "Legacy labels are supplied at runtime so the Mote candidate remains",
    "product-neutral.",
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
    "--archive",
    "--vault",
    "--agent-id",
    "--source-repository",
    "--source-version",
    "--owner-label",
    "--agent-label",
    "--conversation-label",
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
    archivePath: resolve(required("--archive")),
    vaultPath: resolve(required("--vault")),
    sourceRepository: required("--source-repository"),
    sourceVersion: required("--source-version"),
    options: {
      legacyAgentId: required("--agent-id"),
      ...(values.get("--owner-label") === undefined
        ? {}
        : { ownerDefinedLabel: values.get("--owner-label")!.trim() }),
      ...(values.get("--agent-label") === undefined
        ? {}
        : { agentChosenLabel: values.get("--agent-label")!.trim() }),
      ...(values.get("--conversation-label") === undefined
        ? {}
        : {
            conversationLinkLabel:
              values.get("--conversation-label")!.trim(),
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

  const archive = readDelosAgoraArchive(args.archivePath);
  const store = new SqliteMoteInterestStore(
    resolve(args.vaultPath, "interests.sqlite"),
  );
  try {
    const result = importDelosAgoraMigration({
      store,
      commits: archive.commits,
      options: args.options,
      audit: {
        sourceRepository: args.sourceRepository,
        sourceVersion: args.sourceVersion,
        importedAt: new Date().toISOString(),
      },
    });
    console.log(JSON.stringify({
      archiveRoot: archive.archiveRoot,
      commitFiles: archive.commitFiles,
      ...result,
    }, null, 2));
    if (result.outcome.status === "rejected") process.exitCode = 1;
  } finally {
    store.close();
  }
}

main();
