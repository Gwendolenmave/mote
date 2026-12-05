import { createInterface } from "node:readline";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  deriveMoteInteractionId,
  validateMoteContextReceipt,
  type MoteContextReceipt,
  type MoteEvidenceMessage,
  type MoteEvidenceScope,
} from "../../../core/domain/interaction-evidence.js";
import { MoteTrustedEvidenceAdapter } from "../../evidence/trusted-evidence.js";
import { MoteLocalRuntime } from "./local-runtime.js";

interface BridgeClient {
  readonly capabilities?: readonly string[];
}

interface BridgeConfig {
  readonly schemaVersion?: number;
  readonly vaultPath?: string;
  readonly agentId?: string;
  readonly personaRoot?: string | null;
  readonly clients?: Readonly<Record<string, BridgeClient>>;
}

interface BridgeRequest {
  readonly op?: unknown;
  readonly [key: string]: unknown;
}

interface BridgeOptions {
  readonly vault: string;
  readonly client: string;
}

function plain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requiredString(value: unknown, name: string, max = 512): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    throw new Error(`mote_bridge_${name}_invalid`);
  }
  return value.trim();
}

function scope(value: unknown): MoteEvidenceScope {
  if (!plain(value) || typeof value["kind"] !== "string") throw new Error("mote_bridge_scope_invalid");
  if (value["kind"] === "global") return { kind: "global" };
  if (value["kind"] === "project" || value["kind"] === "domain") {
    return { kind: value["kind"], id: requiredString(value["id"], "scope_id", 256) };
  }
  throw new Error("mote_bridge_scope_invalid");
}

function message(value: unknown, name: string): MoteEvidenceMessage {
  if (!plain(value)) throw new Error(`mote_bridge_${name}_invalid`);
  return value as MoteEvidenceMessage;
}

function receipt(value: unknown, clientId: string): MoteContextReceipt {
  const parsed = validateMoteContextReceipt(value);
  if (parsed.source !== clientId) throw new Error("mote_bridge_receipt_client_mismatch");
  return parsed;
}

function valueAfter(args: readonly string[], flag: string): string {
  const index = args.indexOf(flag);
  const value = args[index + 1];
  if (index < 0 || value === undefined || value.startsWith("--")) throw new Error(`missing ${flag}`);
  return value;
}

function parseArgs(args: readonly string[]): BridgeOptions {
  const vault = resolve(valueAfter(args, "--vault"));
  const client = requiredString(valueAfter(args, "--client"), "client", 128);
  return { vault, client };
}

function readConfig(vault: string): BridgeConfig {
  const path = join(vault, "mote.config.json");
  if (!existsSync(path)) throw new Error("mote_not_initialized:" + path);
  const config = JSON.parse(readFileSync(path, "utf8")) as BridgeConfig;
  if (
    (config.schemaVersion !== 1 &&
      config.schemaVersion !== 2 &&
      config.schemaVersion !== 3) ||
    config.vaultPath !== vault
  ) throw new Error("mote_config_invalid");
  return config;
}

function personaRoot(config: BridgeConfig): string {
  if (typeof config.personaRoot === "string" && config.personaRoot.trim().length > 0) {
    return resolve(config.personaRoot);
  }
  const entry = dirname(process.argv[1] ?? process.cwd());
  for (const levels of [3, 4]) {
    const candidate = resolve(entry, ...Array.from({ length: levels }, () => ".."), "personas", "arti");
    if (existsSync(candidate)) return candidate;
  }
  return resolve(process.cwd(), "personas", "arti");
}

function runtimeFor(vault: string, config: BridgeConfig): MoteLocalRuntime {
  return new MoteLocalRuntime({
    memoryDbPath: join(vault, "memory.sqlite"),
    currentDbPath: join(vault, "current.sqlite"),
    interestDbPath: join(vault, "interests.sqlite"),
    episodeDbPath: join(vault, "episodes.sqlite"),
    episodeProductionDbPath: join(vault, "episode-production.sqlite"),
    continuityDbPath: join(vault, "continuity.sqlite"),
    evidenceDbPath: join(vault, "evidence.sqlite"),
    memoryMaintenanceDbPath: join(vault, "memory-maintenance.sqlite"),
    personaRoot: personaRoot(config),
    agentId: config.agentId ?? "arti",
  });
}

function write(value: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(value) + "\n");
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const config = readConfig(options.vault);
  const client = config.clients?.[options.client];
  if (client === undefined || !client.capabilities?.includes("trusted_turn_ingestion")) {
    throw new Error("mote_bridge_client_not_trusted");
  }

  const runtime = runtimeFor(options.vault, config);
  const evidence = runtime.evidenceStore;
  if (evidence === null) {
    runtime.close();
    throw new Error("mote_bridge_evidence_unavailable");
  }
  const adapter = new MoteTrustedEvidenceAdapter(runtime, evidence);
  const lineReader = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let closing = false;

  const handle = async (raw: string): Promise<void> => {
    if (raw.trim().length === 0 || closing) return;
    let request: BridgeRequest;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!plain(parsed)) throw new Error("mote_bridge_request_invalid");
      request = parsed;
      const op = requiredString(request.op, "operation", 64);
      if (op === "begin_turn") {
        const result = await adapter.beginTurn({
          source: options.client,
          conversationId: requiredString(request.conversationId, "conversation", 512),
          turnId: requiredString(request.turnId, "turn", 512),
          query: requiredString(request.query, "query", 4_000),
          requestedAt: requiredString(request.requestedAt, "requested_at", 64),
          scope: scope(request.scope),
        });
        write({ ok: true, op, envelope: result.envelope, receipt: result.receipt });
        return;
      }
      if (op === "complete_turn" || op === "revise_turn") {
        const currentReceipt = receipt(request.receipt, options.client);
        const input = {
          receipt: currentReceipt,
          userMessage: message(request.userMessage, "user_message"),
          assistantMessage: message(request.assistantMessage, "assistant_message"),
          sourceRevision: requiredString(request.sourceRevision, "source_revision"),
          occurredAt: requiredString(request.occurredAt, "occurred_at", 64),
        };
        const outcome = op === "complete_turn"
          ? adapter.completeTurn(input)
          : adapter.reviseTurn({
              ...input,
              reason: request.reason === "owner_correction" ? "owner_correction" : "source_correction",
            });
        if (outcome.status === "rejected") {
          write({ ok: false, op, error: outcome.issues.map((issue) => issue.message).join(";") });
          return;
        }
        write({
          ok: true,
          op,
          status: outcome.status,
          interactionId: deriveMoteInteractionId({
            source: currentReceipt.source,
            conversationId: currentReceipt.conversationId,
            turnId: currentReceipt.turnId,
          }),
        });
        return;
      }
      if (op === "withdraw") {
        const interactionId = requiredString(request.interactionId, "interaction", 512);
        const existing = evidence.readInteraction(interactionId);
        if (existing === null || existing.snapshot.identity.source !== options.client) {
          throw new Error("mote_bridge_interaction_not_owned");
        }
        const outcome = adapter.withdraw(
          interactionId,
          requiredString(request.reason, "reason", 512),
          requiredString(request.occurredAt, "occurred_at", 64),
        );
        if (outcome.status === "rejected") {
          write({ ok: false, op, error: outcome.issues.map((issue) => issue.message).join(";") });
          return;
        }
        write({ ok: true, op, status: outcome.status, interactionId });
        return;
      }
      if (op === "close") {
        closing = true;
        write({ ok: true, op, status: "closing" });
        lineReader.close();
        return;
      }
      throw new Error("mote_bridge_operation_unknown");
    } catch (error) {
      write({ ok: false, op: plain(request!) && typeof request!.op === "string" ? request!.op : null, error: error instanceof Error ? error.message : String(error) });
    }
  };

  let queue = Promise.resolve();
  lineReader.on("line", (line) => {
    queue = queue.then(() => handle(line));
  });
  await new Promise<void>((resolveClose) => lineReader.once("close", resolveClose));
  await queue;
  runtime.close();
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
