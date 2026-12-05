import { dirname, resolve } from "node:path";

import type { MoteMemoryActiveScope } from "../../../core/domain/memory-ledger.js";
import { openMoteSemanticSelector } from "../../memory/semantic/runtime-semantic.js";
import { MoteLocalRuntime } from "./local-runtime.js";

interface CliOptions {
  query: string;
  nowIso: string;
  memoryDbPath: string;
  currentDbPath: string;
  interestDbPath: string;
  episodeDbPath: string;
  episodeProductionDbPath: string;
  continuityDbPath: string;
  evidenceDbPath: string;
  memoryMaintenanceDbPath: string;
  personaRoot: string;
  agentId: string;
  activeModes: string[];
  activeScopes: MoteMemoryActiveScope[];
  semanticConfigPath?: string;
}

function usage(): string {
  return [
    "Usage:",
    "  npm run mote:context -- --query <text> [options]",
    "",
    "Options:",
    "  --memory-db <path>   Mote memory SQLite file (default: .mote/memory.sqlite)",
    "  --current-db <path>  Current Situation SQLite file (default: .mote/current.sqlite)",
    "  --interest-db <path> Mote interest SQLite file (default: .mote/interests.sqlite)",
    "  --episode-db <path>  Mote timeline SQLite file (default: .mote/episodes.sqlite)",
    "  --episode-production-db <path>  Episode frontier/jobs SQLite file (default: .mote/episode-production.sqlite)",
    "  --continuity-db <path> Activity/Journal SQLite file (default: .mote/continuity.sqlite)",
    "  --evidence-db <path>   Trusted Interaction evidence SQLite file (default: .mote/evidence.sqlite)",
    "  --memory-maintenance-db <path>   D0 Memory control-plane SQLite file (default: .mote/memory-maintenance.sqlite)",
    "  --persona <path>     Persona pack root (default: personas/arti)",
    "  --agent <id>         Agent visibility id (default: arti)",
    "  --mode <id>          Temporary mode; repeatable (for example study-mode)",
    "  --project <id>       Activate one project-scoped Memory namespace; repeatable",
    "  --domain <id>        Activate one domain-scoped Memory namespace; repeatable",
    "  --semantic-config <path> Enable calibrated hybrid Memory recall",
    "  --now <iso>          Authoritative instant (default: current UTC time)",
    "  --help               Show this help",
  ].join("\n");
}

function readValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`missing value for ${flag}`);
  }
  return value;
}

function parseArgs(argv: readonly string[]): CliOptions | null {
  let query: string | undefined;
  let nowIso = new Date().toISOString();
  let memoryDbPath = resolve(process.cwd(), ".mote", "memory.sqlite");
  let currentDbPath = resolve(process.cwd(), ".mote", "current.sqlite");
  let interestDbPath = resolve(process.cwd(), ".mote", "interests.sqlite");
  let episodeDbPath = resolve(process.cwd(), ".mote", "episodes.sqlite");
  let episodeProductionDbPath = resolve(process.cwd(), ".mote", "episode-production.sqlite");
  let continuityDbPath = resolve(process.cwd(), ".mote", "continuity.sqlite");
  let evidenceDbPath = resolve(process.cwd(), ".mote", "evidence.sqlite");
  let memoryMaintenanceDbPath = resolve(process.cwd(), ".mote", "memory-maintenance.sqlite");
  let personaRoot = resolve(process.cwd(), "personas", "arti");
  let agentId = "arti";
  const activeModes: string[] = [];
  const activeScopes: MoteMemoryActiveScope[] = [];
  let semanticConfigPath: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    switch (flag) {
      case "--help":
      case "-h":
        return null;
      case "--query":
        query = readValue(argv, index, flag);
        index += 1;
        break;
      case "--now":
        nowIso = readValue(argv, index, flag);
        index += 1;
        break;
      case "--memory-db":
        memoryDbPath = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      case "--current-db":
        currentDbPath = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      case "--interest-db":
        interestDbPath = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      case "--episode-db":
        episodeDbPath = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      case "--episode-production-db":
        episodeProductionDbPath = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      case "--continuity-db":
        continuityDbPath = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      case "--evidence-db":
        evidenceDbPath = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      case "--memory-maintenance-db":
        memoryMaintenanceDbPath = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      case "--persona":
        personaRoot = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      case "--agent":
        agentId = readValue(argv, index, flag).trim();
        index += 1;
        break;
      case "--mode":
        activeModes.push(readValue(argv, index, flag));
        index += 1;
        break;
      case "--project": {
        const id = readValue(argv, index, flag).trim();
        if (id.length === 0 || id.length > 256) {
          throw new Error("--project must be a non-empty bounded id");
        }
        activeScopes.push({ kind: "project", id });
        index += 1;
        break;
      }
      case "--domain": {
        const id = readValue(argv, index, flag).trim();
        if (id.length === 0 || id.length > 256) {
          throw new Error("--domain must be a non-empty bounded id");
        }
        activeScopes.push({ kind: "domain", id });
        index += 1;
        break;
      }
      case "--semantic-config":
        semanticConfigPath = resolve(readValue(argv, index, flag));
        index += 1;
        break;
      default:
        throw new Error(`unknown argument: ${String(flag)}`);
    }
  }

  if (query === undefined || query.trim().length === 0) {
    throw new Error("--query is required");
  }
  if (!Number.isFinite(Date.parse(nowIso))) {
    throw new Error("--now must be a valid ISO timestamp");
  }
  if (agentId.length === 0 || agentId.length > 128) {
    throw new Error("--agent must be a non-empty bounded id");
  }

  return {
    query,
    nowIso: new Date(Date.parse(nowIso)).toISOString(),
    memoryDbPath,
    currentDbPath,
    interestDbPath,
    episodeDbPath,
    episodeProductionDbPath,
    continuityDbPath,
    evidenceDbPath,
    memoryMaintenanceDbPath,
    personaRoot,
    agentId,
    activeModes,
    activeScopes,
    ...(semanticConfigPath === undefined ? {} : { semanticConfigPath }),
  };
}

async function main(): Promise<void> {
  let options: CliOptions | null;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(usage());
    process.exitCode = 2;
    return;
  }

  if (options === null) {
    process.stdout.write(usage() + "\n");
    return;
  }

  const semantic = options.semanticConfigPath === undefined
    ? null
    : openMoteSemanticSelector({
        configPath: options.semanticConfigPath,
        projectionPath: resolve(
          dirname(options.memoryDbPath),
          "semantic.sqlite",
        ),
      });
  const runtime = new MoteLocalRuntime({
    memoryDbPath: options.memoryDbPath,
    currentDbPath: options.currentDbPath,
    interestDbPath: options.interestDbPath,
    episodeDbPath: options.episodeDbPath,
    episodeProductionDbPath: options.episodeProductionDbPath,
    continuityDbPath: options.continuityDbPath,
    evidenceDbPath: options.evidenceDbPath,
    memoryMaintenanceDbPath: options.memoryMaintenanceDbPath,
    personaRoot: options.personaRoot,
    agentId: options.agentId,
    ...(semantic === null ? {} : { memorySelector: semantic.selector }),
  });

  try {
    const envelope = await runtime.buildTurn({
      query: options.query,
      nowIso: options.nowIso,
      activeScopes: options.activeScopes,
      activeModes: options.activeModes,
    });
    process.stdout.write(JSON.stringify(envelope, null, 2) + "\n");
  } finally {
    try {
      runtime.close();
    } finally {
      semantic?.close();
    }
  }
}

await main();
