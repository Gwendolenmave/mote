import { resolve } from "node:path";

import { OpenAICompatibleDecisionProvider } from "../../scheduler/openai-compatible-decision.js";
import { SqliteMoteEpisodeProductionStore } from "../../episodes/sqlite/mote-episode-production-store.js";
import { deriveMoteEpisodeSegmentationOverrideId } from "../../../core/services/episode-production.js";
import { MoteLocalRuntime } from "./local-runtime.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run mote:episode -- status [options]",
    "  npm run mote:episode -- reconcile [options]",
    "  npm run mote:episode -- drain --endpoint URL --model MODEL [options]",
    "  npm run mote:episode -- override --source SOURCE --conversation ID --left-turn ID --right-turn ID --decision split|merge [options]",
    "",
    "Options:",
    "  --vault PATH       Local Mote vault (default: .mote)",
    "  --agent ID         Summary generator id (default: arti)",
    "  --endpoint URL     OpenAI-compatible Episode summary endpoint",
    "  --model MODEL      Provider model for the isolated Episode lane",
    "  --ticks N          Maximum bounded drain ticks (default: 1)",
    "  --scope-kind KIND  global, project or domain (default: global)",
    "  --scope-id ID      Required for project/domain overrides",
    "  --help             Show this help",
  ].join("\n");
}

function value(argv: readonly string[], index: number, flag: string): string {
  const found = argv[index + 1];
  if (found === undefined || found.startsWith("--")) throw new Error("missing value for " + flag);
  return found;
}

function parse(argv: readonly string[]): {
  command: "status" | "reconcile" | "drain" | "override";
  vault: string;
  agent: string;
  endpoint?: string;
  model?: string;
  ticks: number;
  source?: string;
  conversationId?: string;
  leftTurnId?: string;
  rightTurnId?: string;
  decision?: "split" | "merge";
  scopeKind: "global" | "project" | "domain";
  scopeId?: string;
} | null {
  if (argv.includes("--help") || argv.includes("-h")) return null;
  const command = argv[0];
  if (command !== "status" && command !== "reconcile" && command !== "drain" && command !== "override") throw new Error(usage());
  let vault = resolve(process.cwd(), ".mote");
  let agent = "arti";
  let endpoint: string | undefined;
  let model: string | undefined;
  let ticks = 1;
  let source: string | undefined;
  let conversationId: string | undefined;
  let leftTurnId: string | undefined;
  let rightTurnId: string | undefined;
  let decision: "split" | "merge" | undefined;
  let scopeKind: "global" | "project" | "domain" = "global";
  let scopeId: string | undefined;
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    switch (flag) {
      case "--vault": vault = resolve(value(argv, index, flag)); index += 1; break;
      case "--agent": agent = value(argv, index, flag).trim(); index += 1; break;
      case "--endpoint": endpoint = value(argv, index, flag); index += 1; break;
      case "--model": model = value(argv, index, flag); index += 1; break;
      case "--ticks": ticks = Number(value(argv, index, flag)); index += 1; break;
      case "--source": source = value(argv, index, flag); index += 1; break;
      case "--conversation": conversationId = value(argv, index, flag); index += 1; break;
      case "--left-turn": leftTurnId = value(argv, index, flag); index += 1; break;
      case "--right-turn": rightTurnId = value(argv, index, flag); index += 1; break;
      case "--decision": {
        const valueFlag = value(argv, index, flag);
        if (valueFlag !== "split" && valueFlag !== "merge") throw new Error("invalid segmentation decision");
        decision = valueFlag;
        index += 1;
        break;
      }
      case "--scope-kind": {
        const valueFlag = value(argv, index, flag);
        if (valueFlag !== "global" && valueFlag !== "project" && valueFlag !== "domain") throw new Error("invalid scope kind");
        scopeKind = valueFlag;
        index += 1;
        break;
      }
      case "--scope-id": scopeId = value(argv, index, flag); index += 1; break;
      default: throw new Error(usage());
    }
  }
  if (!/^[a-zA-Z0-9_.:-]{1,128}$/u.test(agent) || !Number.isSafeInteger(ticks) || ticks < 1 || ticks > 10_000) throw new Error("invalid Episode production options");
  if (command === "drain" && (endpoint === undefined || model === undefined)) throw new Error("drain requires --endpoint and --model");
  if (command === "override" && (source === undefined || conversationId === undefined || leftTurnId === undefined || rightTurnId === undefined || decision === undefined)) throw new Error("override requires source, conversation, left/right turn and decision");
  if (command === "override" && scopeKind !== "global" && scopeId === undefined) throw new Error("project/domain override requires --scope-id");
  return {
    command,
    vault,
    agent,
    ...(endpoint === undefined ? {} : { endpoint }),
    ...(model === undefined ? {} : { model }),
    ticks,
    ...(source === undefined ? {} : { source }),
    ...(conversationId === undefined ? {} : { conversationId }),
    ...(leftTurnId === undefined ? {} : { leftTurnId }),
    ...(rightTurnId === undefined ? {} : { rightTurnId }),
    ...(decision === undefined ? {} : { decision }),
    scopeKind,
    ...(scopeId === undefined ? {} : { scopeId }),
  };
}

async function main(): Promise<void> {
  let options: ReturnType<typeof parse>;
  try {
    options = parse(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
    return;
  }
  if (options === null) {
    console.log(usage());
    return;
  }
  if (options.command === "override") {
    const store = new SqliteMoteEpisodeProductionStore(resolve(options.vault, "episode-production.sqlite"));
    try {
      const scope = options.scopeKind === "global" ? { kind: "global" as const } : { kind: options.scopeKind, id: options.scopeId! };
      const createdAt = new Date().toISOString();
      const base = {
        source: options.source!,
        conversationId: options.conversationId!,
        scope,
        leftTurnId: options.leftTurnId!,
        rightTurnId: options.rightTurnId!,
        decision: options.decision!,
        createdAt,
      };
      const overrideId = deriveMoteEpisodeSegmentationOverrideId(base);
      const outcome = store.appendSegmentationOverride({ ...base, overrideId });
      console.log(JSON.stringify({ command: options.command, overrideId, status: outcome.status }, null, 2));
    } finally {
      store.close();
    }
    return;
  }
  const provider = options.command === "drain"
    ? new OpenAICompatibleDecisionProvider({ endpoint: options.endpoint!, model: options.model!, apiKey: process.env.MOTE_EPISODE_API_KEY ?? process.env.MOTE_MEMORY_API_KEY })
    : undefined;
  const runtime = new MoteLocalRuntime({
    memoryDbPath: resolve(options.vault, "memory.sqlite"),
    currentDbPath: resolve(options.vault, "current.sqlite"),
    interestDbPath: resolve(options.vault, "interests.sqlite"),
    episodeDbPath: resolve(options.vault, "episodes.sqlite"),
    episodeProductionDbPath: resolve(options.vault, "episode-production.sqlite"),
    continuityDbPath: resolve(options.vault, "continuity.sqlite"),
    evidenceDbPath: resolve(options.vault, "evidence.sqlite"),
    memoryMaintenanceDbPath: resolve(options.vault, "memory-maintenance.sqlite"),
    personaRoot: resolve(process.cwd(), "personas", "arti"),
    agentId: options.agent,
    ...(provider === undefined ? {} : { episodeDecision: provider }),
  });
  try {
    const production = runtime.episodeProduction;
    if (production === null) throw new Error("mote_episode_production_unavailable");
    const reconciliation = options.command === "status" ? null : production.reconcile();
    const ticks: unknown[] = [];
    if (options.command === "drain") {
      for (let index = 0; index < options.ticks; index += 1) {
        const result = await production.tick();
        ticks.push(result);
        if (result.status === "idle" || result.status === "deferred" || result.status === "no_provider") break;
      }
    }
    console.log(JSON.stringify({ command: options.command, reconciliation, ticks, status: production.status() }, null, 2));
  } finally {
    runtime.close();
  }
}

await main();
