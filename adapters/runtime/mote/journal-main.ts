import { createHash } from "node:crypto";
import { resolve } from "node:path";

import { OpenAICompatibleDecisionProvider } from "../../scheduler/openai-compatible-decision.js";
import { SqliteMoteJournalProductionStore } from "../../continuity/sqlite/mote-journal-production-store.js";
import { MoteLocalRuntime } from "./local-runtime.js";
import { MoteJournalProduction } from "../../../core/services/journal-production.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run mote:journal -- run --date YYYY-MM-DD --timezone TZ --window-start ISO --window-end ISO --endpoint URL --model MODEL [options]",
    "  npm run mote:journal -- list [options]",
    "",
    "Options:",
    "  --vault PATH       Local Mote vault (default: .mote)",
    "  --date DATE        Civil target date",
    "  --timezone TZ      Owner-configured timezone label",
    "  --window-start ISO Target window start",
    "  --window-end ISO   Target window end",
    "  --endpoint URL     OpenAI-compatible Journal endpoint",
    "  --model MODEL      Journal model",
    "  --api-key-env NAME Environment variable (default MOTE_JOURNAL_API_KEY)",
    "  --agent ID         Model identity (default journal-model)",
    "  --help             Show this help",
  ].join("\n");
}

function value(argv: readonly string[], index: number, flag: string): string {
  const found = argv[index + 1];
  if (found === undefined || found.startsWith("--")) throw new Error("missing value for " + flag);
  return found;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(usage()); return; }
  const command = argv[0] ?? "run";
  let vault = resolve(process.cwd(), ".mote");
  let date: string | undefined;
  let timezone: string | undefined;
  let windowStart: string | undefined;
  let windowEnd: string | undefined;
  let endpoint: string | undefined;
  let model: string | undefined;
  let apiKeyEnv = "MOTE_JOURNAL_API_KEY";
  let agent = "journal-model";
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    switch (flag) {
      case "--vault": vault = resolve(value(argv, index, flag)); index += 1; break;
      case "--date": date = value(argv, index, flag); index += 1; break;
      case "--timezone": timezone = value(argv, index, flag); index += 1; break;
      case "--window-start": windowStart = value(argv, index, flag); index += 1; break;
      case "--window-end": windowEnd = value(argv, index, flag); index += 1; break;
      case "--endpoint": endpoint = value(argv, index, flag); index += 1; break;
      case "--model": model = value(argv, index, flag); index += 1; break;
      case "--api-key-env": apiKeyEnv = value(argv, index, flag); index += 1; break;
      case "--agent": agent = value(argv, index, flag); index += 1; break;
      default: throw new Error(usage());
    }
  }
  const runtime = new MoteLocalRuntime({
    memoryDbPath: resolve(vault, "memory.sqlite"),
    currentDbPath: resolve(vault, "current.sqlite"),
    interestDbPath: resolve(vault, "interests.sqlite"),
    episodeDbPath: resolve(vault, "episodes.sqlite"),
    episodeProductionDbPath: resolve(vault, "episode-production.sqlite"),
    continuityDbPath: resolve(vault, "continuity.sqlite"),
    evidenceDbPath: resolve(vault, "evidence.sqlite"),
    memoryMaintenanceDbPath: resolve(vault, "memory-maintenance.sqlite"),
    personaRoot: resolve(process.cwd(), "personas", "arti"),
    agentId: "arti",
  });
  const control = new SqliteMoteJournalProductionStore(resolve(vault, "journal-production.sqlite"));
  try {
    if (command === "list") {
      if (runtime.continuityStore === null) throw new Error("mote_continuity_store_unavailable");
      console.log(JSON.stringify(runtime.continuityStore.readLatestJournals(31), null, 2));
      return;
    }
    if (command !== "run" || date === undefined || timezone === undefined || windowStart === undefined || windowEnd === undefined || endpoint === undefined || model === undefined) throw new Error(usage());
    if (runtime.evidenceStore === null || runtime.continuityStore === null || runtime.interestStore === null || runtime.episodeStore === null) throw new Error("mote_journal_sources_unavailable");
    const provider = new OpenAICompatibleDecisionProvider({ endpoint, model, apiKey: process.env[apiKeyEnv] });
    const production = new MoteJournalProduction({
      sources: { interactions: runtime.evidenceStore, activities: runtime.continuityStore, interests: runtime.interestStore, episodes: runtime.episodeStore, current: runtime.currentStore },
      authority: runtime.continuityStore,
      control,
      provider,
      modelIdentity: agent,
      promptSha256: createHash("sha256").update("mote-daily-journal-v1", "utf8").digest("hex"),
    });
    console.log(JSON.stringify(await production.run({ target: { date, timezone, windowStart, windowEnd } }), null, 2));
  } finally {
    control.close();
    runtime.close();
  }
}

try { await main(); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }

