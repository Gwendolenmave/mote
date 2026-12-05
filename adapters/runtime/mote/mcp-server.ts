import { randomUUID } from "node:crypto";
import {
  explorationTools,
  searchExplorationTool,
  callExploration,
} from "../../discovery/mcp.js";
import type { MoteExplorer } from "../../discovery/explorer.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

import type { MoteMemoryActiveScope } from "../../../core/domain/memory-ledger.js";
import { buildMoteRecallPlan, type MoteRecallPlan } from "../../../core/services/recall-plan.js";
import { parseMoteHistoryQuery, type MoteHistoryQuery, type MoteHistoryResult } from "../../../core/services/history-reader.js";
import {
  MOTE_RECORD_EPISODE_TOOL,
  parseMoteEpisodeProjectionArguments,
} from "./episode-mcp.js";
import type { MoteLocalRuntime } from "./local-runtime.js";

export const MOTE_CONTEXT_TOOL: Tool = {
  name: "mote_context",
  description:
    "Build a bounded provider-neutral Mote context envelope from user-owned local state.",
  inputSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "The current user request used for bounded memory selection.",
      },
      activeModes: {
        type: "array",
        items: { type: "string" },
        description: "Optional temporary persona overlays such as study-mode or exam-mode.",
      },
      activeScopes: {
        type: "array",
        maxItems: 16,
        description:
          "Explicit project/domain scopes whose durable memories may enter recall. Global memories remain eligible automatically.",
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["project", "domain"] },
            id: { type: "string", minLength: 1, maxLength: 256 },
          },
          required: ["kind", "id"],
          additionalProperties: false,
        },
      },
      recall: {
        type: "object",
        description: "Optional provider-neutral Memory/Episode budget, temporal and exposure plan.",
        properties: {
          explicitRecall: { type: "boolean" },
          exactEpisodeId: { type: "string", maxLength: 512 },
          correctionHint: { type: "string", maxLength: 1000 },
          temporalRange: {
            type: "object",
            properties: { start: { type: "string" }, end: { type: "string" } },
            required: ["start", "end"],
            additionalProperties: false,
          },
          memoryBudget: {
            type: "object",
            properties: { maxItems: { type: "integer", minimum: 0, maximum: 64 }, maxChars: { type: "integer", minimum: 0, maximum: 100000 } },
            additionalProperties: false,
          },
          episodeBudget: {
            type: "object",
            properties: { maxItems: { type: "integer", minimum: 0, maximum: 64 }, maxChars: { type: "integer", minimum: 0, maximum: 100000 } },
            additionalProperties: false,
          },
          globalMaxChars: { type: "integer", minimum: 0, maximum: 200000 },
          recentExposureRefs: {
            type: "array",
            maxItems: 64,
            items: {
              type: "object",
              properties: { kind: { type: "string", enum: ["memory", "episode"] }, id: { type: "string", maxLength: 512 }, versionHash: { type: "string", maxLength: 512 } },
              required: ["kind", "id"],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    },
    required: ["query"],
    additionalProperties: false,
  },
};

export const MOTE_HISTORY_TOOL: Tool = {
  name: "mote_history",
  description: "Read bounded, source-qualified historical Interaction evidence. This is read-only and does not create Memory or Activity authority.",
  inputSchema: {
    type: "object",
    properties: {
      text: { type: "string", maxLength: 4000 },
      conversationId: { type: "string", maxLength: 512 },
      turnId: { type: "string", maxLength: 512 },
      messageId: { type: "string", maxLength: 512 },
      temporalRange: {
        type: "object",
        properties: { start: { type: "string" }, end: { type: "string" } },
        required: ["start", "end"],
        additionalProperties: false,
      },
      scope: {
        type: "object",
        properties: { kind: { type: "string", enum: ["global", "project", "domain"] }, id: { type: "string", maxLength: 256 } },
        required: ["kind"],
        additionalProperties: false,
      },
      maxTurns: { type: "integer", minimum: 1, maximum: 64 },
      maxChars: { type: "integer", minimum: 1, maximum: 50000 },
    },
    additionalProperties: false,
  },
};

const PROPOSE_TOOL: Tool = {
  name: "mote_propose_memory",
  description: "Submit a shared memory suggestion for local owner review. A suggestion stays outside recall until the owner approves it.",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string", minLength: 1, maxLength: 2000 } },
    required: ["text"],
    additionalProperties: false,
  },
};

export interface MoteContextToolArguments {
  readonly query: string;
  readonly nowIso: string;
  readonly activeScopes: readonly MoteMemoryActiveScope[];
  readonly activeModes: readonly string[];
  readonly recallPlan?: MoteRecallPlan;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function parseMoteContextToolArguments(
  raw: unknown,
  clock: () => Date = () => new Date(),
): MoteContextToolArguments {
  const value = record(raw);
  if (value === null) throw new Error("mote_mcp_arguments_invalid");

  const allowed = new Set(["query", "activeModes", "activeScopes", "recall"]);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw new Error("mote_mcp_arguments_unknown_field");
  }

  const query = value["query"];
  if (
    typeof query !== "string" ||
    query.trim().length === 0 ||
    query.length > 4000
  ) {
    throw new Error("mote_mcp_query_invalid");
  }

  const now = clock();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("mote_mcp_clock_invalid");
  }
  const nowIso = now.toISOString();

  const rawModes = value["activeModes"];
  if (
    rawModes !== undefined &&
    (
      !Array.isArray(rawModes) ||
      rawModes.length > 8 ||
      !rawModes.every(
        (mode) =>
          typeof mode === "string" &&
          /^[a-z0-9][a-z0-9._:-]{0,127}$/u.test(mode),
      )
    )
  ) {
    throw new Error("mote_mcp_modes_invalid");
  }
  const activeModes = rawModes === undefined ? [] : [...rawModes] as string[];
  if (new Set(activeModes).size !== activeModes.length) {
    throw new Error("mote_mcp_modes_duplicate");
  }

  const rawScopes = value["activeScopes"];
  if (
    rawScopes !== undefined &&
    (
      !Array.isArray(rawScopes) ||
      rawScopes.length > 16
    )
  ) {
    throw new Error("mote_mcp_scopes_invalid");
  }

  const activeScopes: MoteMemoryActiveScope[] = [];
  const scopeKeys = new Set<string>();
  for (const rawScope of rawScopes ?? []) {
    const scope = record(rawScope);
    if (
      scope === null ||
      Object.keys(scope).some((key) => key !== "kind" && key !== "id")
    ) {
      throw new Error("mote_mcp_scopes_invalid");
    }
    const kind = scope["kind"];
    const id = scope["id"];
    if (kind !== "project" && kind !== "domain") {
      throw new Error("mote_mcp_scopes_invalid");
    }
    if (
      id !== undefined &&
      (
        typeof id !== "string" ||
        id.trim().length === 0 ||
        id.length > 256
      )
    ) {
      throw new Error("mote_mcp_scopes_invalid");
    }
    if (id === undefined) {
      throw new Error("mote_mcp_scopes_invalid");
    }

    const normalized = kind === "project"
      ? { kind: "project" as const, id: id.trim() }
      : { kind: "domain" as const, id: id.trim() };
    const key = normalized.kind + ":" + ("id" in normalized ? normalized.id ?? "" : "");
    if (scopeKeys.has(key)) {
      throw new Error("mote_mcp_scopes_duplicate");
    }
    scopeKeys.add(key);
    activeScopes.push(normalized);
  }

  let recallPlan: MoteRecallPlan | undefined;
  if (value["recall"] !== undefined) {
    const recall = record(value["recall"]);
    if (recall === null || Object.keys(recall).some((key) => ![
      "explicitRecall", "exactEpisodeId", "correctionHint", "temporalRange",
      "memoryBudget", "episodeBudget", "globalMaxChars", "recentExposureRefs",
    ].includes(key))) throw new Error("mote_mcp_recall_invalid");
    const range = recall["temporalRange"] === undefined ? undefined : record(recall["temporalRange"]);
    const memoryBudget = recall["memoryBudget"] === undefined ? undefined : record(recall["memoryBudget"]);
    const episodeBudget = recall["episodeBudget"] === undefined ? undefined : record(recall["episodeBudget"]);
    if ((range === null && recall["temporalRange"] !== undefined) || (memoryBudget === null && recall["memoryBudget"] !== undefined) || (episodeBudget === null && recall["episodeBudget"] !== undefined)) throw new Error("mote_mcp_recall_invalid");
    const normalizedRange = range === null ? undefined : range;
    const normalizedMemoryBudget = memoryBudget === null ? undefined : memoryBudget;
    const normalizedEpisodeBudget = episodeBudget === null ? undefined : episodeBudget;
    const refs = recall["recentExposureRefs"];
    if (refs !== undefined && (!Array.isArray(refs) || refs.length > 64)) throw new Error("mote_mcp_recall_invalid");
    recallPlan = buildMoteRecallPlan({
      query,
      activeScopes,
      ...(typeof recall["explicitRecall"] === "boolean" ? { explicitRecall: recall["explicitRecall"] } : {}),
      ...(typeof recall["exactEpisodeId"] === "string" ? { exactEpisodeId: recall["exactEpisodeId"] } : {}),
      ...(typeof recall["correctionHint"] === "string" ? { correctionHint: recall["correctionHint"] } : {}),
      ...(normalizedRange === undefined ? {} : { temporalRange: { start: String(normalizedRange["start"]), end: String(normalizedRange["end"]) } }),
      ...(normalizedMemoryBudget === undefined ? {} : { memoryBudget: { maxItems: Number(normalizedMemoryBudget["maxItems"]), maxChars: Number(normalizedMemoryBudget["maxChars"]) } }),
      ...(normalizedEpisodeBudget === undefined ? {} : { episodeBudget: { maxItems: Number(normalizedEpisodeBudget["maxItems"]), maxChars: Number(normalizedEpisodeBudget["maxChars"]) } }),
      ...(recall["globalMaxChars"] === undefined ? {} : { globalMaxChars: Number(recall["globalMaxChars"]) }),
      ...(refs === undefined ? {} : { recentExposureRefs: refs.map((ref) => {
        const item = record(ref);
        if (item === null) throw new Error("mote_mcp_recall_invalid");
        return { kind: item["kind"] as "memory" | "episode", id: String(item["id"]), ...(item["versionHash"] === undefined ? {} : { versionHash: String(item["versionHash"]) }) };
      }) }),
    });
  }

  return {
    query,
    nowIso,
    activeScopes,
    activeModes,
    ...(recallPlan === undefined ? {} : { recallPlan }),
  };
}

export function parseMoteHistoryToolArguments(raw: unknown): MoteHistoryQuery {
  const value = record(raw);
  if (value === null) throw new Error("mote_history_arguments_invalid");
  return parseMoteHistoryQuery(value);
}

function mergeActiveScopes(
  defaults: readonly MoteMemoryActiveScope[],
  requested: readonly MoteMemoryActiveScope[],
): readonly MoteMemoryActiveScope[] {
  const merged = new Map<string, MoteMemoryActiveScope>();
  for (const scope of [...defaults, ...requested]) {
    const key = scope.kind + ":" + (scope.id ?? "");
    merged.set(key, scope);
  }
  return [...merged.values()];
}

export function createMoteMcpServer(
  runtime:
    Pick<MoteLocalRuntime, "buildTurn" | "proposeMemory"> &
    Partial<
      Pick<
        MoteLocalRuntime,
        "recordContextActivity" | "recordEpisodeProjection"
      >
    >,
  allowProposals = false,
  explorer?: MoteExplorer,
  defaultActiveScopes: readonly MoteMemoryActiveScope[] = [],
  allowEpisodeProjections = false,
  historyReader?: (query: MoteHistoryQuery) => MoteHistoryResult,
): Server {
  const activitySessionId = "mcp-session:" + randomUUID();
  let activityTurn = 0;

  const server = new Server(
    {
      name: "mote",
      version: "0.1.0",
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  const availableExplorationTools = explorer === undefined
    ? []
    : [
        ...explorationTools,
        ...(explorer.hasSearchBackend ? [searchExplorationTool] : []),
      ];

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      MOTE_CONTEXT_TOOL,
      ...(historyReader === undefined ? [] : [MOTE_HISTORY_TOOL]),
      ...(allowProposals ? [PROPOSE_TOOL] : []),
      ...(allowEpisodeProjections ? [MOTE_RECORD_EPISODE_TOOL] : []),
      ...availableExplorationTools,
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = explorer &&
      availableExplorationTools.find(
        (candidate) => candidate.name === request.params.name,
      );
    if (tool && explorer) {
      try {
        const result = await callExploration(explorer, tool, request.params.arguments ?? {});
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "exploration_failed" }] };
      }
    }
    if (allowEpisodeProjections &&
        request.params.name === MOTE_RECORD_EPISODE_TOOL.name) {
      if (runtime.recordEpisodeProjection === undefined) {
        return {
          isError: true,
          content: [{ type: "text", text: "mote_episode_projection_unavailable" }],
        };
      }
      try {
        const input = parseMoteEpisodeProjectionArguments(
          request.params.arguments,
          defaultActiveScopes,
        );
        const result = runtime.recordEpisodeProjection(input);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [{
            type: "text",
            text:
              error instanceof Error
                ? error.message
                : "mote_episode_projection_failed",
          }],
        };
      }
    }
    if (historyReader !== undefined && request.params.name === MOTE_HISTORY_TOOL.name) {
      try {
        const query = parseMoteHistoryToolArguments(request.params.arguments);
        return { content: [{ type: "text", text: JSON.stringify(historyReader(query)) }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "mote_history_failed" }] };
      }
    }
    if (allowProposals && request.params.name === PROPOSE_TOOL.name) {
      const args = record(request.params.arguments);
      if (!args || Object.keys(args).length !== 1 || typeof args.text !== "string" ||
          !args.text.trim() || args.text.length > 2000) {
        return { isError: true, content: [{ type: "text", text: "mote_proposal_text_invalid" }] };
      }
      const receipt = runtime.proposeMemory(args.text);
      return { content: [{ type: "text", text: JSON.stringify(receipt) }] };
    }
    if (request.params.name !== MOTE_CONTEXT_TOOL.name) {
      return {
        isError: true,
        content: [{
          type: "text",
          text: `Unknown Mote tool: ${request.params.name}`,
        }],
      };
    }

    try {
      const input = parseMoteContextToolArguments(request.params.arguments);
      const activeScopes = mergeActiveScopes(
        defaultActiveScopes,
        input.activeScopes,
      );
      const recallPlan = input.recallPlan === undefined
        ? undefined
        : { ...input.recallPlan, activeScopes };
      const envelope = await runtime.buildTurn({
        query: input.query,
        nowIso: input.nowIso,
        activeScopes,
        activeModes: input.activeModes,
        ...(recallPlan === undefined ? {} : { recallPlan }),
      });
      activityTurn += 1;
      runtime.recordContextActivity?.({
        source: "mcp",
        conversationId: activitySessionId,
        // `context:1` is only unique inside one MCP server lifetime. Include
        // the session identity in the generic adapter key so a restart cannot
        // reuse the prior Activity ID with a new conversation payload. Trusted
        // integrations may still supply their own durable turn key later.
        externalTurnKey:
          activitySessionId + "/context:" + String(activityTurn),
        activeScopes,
        envelope,
        occurredAt: input.nowIso,
      });
      return {
        content: [{
          type: "text",
          text: JSON.stringify(envelope),
        }],
      };
    } catch (error) {
      return {
        isError: true,
        content: [{
          type: "text",
          text: error instanceof Error ? error.message : "mote_context_failed",
        }],
      };
    }
  });

  return server;
}
