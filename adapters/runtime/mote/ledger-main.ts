import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import { MoteLocalRuntime } from "./local-runtime.js";
import { createOwnerInterest } from "../../../core/domain/interest.js";
import { writeOwnerCurrentState } from "../../current/mote-current-operations.js";
import type { MoteInterestEventEnvelope } from "../../../core/domain/interest-ledger.js";
import type { MoteMemoryEventEnvelope } from "../../../core/domain/memory-ledger.js";
import type { MoteMemoryGovernanceEnvelope } from "../../../core/domain/memory-governance.js";

type Command = "memory-add" | "current-add" | "interest-add" | "inspect";

interface OwnerCliOptions {
  readonly command: Command;
  readonly memoryDbPath: string;
  readonly currentDbPath: string;
  readonly interestDbPath: string;
  readonly personaRoot: string;
  readonly agentId: string;
  readonly values: ReadonlyMap<string, readonly string[]>;
}

function usage(): string {
  return [
    "Usage:",
    "  npm run ledger -- memory-add --content <text> --title <text> [--tag <tag>] [--project <id>]",
    "  npm run ledger -- current-add --value <text> [--valid-from <iso>] [--valid-until <iso>] [--supersedes <id>]",
    "  npm run ledger -- interest-add --topic <text> [--question <text>]",
    "  npm run ledger -- inspect",
    "",
    "Shared options:",
    "  --memory-db <path>   default: .mote/memory.sqlite",
    "  --current-db <path>  default: .mote/current.sqlite",
    "  --interest-db <path> default: .mote/interests.sqlite",
    "  --persona <path>     default: personas/arti",
    "  --agent <id>         default: arti",
    "",
    "This is a local owner-authorized surface. It does not expose mutation tools to models.",
  ].join("\n");
}

function appendValue(
  values: Map<string, string[]>,
  key: string,
  value: string,
): void {
  const existing = values.get(key) ?? [];
  existing.push(value);
  values.set(key, existing);
}

function parseArgs(argv: readonly string[]): OwnerCliOptions | null {
  if (argv.includes("--help") || argv.includes("-h")) return null;
  const command = argv[0];
  if (
    command !== "memory-add" &&
    command !== "current-add" &&
    command !== "interest-add" &&
    command !== "inspect"
  ) {
    throw new Error("first argument must be memory-add, current-add, interest-add, or inspect");
  }

  let memoryDbPath = resolve(process.cwd(), ".mote", "memory.sqlite");
  let currentDbPath = resolve(process.cwd(), ".mote", "current.sqlite");
  let interestDbPath = resolve(process.cwd(), ".mote", "interests.sqlite");
  let personaRoot = resolve(process.cwd(), "personas", "arti");
  let agentId = "arti";
  const values = new Map<string, string[]>();

  const shared = new Set([
    "--memory-db",
    "--current-db",
    "--interest-db",
    "--persona",
    "--agent",
  ]);
  const commandFlags = new Set([
    "--content",
    "--title",
    "--tag",
    "--project",
    "--value",
    "--valid-from",
    "--valid-until",
    "--supersedes",
    "--topic",
    "--question",
  ]);

  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === undefined || (!shared.has(flag) && !commandFlags.has(flag))) {
      throw new Error(`unknown argument: ${String(flag)}`);
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`missing value for ${flag}`);
    }
    index += 1;

    switch (flag) {
      case "--memory-db":
        memoryDbPath = resolve(value);
        break;
      case "--current-db":
        currentDbPath = resolve(value);
        break;
      case "--interest-db":
        interestDbPath = resolve(value);
        break;
      case "--persona":
        personaRoot = resolve(value);
        break;
      case "--agent":
        agentId = value.trim();
        break;
      default:
        appendValue(values, flag, value);
    }
  }

  if (agentId.length === 0 || agentId.length > 128) {
    throw new Error("--agent must be a non-empty bounded id");
  }

  const allowedByCommand: Readonly<Record<Command, ReadonlySet<string>>> = {
    "memory-add": new Set(["--content", "--title", "--tag", "--project"]),
    "current-add": new Set([
      "--value",
      "--valid-from",
      "--valid-until",
      "--supersedes",
    ]),
    "interest-add": new Set(["--topic", "--question"]),
    inspect: new Set(),
  };
  for (const flag of values.keys()) {
    if (!allowedByCommand[command].has(flag)) {
      throw new Error(`${flag} is not valid for ${command}`);
    }
  }

  return {
    command,
    memoryDbPath,
    currentDbPath,
    interestDbPath,
    personaRoot,
    agentId,
    values,
  };
}

function one(
  options: OwnerCliOptions,
  flag: string,
  required = false,
): string | undefined {
  const values = options.values.get(flag) ?? [];
  if (values.length > 1 && flag !== "--tag") {
    throw new Error(`${flag} may be specified only once`);
  }
  const value = values[0]?.trim();
  if (required && (value === undefined || value.length === 0)) {
    throw new Error(`${flag} is required`);
  }
  return value === undefined || value.length === 0 ? undefined : value;
}

function nowIso(): string {
  return new Date().toISOString();
}

function memoryAdd(runtime: MoteLocalRuntime, options: OwnerCliOptions): unknown {
  const content = one(options, "--content", true)!;
  const title = one(options, "--title", true)!;
  const project = one(options, "--project");
  const tags = (options.values.get("--tag") ?? [])
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);

  const memoryId = `memory-${randomUUID()}`;
  const entryId = `manual-${randomUUID()}`;
  const at = nowIso();

  const memory: MoteMemoryEventEnvelope = {
    schemaVersion: 1,
    eventId: `event-${randomUUID()}`,
    occurredAt: at,
    event: {
      type: "memory_created",
      memoryId,
      content,
      evidence: {
        kind: "owner_statement",
        source: { kind: "manual_entry", entryId },
      },
      scope: project === undefined
        ? { kind: "global" }
        : { kind: "project", id: project },
      visibility: { kind: "shared" },
    },
  };
  const governance: MoteMemoryGovernanceEnvelope[] = [
    {
      eventId: `event-${randomUUID()}`,
      occurredAt: at,
      actor: { kind: "owner" },
      event: {
        type: "attributes_set",
        memoryId,
        title,
        tags,
        importance: 2,
        contentClass: "standard",
        sourceBasis: "explicit",
      },
    },
    {
      eventId: `event-${randomUUID()}`,
      occurredAt: at,
      actor: { kind: "owner" },
      event: {
        type: "owner_confirmed",
        memoryId,
      },
    },
  ];

  const outcome = runtime.memoryStore.appendNewMemoryGuarded(
    memory,
    governance,
    at,
  );
  if (outcome.status === "rejected") {
    throw new Error(
      "memory write rejected: " +
        outcome.issues.map((issue) => issue.message).join("; "),
    );
  }
  if (outcome.status === "duplicate") {
    return {
      kind: "memory",
      id: outcome.memoryId,
      status: "duplicate",
    };
  }
  if (outcome.status === "owner_review") {
    return {
      kind: "memory",
      ids: outcome.memoryIds,
      status: "owner_review",
      reason: outcome.reason,
    };
  }
  return { kind: "memory", id: memoryId, status: "created" };
}

function currentAdd(runtime: MoteLocalRuntime, options: OwnerCliOptions): unknown {
  const value = one(options, "--value", true)!;
  const validFromRaw = one(options, "--valid-from") ?? nowIso();
  const validUntilRaw = one(options, "--valid-until");
  const supersedes = one(options, "--supersedes");

  const validFromMs = Date.parse(validFromRaw);
  if (!Number.isFinite(validFromMs)) throw new Error("--valid-from is invalid");
  const validFrom = new Date(validFromMs).toISOString();

  let validUntil: string | null = null;
  if (validUntilRaw !== undefined) {
    const ms = Date.parse(validUntilRaw);
    if (!Number.isFinite(ms)) throw new Error("--valid-until is invalid");
    validUntil = new Date(ms).toISOString();
  }

  const occurredAt = nowIso();
  const result = writeOwnerCurrentState(runtime.currentStore, {
    value,
    validFrom,
    validUntil,
    occurredAt,
    ...(supersedes === undefined ? {} : { supersedes }),
  });
  if (result.outcome.status === "rejected") {
    throw new Error(
      "current-state write rejected: " +
        result.outcome.issues.map((issue) => issue.message).join("; "),
    );
  }

  return {
    kind: "current",
    id: result.currentId,
    mode: result.mode,
    status:
      result.outcome.status === "already_appended"
        ? "already_created"
        : "created",
  };
}

function interestAdd(runtime: MoteLocalRuntime, options: OwnerCliOptions): unknown {
  if (runtime.interestStore === null) {
    throw new Error("interest store is unavailable");
  }
  const topic = one(options, "--topic", true)!;
  const question = one(options, "--question");
  const interest = createOwnerInterest(topic, question);

  const event: MoteInterestEventEnvelope = {
    schemaVersion: 1,
    eventId: `event-${randomUUID()}`,
    occurredAt: nowIso(),
    event: {
      type: "interest_created",
      interestId: interest.id,
      topic: interest.topic,
      origin: interest.origin,
      ...(interest.nextQuestion === undefined
        ? {}
        : { nextQuestion: interest.nextQuestion }),
    },
  };

  const outcome = runtime.interestStore.append([event]);
  if (outcome.status === "rejected") {
    throw new Error(
      "interest write rejected: " +
        outcome.issues.map((issue) => issue.message).join("; "),
    );
  }
  return { kind: "interest", id: interest.id, status: "created" };
}

function inspect(runtime: MoteLocalRuntime): unknown {
  return {
    memory: runtime.memoryStore.read(),
    current: runtime.currentStore.readAll(),
    interests: runtime.interestStore?.read() ?? {
      interests: [],
      notes: [],
    },
  };
}

async function main(): Promise<void> {
  let options: OwnerCliOptions | null;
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

  const runtime = new MoteLocalRuntime({
    memoryDbPath: options.memoryDbPath,
    currentDbPath: options.currentDbPath,
    interestDbPath: options.interestDbPath,
    personaRoot: options.personaRoot,
    agentId: options.agentId,
  });

  try {
    const result =
      options.command === "memory-add"
        ? memoryAdd(runtime, options)
        : options.command === "current-add"
          ? currentAdd(runtime, options)
          : options.command === "interest-add"
            ? interestAdd(runtime, options)
            : inspect(runtime);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } finally {
    runtime.close();
  }
}

await main();
