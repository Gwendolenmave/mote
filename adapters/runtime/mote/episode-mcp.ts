import { createHash } from "node:crypto";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

import type {
  MoteEpisodeClaim,
  MoteEpisodeScope,
} from "../../../core/domain/episode.js";
import type { MoteMemoryActiveScope } from "../../../core/domain/memory-ledger.js";

export const MOTE_EPISODE_PROJECTION_INSTRUCTION =
  "Record one chronological Episode projection only from source identifiers and a SHA-256 that correspond to conversation evidence actually available to this client. Claims must cite messageIds from that source span. This creates projection authority, not owner Memory authority.";

export const MOTE_EPISODE_PROJECTION_PROMPT_SHA256 = createHash("sha256")
  .update(MOTE_EPISODE_PROJECTION_INSTRUCTION, "utf8")
  .digest("hex");

export const MOTE_RECORD_EPISODE_TOOL: Tool = {
  name: "mote_record_episode",
  description: MOTE_EPISODE_PROJECTION_INSTRUCTION,
  inputSchema: {
    type: "object",
    properties: {
      source: {
        type: "object",
        properties: {
          conversationId: { type: "string", minLength: 1, maxLength: 512 },
          firstTurnId: { type: "string", minLength: 1, maxLength: 512 },
          lastTurnId: { type: "string", minLength: 1, maxLength: 512 },
          messageIds: {
            type: "array",
            minItems: 1,
            maxItems: 512,
            items: { type: "string", minLength: 1, maxLength: 512 },
          },
          sourceHash: {
            type: "string",
            pattern: "^[a-f0-9]{64}$",
          },
        },
        required: [
          "conversationId",
          "firstTurnId",
          "lastTurnId",
          "messageIds",
          "sourceHash",
        ],
        additionalProperties: false,
      },
      title: { type: "string", minLength: 1, maxLength: 200 },
      summary: { type: "string", minLength: 1, maxLength: 8000 },
      claims: {
        type: "array",
        maxItems: 64,
        items: {
          type: "object",
          properties: {
            text: { type: "string", minLength: 1, maxLength: 2000 },
            evidenceRefs: {
              type: "array",
              minItems: 1,
              maxItems: 64,
              items: { type: "string", minLength: 1, maxLength: 1024 },
            },
          },
          required: ["text", "evidenceRefs"],
          additionalProperties: false,
        },
      },
      startedAt: { type: "string" },
      endedAt: { type: "string" },
      scope: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: ["global", "project", "domain"],
          },
          id: { type: "string", minLength: 1, maxLength: 256 },
        },
        required: ["kind"],
        additionalProperties: false,
      },
    },
    required: [
      "source",
      "title",
      "summary",
      "claims",
      "startedAt",
      "endedAt",
    ],
    additionalProperties: false,
  },
};

export interface ParsedMoteEpisodeProjection {
  readonly occurredAt: string;
  readonly conversationId: string;
  readonly firstTurnId: string;
  readonly lastTurnId: string;
  readonly messageIds: readonly string[];
  readonly sourceHash: string;
  readonly title: string;
  readonly summary: string;
  readonly claims: readonly MoteEpisodeClaim[];
  readonly startedAt: string;
  readonly endedAt: string;
  readonly scope: MoteEpisodeScope;
  readonly promptSha256: string;
}

function object(value: unknown, code: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(code);
  }
  return value as Record<string, unknown>;
}

function exact(
  value: Record<string, unknown>,
  allowed: readonly string[],
  code: string,
): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error(code);
  }
}

function text(
  value: unknown,
  max: number,
  code: string,
): string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    Array.from(value.trim()).length > max
  ) {
    throw new Error(code);
  }
  return value.trim();
}

function instant(value: unknown, code: string): string {
  const raw = text(value, 64, code);
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new Error(code);
  return new Date(ms).toISOString();
}

function scope(
  raw: unknown,
  defaults: readonly MoteMemoryActiveScope[],
): MoteEpisodeScope {
  if (raw === undefined) {
    return defaults.length === 1
      ? structuredClone(defaults[0]!)
      : { kind: "global" };
  }
  const value = object(raw, "mote_episode_projection_scope_invalid");
  exact(value, ["kind", "id"], "mote_episode_projection_scope_invalid");
  const kind = value["kind"];
  if (kind === "global") {
    if (value["id"] !== undefined) {
      throw new Error("mote_episode_projection_scope_invalid");
    }
    return { kind: "global" };
  }
  if (kind !== "project" && kind !== "domain") {
    throw new Error("mote_episode_projection_scope_invalid");
  }
  const id = text(value["id"], 256, "mote_episode_projection_scope_invalid");
  if (
    defaults.length > 0 &&
    !defaults.some((candidate) =>
      candidate.kind === kind && candidate.id === id
    )
  ) {
    throw new Error("mote_episode_projection_scope_outside_client");
  }
  return { kind, id };
}

export function parseMoteEpisodeProjectionArguments(
  raw: unknown,
  defaults: readonly MoteMemoryActiveScope[] = [],
  clock: () => Date = () => new Date(),
): ParsedMoteEpisodeProjection {
  const value = object(raw, "mote_episode_projection_arguments_invalid");
  exact(
    value,
    [
      "source",
      "title",
      "summary",
      "claims",
      "startedAt",
      "endedAt",
      "scope",
    ],
    "mote_episode_projection_arguments_unknown_field",
  );
  const source = object(
    value["source"],
    "mote_episode_projection_source_invalid",
  );
  exact(
    source,
    [
      "conversationId",
      "firstTurnId",
      "lastTurnId",
      "messageIds",
      "sourceHash",
    ],
    "mote_episode_projection_source_invalid",
  );
  if (
    !Array.isArray(source["messageIds"]) ||
    source["messageIds"].length < 1 ||
    source["messageIds"].length > 512
  ) {
    throw new Error("mote_episode_projection_messages_invalid");
  }
  const messageIds = source["messageIds"].map((id) =>
    text(id, 512, "mote_episode_projection_messages_invalid")
  );
  if (new Set(messageIds).size !== messageIds.length) {
    throw new Error("mote_episode_projection_messages_invalid");
  }
  const sourceHash = text(
    source["sourceHash"],
    64,
    "mote_episode_projection_source_hash_invalid",
  );
  if (!/^[a-f0-9]{64}$/u.test(sourceHash)) {
    throw new Error("mote_episode_projection_source_hash_invalid");
  }

  if (!Array.isArray(value["claims"]) || value["claims"].length > 64) {
    throw new Error("mote_episode_projection_claims_invalid");
  }
  const claims = value["claims"].map((rawClaim) => {
    const claim = object(
      rawClaim,
      "mote_episode_projection_claim_invalid",
    );
    exact(
      claim,
      ["text", "evidenceRefs"],
      "mote_episode_projection_claim_invalid",
    );
    if (
      !Array.isArray(claim["evidenceRefs"]) ||
      claim["evidenceRefs"].length < 1 ||
      claim["evidenceRefs"].length > 64
    ) {
      throw new Error("mote_episode_projection_claim_invalid");
    }
    return {
      text: text(
        claim["text"],
        2000,
        "mote_episode_projection_claim_invalid",
      ),
      evidenceRefs: claim["evidenceRefs"].map((ref) =>
        text(ref, 1024, "mote_episode_projection_claim_invalid")
      ),
    };
  });

  const now = clock();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("mote_episode_projection_clock_invalid");
  }

  return {
    occurredAt: now.toISOString(),
    conversationId: text(
      source["conversationId"],
      512,
      "mote_episode_projection_source_invalid",
    ),
    firstTurnId: text(
      source["firstTurnId"],
      512,
      "mote_episode_projection_source_invalid",
    ),
    lastTurnId: text(
      source["lastTurnId"],
      512,
      "mote_episode_projection_source_invalid",
    ),
    messageIds,
    sourceHash,
    title: text(
      value["title"],
      200,
      "mote_episode_projection_title_invalid",
    ),
    summary: text(
      value["summary"],
      8000,
      "mote_episode_projection_summary_invalid",
    ),
    claims,
    startedAt: instant(
      value["startedAt"],
      "mote_episode_projection_started_at_invalid",
    ),
    endedAt: instant(
      value["endedAt"],
      "mote_episode_projection_ended_at_invalid",
    ),
    scope: scope(value["scope"], defaults),
    promptSha256: MOTE_EPISODE_PROJECTION_PROMPT_SHA256,
  };
}
