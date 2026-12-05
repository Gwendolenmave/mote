import { resolve } from "node:path";

import { MoteExplorer } from "../discovery/explorer.js";
import { SearxngMoteWorldSearch } from "../discovery/searxng-search.js";
import { SqliteMoteInterestStore } from "../interests/sqlite/mote-interest-store.js";
import { MoteWallClockScheduler } from "./mote-wall-clock-scheduler.js";
import { OpenAICompatibleDecisionProvider } from "./openai-compatible-decision.js";

interface Options {
  readonly interestDb: string;
  readonly agentId: string;
  readonly schedulerId: string;
  readonly once: boolean;
  readonly status: boolean;
  readonly endpoint?: string;
  readonly model?: string;
  readonly apiKeyEnv: string;
  readonly searxng?: string;
  readonly leaseMs: number;
  readonly retryMs: number;
  readonly idlePollMs: number;
  readonly maxSleepMs: number;
}

function usage(): string {
  return [
    "Usage:",
    "  npm run scheduler -- [options]",
    "",
    "Options:",
    "  --interest-db PATH      Default .mote/interests.sqlite",
    "  --agent ID              Default arti",
    "  --scheduler-id ID       Default agora",
    "  --decision-endpoint URL OpenAI-compatible chat-completions endpoint",
    "  --model NAME            Decision model",
    "  --api-key-env NAME      Environment variable holding the bearer key",
    "                          (default MOTE_SCHEDULER_API_KEY; key may be absent for local endpoints)",
    "  --searxng URL           Optional SearXNG search endpoint",
    "  --lease-ms N            Default 300000",
    "  --retry-ms N            Default 60000",
    "  --idle-poll-ms N        Default 60000",
    "  --max-sleep-ms N        Default 60000",
    "  --once                  Run at most one durable scheduler tick",
    "  --status                Print durable scheduler state without model/network work",
  ].join("\n");
}

function int(
  value: string,
  flag: string,
): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1_000) {
    throw new Error(flag + " must be an integer >= 1000");
  }
  return parsed;
}

function parse(argv: readonly string[]): Options {
  let interestDb = resolve(process.cwd(), ".mote", "interests.sqlite");
  let agentId = "arti";
  let schedulerId = "agora";
  let endpoint: string | undefined;
  let model: string | undefined;
  let apiKeyEnv = "MOTE_SCHEDULER_API_KEY";
  let searxng: string | undefined;
  let leaseMs = 300_000;
  let retryMs = 60_000;
  let idlePollMs = 60_000;
  let maxSleepMs = 60_000;
  let once = false;
  let status = false;

  const value = (index: number, flag: string): string => {
    const found = argv[index + 1];
    if (found === undefined || found.startsWith("--")) {
      throw new Error("missing value for " + flag);
    }
    return found;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    switch (flag) {
      case "--help":
      case "-h":
        throw new Error(usage());
      case "--interest-db":
        interestDb = resolve(value(index, flag));
        index += 1;
        break;
      case "--agent":
        agentId = value(index, flag).trim();
        index += 1;
        break;
      case "--scheduler-id":
        schedulerId = value(index, flag).trim();
        index += 1;
        break;
      case "--decision-endpoint":
        endpoint = value(index, flag);
        index += 1;
        break;
      case "--model":
        model = value(index, flag).trim();
        index += 1;
        break;
      case "--api-key-env":
        apiKeyEnv = value(index, flag).trim();
        index += 1;
        break;
      case "--searxng":
        searxng = value(index, flag);
        index += 1;
        break;
      case "--lease-ms":
        leaseMs = int(value(index, flag), flag);
        index += 1;
        break;
      case "--retry-ms":
        retryMs = int(value(index, flag), flag);
        index += 1;
        break;
      case "--idle-poll-ms":
        idlePollMs = int(value(index, flag), flag);
        index += 1;
        break;
      case "--max-sleep-ms":
        maxSleepMs = int(value(index, flag), flag);
        index += 1;
        break;
      case "--once":
        once = true;
        break;
      case "--status":
        status = true;
        break;
      default:
        throw new Error("unknown argument: " + flag + "\n" + usage());
    }
  }

  if (
    agentId.length === 0 ||
    agentId.length > 128 ||
    schedulerId.length === 0 ||
    schedulerId.length > 128 ||
    apiKeyEnv.length === 0 ||
    apiKeyEnv.length > 256
  ) {
    throw new Error("scheduler identity argument invalid");
  }
  if (!status && (endpoint === undefined || model === undefined || model.length === 0)) {
    throw new Error(
      "--decision-endpoint and --model are required unless --status is used",
    );
  }

  return {
    interestDb,
    agentId,
    schedulerId,
    once,
    status,
    ...(endpoint === undefined ? {} : { endpoint }),
    ...(model === undefined ? {} : { model }),
    apiKeyEnv,
    ...(searxng === undefined ? {} : { searxng }),
    leaseMs,
    retryMs,
    idlePollMs,
    maxSleepMs,
  };
}

async function main(): Promise<void> {
  let options: Options;
  try {
    options = parse(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
    return;
  }

  const store = new SqliteMoteInterestStore(options.interestDb);
  try {
    if (options.status) {
      console.log(JSON.stringify(
        store.readSchedulerState(options.schedulerId),
        null,
        2,
      ));
      return;
    }

    const decision = new OpenAICompatibleDecisionProvider({
      endpoint: options.endpoint!,
      model: options.model!,
      apiKey: process.env[options.apiKeyEnv],
    });
    const explorer = new MoteExplorer(
      store,
      options.agentId,
      undefined,
      options.searxng === undefined
        ? undefined
        : new SearxngMoteWorldSearch({ endpoint: options.searxng }),
    );
    const scheduler = new MoteWallClockScheduler({
      store,
      explorer,
      decision,
      schedulerId: options.schedulerId,
      leaseMs: options.leaseMs,
      retryMs: options.retryMs,
      idlePollMs: options.idlePollMs,
      maxSleepMs: options.maxSleepMs,
    });

    if (options.once) {
      console.log(JSON.stringify(await scheduler.tick(), null, 2));
      return;
    }

    const controller = new AbortController();
    const stop = (): void => controller.abort();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    try {
      await scheduler.run(controller.signal);
    } finally {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    }
  } finally {
    store.close();
  }
}

void main();
