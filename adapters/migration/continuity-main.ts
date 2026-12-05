import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { foldMoteMemoryEvents } from "../../core/domain/memory-ledger.js";
import { SqliteMoteContinuityStore } from "../continuity/sqlite/mote-continuity-store.js";
import { SqliteMoteEpisodeStore } from "../episodes/sqlite/mote-episode-store.js";
import { SqliteMoteInterestStore } from "../interests/sqlite/mote-interest-store.js";
import { SqliteMoteMemoryStore } from "../memory/sqlite/mote-memory-store.js";
import {
  importMoteContinuityBundle,
  parseMoteContinuityImportBundle,
} from "./continuity-bundle.js";

function usage(): string {
  return [
    "Usage:",
    "  mote:migrate-continuity --source BUNDLE.json --vault DIR",
    "    --source-repository REPO --source-version VERSION",
    "",
    "The bundle is source-neutral. Source-specific exporters must validate",
    "their own legacy event/hash semantics before emitting this envelope.",
    "Mote then verifies cross-layer references against the target vault.",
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

  let raw: unknown;
  try {
    raw = JSON.parse(
      readFileSync(args.source, "utf8"),
    ) as unknown;
  } catch {
    throw new Error(
      "mote_continuity_import_source_invalid_json",
    );
  }
  const bundle = parseMoteContinuityImportBundle(raw);

  const memory = new SqliteMoteMemoryStore(
    resolve(args.vault, "memory.sqlite"),
  );
  const episodes = new SqliteMoteEpisodeStore(
    resolve(args.vault, "episodes.sqlite"),
  );
  const interests = new SqliteMoteInterestStore(
    resolve(args.vault, "interests.sqlite"),
  );
  const continuity = new SqliteMoteContinuityStore(
    resolve(args.vault, "continuity.sqlite"),
  );

  try {
    const memoryIds = new Set(
      foldMoteMemoryEvents(
        memory.read().memoryEvents,
      ).records.map((record) => record.memoryId),
    );
    const episodeIds = new Set(
      episodes.readAll().map((record) => record.episodeId),
    );
    const interestIds = new Set(
      interests.readInterests().map((record) => record.id),
    );
    const noteIds = new Set(
      interests.readNotes().map((record) => record.id),
    );

    const result = importMoteContinuityBundle({
      store: continuity,
      bundle,
      audit: {
        sourceRepository: args.sourceRepository,
        sourceVersion: args.sourceVersion,
        importedAt: new Date().toISOString(),
      },
      knownReferences: {
        memoryIds,
        episodeIds,
        interestIds,
        noteIds,
      },
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    continuity.close();
    interests.close();
    episodes.close();
    memory.close();
  }
}

try {
  main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
}
