import { resolve } from "node:path";

import { foldMoteMemoryEvents } from "../../../core/domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../../../core/domain/memory-governance.js";
import { rebuildMoteMemoryVectorProjection } from "../../../core/services/memory-vector-rebuild.js";
import { buildMoteMemoryVectorSource } from "../../../core/services/memory-vector-source.js";
import { SqliteMoteMemoryStore } from "../../memory/sqlite/mote-memory-store.js";
import {
  createConfiguredMoteEmbeddingProvider,
} from "../../memory/semantic/runtime-semantic.js";
import { SqliteMoteMemoryVectorProjection } from "../../memory/semantic/sqlite-memory-vector-projection.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run semantic -- rebuild --config PATH [--vault DIR]",
    "  npm run semantic -- status --config PATH [--vault DIR]",
    "",
    "The semantic projection is disposable. Memory authority remains in memory.sqlite.",
  ].join("\n");
}

function args(argv: readonly string[]): {
  command: "rebuild" | "status";
  configPath: string;
  vaultPath: string;
} | null {
  if (argv.includes("--help") || argv.includes("-h")) return null;
  const command = argv[0];
  if (command !== "rebuild" && command !== "status") {
    throw new Error(usage());
  }
  let configPath: string | undefined;
  let vaultPath = resolve(process.cwd(), ".mote");
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(usage());
    }
    if (flag === "--config") configPath = resolve(value);
    else if (flag === "--vault") vaultPath = resolve(value);
    else throw new Error("unknown argument: " + String(flag));
    index += 1;
  }
  if (configPath === undefined) throw new Error("--config is required");
  return { command, configPath, vaultPath };
}

async function main(): Promise<void> {
  let options: ReturnType<typeof args>;
  try {
    options = args(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
    return;
  }
  if (options === null) {
    console.log(usage());
    return;
  }

  const memory = new SqliteMoteMemoryStore(
    resolve(options.vaultPath, "memory.sqlite"),
  );
  const projection = new SqliteMoteMemoryVectorProjection(
    resolve(options.vaultPath, "semantic.sqlite"),
  );
  try {
    const { config, provider } =
      createConfiguredMoteEmbeddingProvider(options.configPath);

    if (options.command === "rebuild") {
      const report = await rebuildMoteMemoryVectorProjection({
        state: memory,
        provider,
        projection,
      });
      console.log(JSON.stringify({
        command: "rebuild",
        calibrationId: config.admission.calibrationId,
        ...report,
      }, null, 2));
      return;
    }

    const snapshot = memory.read();
    const source = buildMoteMemoryVectorSource({
      memory: foldMoteMemoryEvents(snapshot.memoryEvents),
      governance: foldMoteMemoryGovernance(snapshot.governanceEvents),
    });
    console.log(JSON.stringify({
      command: "status",
      calibrationId: config.admission.calibrationId,
      sourceDigest: source.sourceDigest,
      projection: projection.status({
        expectedContract: config.contract,
        sourceDigest: source.sourceDigest,
      }),
    }, null, 2));
  } finally {
    projection.close();
    memory.close();
  }
}

await main();
