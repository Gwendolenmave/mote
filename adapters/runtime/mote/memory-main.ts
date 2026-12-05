import { resolve } from "node:path";

import { OpenAICompatibleDecisionProvider } from "../../scheduler/openai-compatible-decision.js";
import { MoteLocalRuntime } from "./local-runtime.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run mote:memory -- status [options]",
    "  npm run mote:memory -- reconcile [options]",
    "  npm run mote:memory -- drain --endpoint URL --model MODEL [options]",
    "",
    "Options:",
    "  --vault PATH       Local Mote vault (default: .mote)",
    "  --agent ID         Decision generator id (default: arti)",
    "  --policy ID        Existing owner policy to activate under",
    "  --endpoint URL     OpenAI-compatible Memory decision endpoint",
    "  --model MODEL      Provider model for the isolated Memory lane",
    "  --ticks N          Maximum bounded drain ticks (default: 1)",
    "  --help             Show this help",
  ].join("\n");
}

function value(argv: readonly string[], index: number, flag: string): string {
  const found = argv[index + 1];
  if (found === undefined || found.startsWith("--")) throw new Error("missing value for " + flag);
  return found;
}

function parse(argv: readonly string[]): {
  command: "status" | "reconcile" | "drain";
  vault: string;
  agent: string;
  policy?: string;
  endpoint?: string;
  model?: string;
  ticks: number;
} | null {
  if (argv.includes("--help") || argv.includes("-h")) return null;
  const command = argv[0];
  if (command !== "status" && command !== "reconcile" && command !== "drain") throw new Error(usage());
  let vault = resolve(process.cwd(), ".mote");
  let agent = "arti";
  let policy: string | undefined;
  let endpoint: string | undefined;
  let model: string | undefined;
  let ticks = 1;
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    switch (flag) {
      case "--vault":
        vault = resolve(value(argv, index, flag));
        index += 1;
        break;
      case "--agent":
        agent = value(argv, index, flag).trim();
        index += 1;
        break;
      case "--policy":
        policy = value(argv, index, flag).trim();
        index += 1;
        break;
      case "--endpoint":
        endpoint = value(argv, index, flag);
        index += 1;
        break;
      case "--model":
        model = value(argv, index, flag);
        index += 1;
        break;
      case "--ticks":
        ticks = Number(value(argv, index, flag));
        index += 1;
        break;
      default:
        throw new Error(usage());
    }
  }
  if (!/^[a-zA-Z0-9_.:-]{1,128}$/u.test(agent) || !Number.isSafeInteger(ticks) || ticks < 1 || ticks > 10_000) {
    throw new Error("invalid Memory maintenance options");
  }
  if (command === "drain" && (endpoint === undefined || model === undefined)) {
    throw new Error("drain requires --endpoint and --model");
  }
  return {
    command,
    vault,
    agent,
    ...(policy === undefined ? {} : { policy }),
    ...(endpoint === undefined ? {} : { endpoint }),
    ...(model === undefined ? {} : { model }),
    ticks,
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
  const provider = options.command === "drain"
    ? new OpenAICompatibleDecisionProvider({
        endpoint: options.endpoint!,
        model: options.model!,
        apiKey: process.env.MOTE_MEMORY_API_KEY,
      })
    : undefined;
  const runtime = new MoteLocalRuntime({
    memoryDbPath: resolve(options.vault, "memory.sqlite"),
    currentDbPath: resolve(options.vault, "current.sqlite"),
    interestDbPath: resolve(options.vault, "interests.sqlite"),
    episodeDbPath: resolve(options.vault, "episodes.sqlite"),
    continuityDbPath: resolve(options.vault, "continuity.sqlite"),
    evidenceDbPath: resolve(options.vault, "evidence.sqlite"),
    memoryMaintenanceDbPath: resolve(options.vault, "memory-maintenance.sqlite"),
    personaRoot: resolve(process.cwd(), "personas", "arti"),
    agentId: options.agent,
    ...(options.policy === undefined ? {} : { memoryPolicyId: options.policy }),
    ...(provider === undefined ? {} : { memoryDecision: provider }),
  });
  try {
    const maintenance = runtime.memoryMaintenance;
    if (maintenance === null) throw new Error("mote_memory_maintenance_unavailable");
    const reconciliation = options.command === "status" ? null : maintenance.reconcile();
    const ticks: unknown[] = [];
    if (options.command === "drain") {
      for (let index = 0; index < options.ticks; index += 1) {
        const result = await maintenance.tick();
        ticks.push(result);
        if (result.status === "idle" || result.status === "deferred" || result.status === "no_provider") break;
      }
    }
    console.log(JSON.stringify({ command: options.command, reconciliation, ticks, status: maintenance.status() }, null, 2));
  } finally {
    runtime.close();
  }
}

await main();

