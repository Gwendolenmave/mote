import { MoteExplorer } from "../../discovery/explorer.js";
import { SearxngMoteWorldSearch } from "../../discovery/searxng-search.js";
import { dirname, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { MoteLocalRuntime } from "./local-runtime.js";
import { createMoteMcpServer } from "./mcp-server.js";
import { openMoteSemanticSelector } from "../../memory/semantic/runtime-semantic.js";

interface McpOptions {
  readonly memoryDbPath: string;
  readonly currentDbPath: string;
  readonly interestDbPath: string;
  readonly episodeDbPath: string;
  readonly episodeProductionDbPath: string;
  readonly continuityDbPath: string;
  readonly evidenceDbPath: string;
  readonly memoryMaintenanceDbPath: string;
  readonly personaRoot: string;
  readonly agentId: string;
  readonly autoExplore: boolean;
  readonly explore: boolean;
  readonly allowProposals: boolean;
  readonly allowEpisodeProjections: boolean;
  readonly defaultProjectId?: string;
  readonly semanticConfigPath?: string;
  readonly searxngEndpoint?: string;
}

function usage(): string {
  return [
    "Usage:",
    "  npm run mote:mcp -- [options]",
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
    "  --auto-explore       Let a sampling-capable client explore while connected",
    "  --explore            Enable public feed discovery and evidence-bound reading",
    "  --allow-proposals    Accept suggestions for local owner review",
    "  --allow-episode-projections Allow evidence-bound model Episode projections",
    "  --project <id>        Default project scope for this client",
    "  --semantic-config <path> Enable calibrated hybrid Memory recall",
    "  --searxng <url>      Enable bounded web discovery through a SearXNG JSON endpoint",
    "  --help               Show this help",
  ].join("\n");
}

function parseArgs(argv: readonly string[]): McpOptions | null {
  let memoryDbPath = resolve(process.cwd(), ".mote", "memory.sqlite");
  let currentDbPath = resolve(process.cwd(), ".mote", "current.sqlite");
  let interestDbPath = resolve(process.cwd(), ".mote", "interests.sqlite");
  let episodeDbPath = resolve(process.cwd(), ".mote", "episodes.sqlite");
  let episodeProductionDbPath = resolve(process.cwd(), ".mote", "episode-production.sqlite");
  let continuityDbPath = resolve(process.cwd(), ".mote", "continuity.sqlite");
  let evidenceDbPath = resolve(process.cwd(), ".mote", "evidence.sqlite");
  let memoryMaintenanceDbPath = resolve(process.cwd(), ".mote", "memory-maintenance.sqlite");
  let personaRoot = resolve(process.cwd(), "personas", "arti");
  let autoExplore = false;
  let explore = false;
  let allowProposals = false;
  let allowEpisodeProjections = false;
  let agentId = "arti";
  let defaultProjectId: string | undefined;
  let semanticConfigPath: string | undefined;
  let searxngEndpoint: string | undefined;

  const valueAfter = (index: number, flag: string): string => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`missing value for ${flag}`);
    }
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    switch (flag) {
      case "--help":
      case "-h":
        return null;
      case "--memory-db":
        memoryDbPath = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--current-db":
        currentDbPath = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--interest-db":
        interestDbPath = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--episode-db":
        episodeDbPath = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--episode-production-db":
        episodeProductionDbPath = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--continuity-db":
        continuityDbPath = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--evidence-db":
        evidenceDbPath = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--memory-maintenance-db":
        memoryMaintenanceDbPath = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--persona":
        personaRoot = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--auto-explore":
        autoExplore = true;
        explore = true;
        break;
      case "--explore":
        explore = true;
        break;
      case "--allow-proposals":
        allowProposals = true;
        break;
      case "--allow-episode-projections":
        allowEpisodeProjections = true;
        break;
      case "--agent":
        agentId = valueAfter(index, flag).trim();
        index += 1;
        break;
      case "--project":
        defaultProjectId = valueAfter(index, flag).trim();
        index += 1;
        break;
      case "--semantic-config":
        semanticConfigPath = resolve(valueAfter(index, flag));
        index += 1;
        break;
      case "--searxng":
        searxngEndpoint = valueAfter(index, flag).trim();
        explore = true;
        index += 1;
        break;
      default:
        throw new Error(`unknown argument: ${String(flag)}`);
    }
  }

  if (agentId.length === 0 || agentId.length > 128) {
    throw new Error("--agent must be a non-empty bounded id");
  }
  if (
    defaultProjectId !== undefined &&
    (defaultProjectId.length === 0 || defaultProjectId.length > 256)
  ) {
    throw new Error("--project must be a non-empty bounded id");
  }
  if (searxngEndpoint !== undefined) {
    let url: URL;
    try {
      url = new URL(searxngEndpoint);
    } catch {
      throw new Error("--searxng must be an http(s) URL");
    }
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password
    ) {
      throw new Error("--searxng must be an http(s) URL without credentials");
    }
    searxngEndpoint = url.toString();
  }

  return {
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
    autoExplore,
    explore,
    allowProposals,
    allowEpisodeProjections,
    ...(defaultProjectId === undefined ? {} : { defaultProjectId }),
    ...(semanticConfigPath === undefined ? {} : { semanticConfigPath }),
    ...(searxngEndpoint === undefined ? {} : { searxngEndpoint }),
  };
}

async function main(): Promise<void> {
  let options: McpOptions | null;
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
    ...options,
    ...(semantic === null ? {} : { memorySelector: semantic.selector }),
  });
  const search = options.searxngEndpoint === undefined
    ? undefined
    : new SearxngMoteWorldSearch({
        endpoint: options.searxngEndpoint,
      });
  const explorer = options.explore && runtime.interestStore
    ? new MoteExplorer(
        runtime.interestStore,
        options.agentId,
        undefined,
        search,
      )
    : undefined;
  const server = createMoteMcpServer(
    runtime,
    options.allowProposals,
    explorer,
    options.defaultProjectId === undefined
      ? []
      : [{ kind: "project", id: options.defaultProjectId }],
    options.allowEpisodeProjections,
    runtime.evidenceStore === null ? undefined : (query) => runtime.readHistory(query),
  );
  if (options.autoExplore && explorer) {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async (): Promise<void> => {
      try {
        await explorer.wake(async (instruction, data) => {
          if (stopped) throw new Error("disconnected");
          const response = await server.createMessage({
            messages: [{ role: "user", content: { type: "text", text: instruction + "\n" + JSON.stringify(data) } }],
            maxTokens: 700, includeContext: "none",
          }, { timeout: 60000 });
          if (response.content.type !== "text") throw new Error("text_response_required");
          return JSON.parse(response.content.text);
        });
      } catch (error) {
        if (!stopped) console.error("Mote exploration:", error instanceof Error ? error.message : "failed");
      } finally {
        if (!stopped) timer = setTimeout(() => void tick(), 30 * 60_000);
      }
    };
    server.oninitialized = () => {
      if (server.getClientCapabilities()?.sampling) timer = setTimeout(() => void tick(), 1000);
      else console.error("Mote auto-exploration needs client sampling; manual exploration remains available.");
    };
    server.onclose = () => { stopped = true; clearTimeout(timer); };
  }
  const transport = new StdioServerTransport();

  const close = async (): Promise<void> => {
    try {
      await server.close();
    } finally {
      try {
        runtime.close();
      } finally {
        semantic?.close();
      }
    }
  };

  process.once("SIGINT", () => {
    void close().finally(() => process.exit(0));
  });
  process.once("SIGTERM", () => {
    void close().finally(() => process.exit(0));
  });

  try {
    await server.connect(transport);
  } catch (error) {
    try {
      runtime.close();
    } finally {
      semantic?.close();
    }
    throw error;
  }
}

await main();
