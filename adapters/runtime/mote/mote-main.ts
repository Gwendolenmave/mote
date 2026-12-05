import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createMoteVaultBackup, restoreMoteVaultBackup } from "../../backup/mote-vault.js";
import { SqliteMoteLearningAuthorityStore } from "../../learning/sqlite-learning-db.js";
import { MoteFileDeliveryPort } from "../../delivery/file-delivery-port.js";
import { OpenAICompatibleDecisionProvider } from "../../scheduler/openai-compatible-decision.js";
import { MoteRuntimeHost, type MoteRuntimeAutonomy } from "./runtime-host.js";

interface MoteProviderRoute {
  readonly endpoint: string | null;
  readonly model: string | null;
  readonly apiKeyEnv: string;
}

interface MoteProductConfig {
  readonly schemaVersion: 3;
  readonly vaultPath: string;
  readonly agentId: string;
  readonly personaRoot: string | null;
  readonly providers: {
    readonly shared: MoteProviderRoute;
    readonly memory: MoteProviderRoute;
    readonly episode: MoteProviderRoute;
    readonly agora: MoteProviderRoute;
    readonly generalWake: MoteProviderRoute;
    readonly journal: MoteProviderRoute;
    readonly continuity: MoteProviderRoute;
    readonly learning: MoteProviderRoute;
  };
  readonly autonomy: MoteRuntimeAutonomy;
  readonly discovery: { readonly searxngEndpoint: string | null };
  readonly journal: { readonly timezone: string };
  readonly delivery: { readonly kind: "file"; readonly path: string };
  readonly clients: Readonly<Record<string, { readonly capabilities: readonly string[]; readonly createdAt: string }>>;
}

const DEFAULT_CAPABILITIES = ["context", "trusted_turn_ingestion"] as const;

function defaultVault(): string {
  if (process.env.MOTE_VAULT?.trim()) return resolve(process.env.MOTE_VAULT);
  if (platform() === "win32" && process.env.LOCALAPPDATA?.trim()) return join(process.env.LOCALAPPDATA, "Mote", "vault");
  return join(process.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share"), "mote", "vault");
}

function defaultConfig(vaultPath: string): MoteProductConfig {
  const route = { endpoint: null, model: null, apiKeyEnv: "MOTE_RUNTIME_API_KEY" } as const;
  return {
    schemaVersion: 3,
    vaultPath,
    agentId: "arti",
    personaRoot: null,
    providers: {
      shared: route,
      memory: { ...route, apiKeyEnv: "MOTE_MEMORY_API_KEY" },
      episode: { ...route, apiKeyEnv: "MOTE_EPISODE_API_KEY" },
      agora: { ...route, apiKeyEnv: "MOTE_SCHEDULER_API_KEY" },
      generalWake: { ...route, apiKeyEnv: "MOTE_GENERAL_WAKE_API_KEY" },
      journal: { ...route, apiKeyEnv: "MOTE_JOURNAL_API_KEY" },
      continuity: { ...route, apiKeyEnv: "MOTE_CONTINUITY_API_KEY" },
      learning: { ...route, apiKeyEnv: "MOTE_LEARNING_API_KEY" },
    },
    autonomy: { memory: true, episode: true, agora: false, generalWake: false, delivery: false, journal: true, continuity: true, learning: false },
    discovery: { searxngEndpoint: null },
    journal: { timezone: "UTC" },
    delivery: { kind: "file", path: join(vaultPath, "delivery.outbox.jsonl") },
    clients: {},
  };
}

function defaultPersonaRoot(entryPath: string): string {
  const fromWorkingDirectory = resolve(process.cwd(), "personas", "arti");
  if (existsSync(fromWorkingDirectory)) return fromWorkingDirectory;
  const entryDirectory = dirname(entryPath);
  for (const levels of [3, 4]) {
    const candidate = resolve(entryDirectory, ...Array.from({ length: levels }, () => ".."), "personas", "arti");
    if (existsSync(candidate)) return candidate;
  }
  return fromWorkingDirectory;
}

function configPath(vault: string): string { return join(vault, "mote.config.json"); }
function pidPath(vault: string): string { return join(vault, "mote-runtime.pid"); }
function runtimeLockPath(vault: string): string { return join(vault, "mote-runtime.lock"); }

type RuntimeLockInspection =
  | { readonly state: "free" }
  | { readonly state: "live"; readonly pid: number }
  | { readonly state: "stale"; readonly pid: number | null };

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function inspectRuntimeLock(vault: string): RuntimeLockInspection {
  const path = runtimeLockPath(vault);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return existsSync(path) ? { state: "stale", pid: null } : { state: "free" };
  }
  const pid = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) &&
    Number.isSafeInteger((parsed as Record<string, unknown>)["pid"])
    ? Number((parsed as Record<string, unknown>)["pid"])
    : null;
  if (pid !== null && pid > 0 && isProcessAlive(pid)) return { state: "live", pid };
  return { state: "stale", pid };
}

function acquireRuntimeLock(vault: string): { readonly path: string; readonly pid: number } {
  const path = runtimeLockPath(vault);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = openSync(path, "wx");
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }), null, "utf8");
      } finally {
        closeSync(fd);
      }
      return { path, pid: process.pid };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const inspection = inspectRuntimeLock(vault);
      if (inspection.state === "live") {
        throw new Error("mote_runtime_lock_held:" + String(inspection.pid));
      }
      if (inspection.state === "stale") {
        try {
          renameSync(path, path + ".stale-" + String(Date.now()));
        } catch {
          // Another starter may have won the stale-takeover race. Re-inspect.
        }
      }
    }
  }
  throw new Error("mote_runtime_lock_acquire_failed");
}

function releaseRuntimeLock(lock: { readonly path: string; readonly pid: number }): void {
  try {
    const parsed = JSON.parse(readFileSync(lock.path, "utf8")) as Record<string, unknown>;
    if (parsed["pid"] === lock.pid) unlinkSync(lock.path);
  } catch {
    // Missing/replaced lock is never deleted blindly.
  }
}

function removeOwnedPidFile(vault: string, pid: number): void {
  const path = pidPath(vault);
  try {
    if (readFileSync(path, "utf8").trim() === String(pid)) unlinkSync(path);
  } catch {
    // Missing/replaced pidfile is not ours to remove.
  }
}

async function waitForProcessExit(pid: number, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) return true;
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  return !isProcessAlive(pid);
}

function removeStoppedRuntimeState(vault: string, pid: number): void {
  const lock = inspectRuntimeLock(vault);
  if (lock.state === "stale" && lock.pid === pid) {
    try {
      const parsed = JSON.parse(readFileSync(runtimeLockPath(vault), "utf8")) as Record<string, unknown>;
      if (parsed["pid"] === pid) unlinkSync(runtimeLockPath(vault));
    } catch {
      // A replacement lock is never removed blindly.
    }
  }
  removeOwnedPidFile(vault, pid);
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function route(value: unknown, fallbackApiKeyEnv: string): MoteProviderRoute {
  const source = object(value);
  return {
    endpoint: typeof source["endpoint"] === "string" ? source["endpoint"] : null,
    model: typeof source["model"] === "string" ? source["model"] : null,
    apiKeyEnv: typeof source["apiKeyEnv"] === "string" && source["apiKeyEnv"].length > 0 ? source["apiKeyEnv"] : fallbackApiKeyEnv,
  };
}

function booleanField(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function migrateConfig(vault: string, parsed: Record<string, unknown>): MoteProductConfig {
  const providers = object(parsed["providers"]);
  const shared = route(providers["shared"], "MOTE_RUNTIME_API_KEY");
  const autonomy = object(parsed["autonomy"]);
  const discovery = object(parsed["discovery"]);
  const delivery = object(parsed["delivery"]);
  const clients = object(parsed["clients"]) as Readonly<Record<string, { readonly capabilities: readonly string[]; readonly createdAt: string }>>;
  const migrated: MoteProductConfig = {
    schemaVersion: 3,
    vaultPath: vault,
    agentId: typeof parsed["agentId"] === "string" ? parsed["agentId"] : "arti",
    personaRoot: typeof parsed["personaRoot"] === "string" ? parsed["personaRoot"] : null,
    providers: {
      shared,
      memory: route(providers["memory"], "MOTE_MEMORY_API_KEY"),
      episode: route(providers["episode"], "MOTE_EPISODE_API_KEY"),
      agora: route(providers["agora"], "MOTE_SCHEDULER_API_KEY"),
      generalWake: route(providers["generalWake"], "MOTE_GENERAL_WAKE_API_KEY"),
      journal: route(providers["journal"], "MOTE_JOURNAL_API_KEY"),
      continuity: route(providers["continuity"], "MOTE_CONTINUITY_API_KEY"),
      learning: route(providers["learning"], "MOTE_LEARNING_API_KEY"),
    },
    autonomy: {
      memory: booleanField(autonomy["memory"], true),
      episode: booleanField(autonomy["episode"], true),
      agora: booleanField(autonomy["agora"], false),
      generalWake: booleanField(autonomy["generalWake"], false),
      delivery: booleanField(autonomy["delivery"], false),
      journal: booleanField(autonomy["journal"], true),
      continuity: booleanField(autonomy["continuity"], true),
      learning: booleanField(autonomy["learning"], false),
    },
    discovery: {
      searxngEndpoint: typeof discovery["searxngEndpoint"] === "string" ? discovery["searxngEndpoint"] : null,
    },
    journal: {
      timezone: typeof object(parsed["journal"])["timezone"] === "string" && String(object(parsed["journal"])["timezone"]).length > 0
        ? String(object(parsed["journal"])["timezone"])
        : "UTC",
    },
    delivery: {
      kind: "file",
      path: typeof delivery["path"] === "string" && delivery["path"].length > 0
        ? resolve(delivery["path"])
        : join(vault, "delivery.outbox.jsonl"),
    },
    clients,
  };
  return migrated;
}

function readConfig(vaultOverride?: string): MoteProductConfig {
  const vault = resolve(vaultOverride ?? defaultVault());
  const path = configPath(vault);
  if (!existsSync(path)) throw new Error("mote_not_initialized:" + path);
  const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  if (
    parsed["schemaVersion"] !== 1 &&
    parsed["schemaVersion"] !== 2 &&
    parsed["schemaVersion"] !== 3
  ) throw new Error("mote_config_invalid");
  if (parsed["vaultPath"] !== vault) throw new Error("mote_config_invalid");
  const migrated = migrateConfig(vault, parsed);
  const rawProviders = object(parsed["providers"]);
  const rawAutonomy = object(parsed["autonomy"]);
  const needsUpgrade = parsed["schemaVersion"] !== 3 ||
    rawProviders["journal"] === undefined ||
    rawProviders["continuity"] === undefined ||
    rawProviders["learning"] === undefined ||
    rawAutonomy["journal"] === undefined ||
    rawAutonomy["continuity"] === undefined ||
    rawAutonomy["learning"] === undefined ||
    parsed["journal"] === undefined;
  if (needsUpgrade) writeFileSync(path, JSON.stringify(migrated, null, 2) + "\n", "utf8");
  return migrated;
}

function provider(routeConfig: MoteProviderRoute, shared: MoteProviderRoute): OpenAICompatibleDecisionProvider | undefined {
  const endpoint = routeConfig.endpoint ?? shared.endpoint;
  const model = routeConfig.model ?? shared.model;
  if (endpoint === null && model === null) return undefined;
  if (endpoint === null || model === null) throw new Error("mote_provider_route_incomplete");
  return new OpenAICompatibleDecisionProvider({ endpoint, model, apiKey: process.env[routeConfig.apiKeyEnv || shared.apiKeyEnv] });
}

function hostFor(config: MoteProductConfig): MoteRuntimeHost {
  const shared = config.providers.shared;
  return new MoteRuntimeHost({
    vaultPath: config.vaultPath,
    personaRoot: config.personaRoot ?? defaultPersonaRoot(process.argv[1] ?? process.cwd()),
    agentId: config.agentId,
    autonomy: config.autonomy,
    ...(config.autonomy.memory ? { memoryDecision: provider(config.providers.memory, shared) } : {}),
    ...(config.autonomy.episode ? { episodeDecision: provider(config.providers.episode, shared) } : {}),
    ...(config.autonomy.agora ? { agoraDecision: provider(config.providers.agora, shared) } : {}),
    ...(config.autonomy.generalWake ? { generalWakeDecision: provider(config.providers.generalWake, shared) } : {}),
    ...(config.autonomy.journal ? { journalDecision: provider(config.providers.journal, shared) } : {}),
    ...(config.autonomy.continuity ? { continuityDecision: provider(config.providers.continuity, shared) } : {}),
    ...(config.autonomy.learning ? { learningDecision: provider(config.providers.learning, shared) } : {}),
    ...(config.autonomy.delivery ? { deliveryPort: new MoteFileDeliveryPort(config.delivery.path) } : {}),
    ...(config.autonomy.agora && config.discovery.searxngEndpoint !== null ? { searxngEndpoint: config.discovery.searxngEndpoint } : {}),
    journalTimezone: config.journal.timezone,
  });
}

function usage(): string {
  return [
    "Usage:",
    "  mote init [--vault PATH]",
    "  mote status [--vault PATH]",
    "  mote start [--vault PATH]",
    "  mote stop [--vault PATH]",
    "  mote doctor [--vault PATH]",
    "  mote client add CLIENT_ID [--context-only] [--vault PATH]",
    "  mote backup --to PATH [--vault PATH]",
    "  mote restore --from PATH --to PATH",
  ].join("\n");
}

function flag(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error("missing value for " + name);
  return value;
}

function sqliteStatus(vault: string, file: string): Record<string, unknown> {
  const path = join(vault, file);
  if (!existsSync(path)) return { status: "missing" };
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    const check = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    db.close();
    return { status: check.integrity_check === "ok" ? "ok" : "failed", integrity: check.integrity_check };
  } catch (error) {
    return { status: "failed", error: error instanceof Error ? error.message : String(error) };
  }
}

function learningStatus(vault: string): Record<string, unknown> {
  const path = join(vault, "learning.sqlite");
  if (!existsSync(path)) return { status: "missing" };
  try {
    const store = new SqliteMoteLearningAuthorityStore(path, { readOnly: true });
    try {
      return {
        status: "ok",
        schemaVersion: store.schemaVersion,
        authoritySha256: store.authorityDigest(),
      };
    } finally {
      store.close();
    }
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function providerStatus(routeConfig: MoteProviderRoute, shared: MoteProviderRoute, enabled: boolean): Record<string, unknown> {
  const endpoint = routeConfig.endpoint ?? shared.endpoint;
  const model = routeConfig.model ?? shared.model;
  const apiKeyEnv = routeConfig.apiKeyEnv || shared.apiKeyEnv;
  const configured = endpoint !== null && model !== null;
  return {
    status: !enabled ? "disabled" : !configured ? "unconfigured" : process.env[apiKeyEnv] ? "ready" : "degraded",
    endpointConfigured: endpoint !== null,
    modelConfigured: model !== null,
    apiKeyEnv,
    apiKeyConfigured: Boolean(process.env[apiKeyEnv]),
  };
}

function doctor(config: MoteProductConfig): Record<string, unknown> {
  const vault = config.vaultPath;
  const files = [
    "memory.sqlite",
    "current.sqlite",
    "interests.sqlite",
    "projects.sqlite",
    "episodes.sqlite",
    "continuity.sqlite",
    "evidence.sqlite",
    "memory-maintenance.sqlite",
    "episode-production.sqlite",
    "general-wake.sqlite",
    "delivery.sqlite",
    "journal-production.sqlite",
    "learning.sqlite",
  ];
  const lanes: Record<string, unknown> = {};
  for (const file of files) {
    lanes[file] = file === "learning.sqlite"
      ? learningStatus(vault)
      : sqliteStatus(vault, file);
  }
  const shared = config.providers.shared;
  const providers = {
    memory: providerStatus(config.providers.memory, shared, config.autonomy.memory),
    episode: providerStatus(config.providers.episode, shared, config.autonomy.episode),
    agora: providerStatus(config.providers.agora, shared, config.autonomy.agora),
    generalWake: providerStatus(config.providers.generalWake, shared, config.autonomy.generalWake),
    journal: providerStatus(config.providers.journal, shared, config.autonomy.journal ?? true),
    continuity: providerStatus(config.providers.continuity, shared, config.autonomy.continuity ?? true),
    learning: providerStatus(config.providers.learning, shared, config.autonomy.learning ?? false),
  };
  const clients = Object.fromEntries(Object.entries(config.clients).map(([id, client]) => [id, {
    capabilities: client.capabilities,
    trustedTurnIngestion: client.capabilities.includes("trusted_turn_ingestion"),
  }]));
  const semantic = ["memory.sqlite", "current.sqlite", "interests.sqlite", "projects.sqlite", "episodes.sqlite", "continuity.sqlite", "evidence.sqlite"];
  return {
    vault,
    schemaVersion: config.schemaVersion,
    lanes,
    providers,
    clients,
    autonomy: config.autonomy,
    discovery: { searxngConfigured: config.discovery.searxngEndpoint !== null },
    delivery: { kind: config.delivery.kind, pathConfigured: config.delivery.path.length > 0, enabled: config.autonomy.delivery },
    backup: {
      vaultExists: existsSync(vault),
      semanticAuthoritiesPresent: semantic.every((file) => (lanes[file] as { status?: string })?.status === "ok"),
      learningAuthorityPresent: (lanes["learning.sqlite"] as { status?: string })?.status === "ok",
    },
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];
  if (command === undefined || command === "--help" || command === "-h") { console.log(usage()); return; }
  const vault = resolve(flag(args, "--vault") ?? defaultVault());
  if (command === "init") {
    mkdirSync(vault, { recursive: true });
    const path = configPath(vault);
    if (!existsSync(path)) writeFileSync(path, JSON.stringify(defaultConfig(vault), null, 2) + "\n", "utf8");
    console.log(JSON.stringify({ command, vault, config: path, status: existsSync(path) ? "ready" : "failed" }, null, 2));
    return;
  }
  if (command === "restore") {
    const source = flag(args, "--from");
    const destination = flag(args, "--to");
    if (source === undefined || destination === undefined) throw new Error(usage());
    console.log(JSON.stringify(restoreMoteVaultBackup({ backupPath: resolve(source), destinationPath: resolve(destination) }), null, 2));
    return;
  }
  const config = readConfig(vault);
  if (command === "status") {
    const host = hostFor(config); await host.start();
    const lock = inspectRuntimeLock(vault);
    console.log(JSON.stringify({
      config: { vaultPath: config.vaultPath, agentId: config.agentId, autonomy: config.autonomy },
      runtime: host.status(),
      pid: lock.state === "live" ? String(lock.pid) : null,
      runtimeLock: lock,
    }, null, 2));
    await host.stop(); return;
  }
  if (command === "doctor") { console.log(JSON.stringify(doctor(config), null, 2)); return; }
  if (command === "client") {
    if (args[1] !== "add") throw new Error(usage());
    const clientId = args[2];
    if (clientId === undefined || !/^[A-Za-z0-9_.-]{1,128}$/u.test(clientId)) throw new Error("invalid client id");
    const contextOnly = args.includes("--context-only");
    const capabilities = contextOnly ? ["context"] : [...DEFAULT_CAPABILITIES];
    const server = resolve(dirname(process.argv[1] ?? process.cwd()), "mcp-main.js");
    const bridge = resolve(dirname(process.argv[1] ?? process.cwd()), "trusted-bridge-main.js");
    const persona = config.personaRoot ?? defaultPersonaRoot(server);
    const clients = { ...config.clients, [clientId]: { capabilities, createdAt: new Date().toISOString() } };
    writeFileSync(configPath(vault), JSON.stringify({ ...config, clients }, null, 2) + "\n", "utf8");
    console.log(JSON.stringify({
      command: "client add",
      clientId,
      capabilities,
      mcpServer: {
        command: process.execPath,
        args: [server, "--persona", persona, "--memory-db", join(vault, "memory.sqlite"), "--current-db", join(vault, "current.sqlite"), "--interest-db", join(vault, "interests.sqlite"), "--episode-db", join(vault, "episodes.sqlite"), "--episode-production-db", join(vault, "episode-production.sqlite"), "--continuity-db", join(vault, "continuity.sqlite"), "--evidence-db", join(vault, "evidence.sqlite"), "--memory-maintenance-db", join(vault, "memory-maintenance.sqlite"), "--agent", config.agentId],
      },
      trustedBridge: contextOnly ? null : {
        command: process.execPath,
        args: [bridge, "--vault", vault, "--client", clientId],
        protocol: "jsonl-stdio",
        operations: ["begin_turn", "complete_turn", "revise_turn", "withdraw", "close"],
        authority: "privileged-local-host-only",
      },
    }, null, 2));
    return;
  }
  if (command === "backup") {
    const output = flag(args, "--to"); if (output === undefined) throw new Error(usage());
    console.log(JSON.stringify(createMoteVaultBackup({ vaultPath: vault, backupPath: resolve(output) }), null, 2)); return;
  }
  if (command === "start") {
    mkdirSync(vault, { recursive: true });
    const lock = acquireRuntimeLock(vault);
    try {
      writeFileSync(pidPath(vault), String(process.pid), "utf8");
      const host = hostFor(config);
      const controller = new AbortController();
      const stop = (): void => controller.abort();
      process.once("SIGINT", stop); process.once("SIGTERM", stop);
      try {
        await host.run(controller.signal);
      } finally {
        process.removeListener("SIGINT", stop);
        process.removeListener("SIGTERM", stop);
        removeOwnedPidFile(vault, process.pid);
      }
    } finally {
      releaseRuntimeLock(lock);
    }
    return;
  }
  if (command === "stop") {
    const lock = inspectRuntimeLock(vault);
    if (lock.state !== "live") throw new Error("mote_runtime_not_running");
    try {
      process.kill(lock.pid, "SIGTERM");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
    const stopped = await waitForProcessExit(lock.pid);
    if (stopped) removeStoppedRuntimeState(vault, lock.pid);
    console.log(JSON.stringify({
      command,
      pid: lock.pid,
      status: stopped ? "stopped" : "signal_sent",
    }));
    return;
  }
  throw new Error(usage());
}

try { await main(); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
