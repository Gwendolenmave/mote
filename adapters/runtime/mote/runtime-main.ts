import { resolve } from "node:path";

import { OpenAICompatibleDecisionProvider } from "../../scheduler/openai-compatible-decision.js";
import { MoteRuntimeHost } from "./runtime-host.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run mote:runtime -- run [options]",
    "  npm run mote:runtime -- once [options]",
    "  npm run mote:runtime -- status [options]",
    "",
    "Options:",
    "  --vault PATH          Local Mote vault (default: .mote)",
    "  --agent ID            Runtime agent id (default: arti)",
    "  --policy ID           Existing owner Memory policy",
    "  --endpoint URL        Shared OpenAI-compatible endpoint",
    "  --model MODEL         Shared model",
    "  --memory-endpoint URL Memory decision endpoint",
    "  --memory-model MODEL  Memory decision model",
    "  --episode-endpoint URL Episode summary endpoint",
    "  --episode-model MODEL Episode summary model",
    "  --agora-endpoint URL  Agora decision endpoint",
    "  --agora-model MODEL   Agora decision model",
    "  --api-key-env NAME    Bearer key environment (default MOTE_RUNTIME_API_KEY)",
    "  --searxng URL         Optional SearXNG endpoint for Agora",
    "  --poll-ms N           Memory/Episode lane cadence (default 5000)",
    "  --help                Show this help",
  ].join("\n");
}

function value(argv: readonly string[], index: number, flag: string): string {
  const found = argv[index + 1];
  if (found === undefined || found.startsWith("--")) throw new Error("missing value for " + flag);
  return found;
}

interface Parsed {
  readonly command: "run" | "once" | "status";
  readonly vault: string;
  readonly agent: string;
  readonly policy?: string;
  readonly endpoint?: string;
  readonly model?: string;
  readonly memoryEndpoint?: string;
  readonly memoryModel?: string;
  readonly episodeEndpoint?: string;
  readonly episodeModel?: string;
  readonly agoraEndpoint?: string;
  readonly agoraModel?: string;
  readonly apiKeyEnv: string;
  readonly searxng?: string;
  readonly pollMs: number;
}

function parse(argv: readonly string[]): Parsed | null {
  if (argv.includes("--help") || argv.includes("-h")) return null;
  const command = argv[0] ?? "run";
  if (command !== "run" && command !== "once" && command !== "status") throw new Error(usage());
  let vault = resolve(process.cwd(), ".mote");
  let agent = "arti";
  let policy: string | undefined;
  let endpoint: string | undefined;
  let model: string | undefined;
  let memoryEndpoint: string | undefined;
  let memoryModel: string | undefined;
  let episodeEndpoint: string | undefined;
  let episodeModel: string | undefined;
  let agoraEndpoint: string | undefined;
  let agoraModel: string | undefined;
  let apiKeyEnv = "MOTE_RUNTIME_API_KEY";
  let searxng: string | undefined;
  let pollMs = 5_000;
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    const set = (kind: "endpoint" | "model" | "memoryEndpoint" | "memoryModel" | "episodeEndpoint" | "episodeModel" | "agoraEndpoint" | "agoraModel") => {
      const next = value(argv, index, flag!);
      if (kind === "endpoint") endpoint = next;
      else if (kind === "model") model = next;
      else if (kind === "memoryEndpoint") memoryEndpoint = next;
      else if (kind === "memoryModel") memoryModel = next;
      else if (kind === "episodeEndpoint") episodeEndpoint = next;
      else if (kind === "episodeModel") episodeModel = next;
      else if (kind === "agoraEndpoint") agoraEndpoint = next;
      else agoraModel = next;
      index += 1;
    };
    switch (flag) {
      case "--vault": vault = resolve(value(argv, index, flag)); index += 1; break;
      case "--agent": agent = value(argv, index, flag).trim(); index += 1; break;
      case "--policy": policy = value(argv, index, flag).trim(); index += 1; break;
      case "--endpoint": set("endpoint"); break;
      case "--model": set("model"); break;
      case "--memory-endpoint": set("memoryEndpoint"); break;
      case "--memory-model": set("memoryModel"); break;
      case "--episode-endpoint": set("episodeEndpoint"); break;
      case "--episode-model": set("episodeModel"); break;
      case "--agora-endpoint": set("agoraEndpoint"); break;
      case "--agora-model": set("agoraModel"); break;
      case "--api-key-env": apiKeyEnv = value(argv, index, flag).trim(); index += 1; break;
      case "--searxng": searxng = value(argv, index, flag); index += 1; break;
      case "--poll-ms": pollMs = Number(value(argv, index, flag)); index += 1; break;
      default: throw new Error(usage());
    }
  }
  if (!/^[A-Za-z0-9_.:-]{1,128}$/u.test(agent) || !/^[A-Za-z_][A-Za-z0-9_]{0,255}$/u.test(apiKeyEnv) || !Number.isSafeInteger(pollMs) || pollMs < 250 || pollMs > 3_600_000) throw new Error("runtime host options invalid");
  return { command, vault, agent, ...(policy === undefined ? {} : { policy }), ...(endpoint === undefined ? {} : { endpoint }), ...(model === undefined ? {} : { model }), ...(memoryEndpoint === undefined ? {} : { memoryEndpoint }), ...(memoryModel === undefined ? {} : { memoryModel }), ...(episodeEndpoint === undefined ? {} : { episodeEndpoint }), ...(episodeModel === undefined ? {} : { episodeModel }), ...(agoraEndpoint === undefined ? {} : { agoraEndpoint }), ...(agoraModel === undefined ? {} : { agoraModel }), apiKeyEnv, ...(searxng === undefined ? {} : { searxng }), pollMs };
}

function provider(endpoint: string | undefined, model: string | undefined, apiKey: string | undefined): OpenAICompatibleDecisionProvider | undefined {
  if (endpoint === undefined && model === undefined) return undefined;
  if (endpoint === undefined || model === undefined) throw new Error("endpoint and model must be supplied together");
  return new OpenAICompatibleDecisionProvider({ endpoint, model, apiKey });
}

async function main(): Promise<void> {
  let options: Parsed | null;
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
  const apiKey = process.env[options.apiKeyEnv];
  const sharedEndpoint = options.endpoint;
  const sharedModel = options.model;
  const memoryDecision = provider(options.memoryEndpoint ?? sharedEndpoint, options.memoryModel ?? sharedModel, apiKey);
  const episodeDecision = provider(options.episodeEndpoint ?? sharedEndpoint, options.episodeModel ?? sharedModel, apiKey);
  const agoraDecision = provider(options.agoraEndpoint ?? sharedEndpoint, options.agoraModel ?? sharedModel, apiKey);
  const host = new MoteRuntimeHost({
    vaultPath: options.vault,
    personaRoot: resolve(process.cwd(), "personas", "arti"),
    agentId: options.agent,
    ...(options.policy === undefined ? {} : { memoryPolicyId: options.policy }),
    ...(memoryDecision === undefined ? {} : { memoryDecision }),
    ...(episodeDecision === undefined ? {} : { episodeDecision }),
    ...(agoraDecision === undefined ? {} : { agoraDecision }),
    ...(agoraDecision === undefined ? {} : { generalWakeDecision: agoraDecision }),
    ...(options.searxng === undefined ? {} : { searxngEndpoint: options.searxng }),
    lanePollMs: options.pollMs,
  });
  if (options.command === "status") {
    await host.start();
    console.log(JSON.stringify(host.status(), null, 2));
    await host.stop();
    return;
  }
  if (options.command === "once") {
    console.log(JSON.stringify(await host.runOnce(), null, 2));
    await host.stop();
    return;
  }
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await host.run(controller.signal);
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

await main();
