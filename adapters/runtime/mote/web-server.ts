import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type {
  IncomingMessage,
  Server as HttpServer,
  ServerResponse,
} from "node:http";
import { basename, dirname, extname, join, resolve, sep } from "node:path";

import {
  foldMoteMemoryEvents,
  type MoteMemoryEventEnvelope,
  type MoteMemoryScope,
} from "../../../core/domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../../../core/domain/memory-governance.js";
import {
  deriveMoteEpisodeId,
  type MoteEpisodeScope,
} from "../../../core/domain/episode.js";
import { createOwnerInterest } from "../../../core/domain/interest.js";
import { MoteLocalRuntime } from "./local-runtime.js";
import { SqliteMoteProjectStore } from "../../projects/sqlite/mote-project-store.js";
import { buildMoteMemoryView } from "../../../core/services/memory-view.js";
import { createMoteVaultBackup } from "../../backup/mote-vault.js";

const MAX_BODY_BYTES = 128 * 1024;
const WEB_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/favicon.svg", ["favicon.svg", "image/svg+xml"]],
] as const);

const ASSET_MIME_TYPES = new Map<string, string>([
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".woff2", "font/woff2"],
  [".json", "application/json; charset=utf-8"],
]);

function resolveSafeAsset(
  webRoot: string,
  pathname: string,
): { readonly path: string; readonly contentType: string } | null {
  if (!pathname.startsWith("/assets/") || pathname.includes("\0")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname.slice("/assets/".length));
  } catch {
    return null;
  }
  const segments = decoded.split("/").filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some((part) => part === "." || part === "..")
  ) return null;
  const assetsRoot = resolve(webRoot, "assets");
  const candidate = resolve(assetsRoot, ...segments);
  if (!candidate.startsWith(assetsRoot + sep)) return null;
  const contentType = ASSET_MIME_TYPES.get(extname(candidate).toLowerCase());
  if (
    contentType === undefined ||
    !existsSync(candidate) ||
    !statSync(candidate).isFile()
  ) return null;
  return { path: candidate, contentType };
}

type JsonObject = Record<string, unknown>;

export interface MoteWebServerOptions {
  readonly vaultPath: string;
  readonly personaRoot: string;
  readonly agentId: string;
  readonly host?: string;
  readonly port?: number;
}

export interface MoteWebServerHandle {
  readonly server: HttpServer;
  readonly host: string;
  readonly port: number;
  readonly token: string;
  close(): Promise<void>;
}

interface Resources {
  readonly runtime: MoteLocalRuntime;
  readonly projects: SqliteMoteProjectStore;
  readonly vaultPath: string;
  readonly agentId: string;
}

function object(value: unknown): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("mote_web_json_object_required");
  }
  return value as JsonObject;
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new Error(field + "_invalid");
  const result = value.trim();
  if (result.length === 0 || Array.from(result).length > max) {
    throw new Error(field + "_invalid");
  }
  return result;
}

function optionalText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null || value === "") return null;
  return text(value, field, max);
}

function isoNow(): string {
  return new Date().toISOString();
}

function scope(value: unknown): MoteMemoryScope {
  if (value === undefined || value === null || value === "") {
    return { kind: "global" };
  }
  const raw = object(value);
  const kind = raw["kind"];
  if (kind === "global") return { kind: "global" };
  if (kind === "project") {
    return { kind: "project", id: text(raw["id"], "scope_id", 256) };
  }
  if (kind === "domain") {
    return { kind: "domain", id: text(raw["id"], "scope_id", 256) };
  }
  throw new Error("scope_invalid");
}

function episodeScope(value: unknown): MoteEpisodeScope {
  const current = scope(value);
  if (current.kind === "global") return current;
  if (current.kind === "project" || current.kind === "domain") {
    return { kind: current.kind, id: current.id ?? "" };
  }
  throw new Error("episode_scope_invalid");
}

function digest(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value), "utf8")
    .digest("hex");
}

function json(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  res.end(body);
}

function htmlHeaders(contentType: string): Record<string, string> {
  return {
    "content-type": contentType,
    "cache-control": "no-store",
    "content-security-policy":
      "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "mote_web_request_failed";
}

async function readJson(req: IncomingMessage): Promise<JsonObject> {
  const length = req.headers["content-length"];
  if (length !== undefined && Number(length) > MAX_BODY_BYTES) {
    throw new Error("mote_web_body_too_large");
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_BODY_BYTES) throw new Error("mote_web_body_too_large");
    chunks.push(buffer);
  }
  if (total === 0) return {};
  return object(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

function createResources(options: MoteWebServerOptions): Resources {
  const vaultPath = resolve(options.vaultPath);
  mkdirSync(vaultPath, { recursive: true, mode: 0o700 });
  const runtime = new MoteLocalRuntime({
    memoryDbPath: join(vaultPath, "memory.sqlite"),
    currentDbPath: join(vaultPath, "current.sqlite"),
    interestDbPath: join(vaultPath, "interests.sqlite"),
    episodeDbPath: join(vaultPath, "episodes.sqlite"),
    continuityDbPath: join(vaultPath, "continuity.sqlite"),
    personaRoot: resolve(options.personaRoot),
    agentId: options.agentId,
  });
  const projects = new SqliteMoteProjectStore(join(vaultPath, "projects.sqlite"));
  return { runtime, projects, vaultPath, agentId: options.agentId };
}

function readState(resources: Resources): JsonObject {
  const now = isoNow();
  const snapshot = resources.runtime.memoryStore.read();
  const memory = buildMoteMemoryView({
    memory: foldMoteMemoryEvents(snapshot.memoryEvents),
    governance: foldMoteMemoryGovernance(snapshot.governanceEvents),
    agentId: resources.agentId,
    nowIso: now,
  });
  const interests = resources.runtime.interestStore?.readInterests() ?? [];
  const notes = resources.runtime.interestStore?.readNotes() ?? [];
  const episodes = resources.runtime.episodeStore?.readAll() ?? [];
  const activities = resources.runtime.continuityStore?.readActivityViews({
    limit: 64,
    includeHidden: true,
  }) ?? [];
  const journals = resources.runtime.continuityStore?.readLatestJournals(31) ?? [];
  let scheduler: unknown = null;
  try {
    scheduler = resources.runtime.interestStore?.readSchedulerState("agora") ?? null;
  } catch {
    scheduler = null;
  }

  return {
    asOf: now,
    counts: {
      memories: memory.records.length,
      retrievableMemories: memory.retrievable.length,
      interests: interests.filter((entry) => entry.status === "active").length,
      projects: resources.projects.readActive().length,
      episodes: episodes.filter((entry) => entry.lifecycle === "active").length,
      activities: activities.length,
      journals: journals.length,
    },
    memory: {
      records: memory.records.map((entry) => ({
        id: entry.memoryId,
        body: entry.content,
        title: entry.title,
        scope: entry.scope,
        lifecycle: entry.lifecycle,
        approvalState: entry.approvalState,
        eligible: entry.eligible,
        eligibilityReason: entry.eligibilityReason,
        sealState: entry.sealState,
        importance: entry.importance,
        tags: entry.tags,
      })),
    },
    current: resources.runtime.currentStore.readAll().map((entry) => ({
      id: entry.currentId,
      value: entry.value,
      validFrom: entry.validFrom,
      validUntil: entry.validUntil,
      lifecycle: entry.lifecycle,
      supersedes: entry.supersedes,
      activeNow: resources.runtime.currentStore.read(now)
        .some((current) => current.id === entry.currentId),
    })),
    interests: interests.map((entry) => ({ ...entry })),
    notes: notes.slice(-32),
    projects: resources.projects.readProjects().map((entry) => ({
      projectId: entry.projectId,
      name: entry.name,
      status: entry.status,
      updatedAt: entry.updatedAt,
    })),
    episodes: episodes.map((entry) => ({
      episodeId: entry.episodeId,
      title: entry.snapshot.title,
      summary: entry.snapshot.summary,
      startedAt: entry.snapshot.startedAt,
      endedAt: entry.snapshot.endedAt,
      scope: entry.snapshot.scope,
      lifecycle: entry.lifecycle,
      authority: entry.authority,
      revision: entry.snapshot.revision,
    })),
    continuity: {
      activities: activities.map((view) => ({
        activityId: view.record.identity.activityId,
        source: view.record.identity.source,
        occurredAt: view.record.occurredAt,
        kind: view.record.kind,
        scope: view.record.scope,
        note: view.record.note,
        lifecycle: view.lifecycle,
      })),
      journals,
    },
    scheduler,
  };
}

function memoryRecord(resources: Resources, memoryId: string) {
  const state = foldMoteMemoryEvents(resources.runtime.memoryStore.read().memoryEvents);
  const record = state.records.find((candidate) => candidate.memoryId === memoryId);
  if (record === undefined) throw new Error("unknown_memory");
  return record;
}

function appendMemoryAction(resources: Resources, body: JsonObject): unknown {
  const action = text(body["action"], "action", 32);
  const now = isoNow();
  if (action === "remember") {
    const content = text(body["body"], "memory_body", 2000);
    const memoryId = "mem-" + randomUUID();
    const eventId = "event-" + randomUUID();
    const creation: MoteMemoryEventEnvelope = {
      schemaVersion: 1,
      eventId,
      occurredAt: now,
      event: {
        type: "memory_created",
        memoryId,
        content,
        evidence: { kind: "owner_statement", source: { kind: "manual_entry", entryId: eventId } },
        scope: scope(body["scope"]),
        visibility: { kind: "shared" },
      },
    };
    const outcome = resources.runtime.memoryStore.appendNewMemoryGuarded(
      creation,
      [{
        eventId: "event-" + randomUUID(),
        occurredAt: now,
        actor: { kind: "owner" },
        event: { type: "owner_confirmed", memoryId },
      }],
      now,
    );
    return { ...outcome, memoryId };
  }

  const memoryId = text(body["memoryId"], "memory_id", 512);
  const record = memoryRecord(resources, memoryId);
  if (action === "confirm") {
    return resources.runtime.memoryStore.appendGovernance([{
      eventId: "event-" + randomUUID(),
      occurredAt: now,
      actor: { kind: "owner" },
      event: { type: "owner_confirmed", memoryId },
    }]);
  }
  if (action === "retire") {
    return resources.runtime.memoryStore.appendMemory([{
      schemaVersion: 1,
      eventId: "event-" + randomUUID(),
      occurredAt: now,
      event: { type: "memory_deactivated", memoryId, reason: "owner_retired" },
    }]);
  }
  if (action === "revise") {
    return resources.runtime.memoryStore.appendMemory([{
      schemaVersion: 1,
      eventId: "event-" + randomUUID(),
      occurredAt: now,
      event: {
        type: "memory_revised",
        memoryId,
        revisionId: "revision-" + randomUUID(),
        revisionKind: "correction",
        content: text(body["body"], "memory_body", 2000),
        evidence: {
          kind: "owner_statement",
          source: { kind: "manual_entry", entryId: "revision-" + randomUUID() },
        },
        scope: record.scope,
        visibility: record.visibility,
      },
    }]);
  }
  if (action === "seal" || action === "unseal") {
    return resources.runtime.memoryStore.appendGovernance([{
      eventId: "event-" + randomUUID(),
      occurredAt: now,
      actor: { kind: "owner" },
      event: { type: action === "seal" ? "sealed" : "unsealed", memoryId },
    }]);
  }
  throw new Error("memory_action_invalid");
}

function appendCurrentAction(resources: Resources, body: JsonObject): unknown {
  const action = text(body["action"], "action", 32);
  const now = isoNow();
  if (action === "add") {
    const eventId = "event-" + randomUUID();
    const validUntil = optionalText(body["validUntil"], "valid_until", 64);
    const outcome = resources.runtime.currentStore.append([{
      schemaVersion: 1,
      eventId,
      occurredAt: now,
      event: {
        type: "current_state_created",
        currentId: "current-" + randomUUID(),
        value: text(body["value"], "current_value", 4096),
        validFrom: now,
        validUntil: validUntil === null ? null : new Date(Date.parse(validUntil)).toISOString(),
        source: { kind: "manual_entry", entryId: eventId },
      },
    }]);
    return outcome;
  }
  if (action === "deactivate") {
    return resources.runtime.currentStore.append([{
      schemaVersion: 1,
      eventId: "event-" + randomUUID(),
      occurredAt: now,
      event: {
        type: "current_state_deactivated",
        currentId: text(body["currentId"], "current_id", 512),
        reason: "owner_deactivated",
      },
    }]);
  }
  throw new Error("current_action_invalid");
}

function appendProjectAction(resources: Resources, body: JsonObject): unknown {
  const action = text(body["action"], "action", 32);
  const projectId = text(body["projectId"], "project_id", 256);
  const eventId = "event-" + randomUUID();
  const event = action === "create"
    ? { type: "project_created" as const, projectId, name: text(body["name"], "project_name", 200) }
    : action === "rename"
      ? { type: "project_renamed" as const, projectId, name: text(body["name"], "project_name", 200) }
      : action === "archive"
        ? { type: "project_archived" as const, projectId }
        : action === "reopen"
          ? { type: "project_reopened" as const, projectId }
          : null;
  if (event === null) throw new Error("project_action_invalid");
  return resources.projects.append([{
    schemaVersion: 1,
    eventId,
    occurredAt: isoNow(),
    event,
  }]);
}

function appendInterestAction(resources: Resources, body: JsonObject): unknown {
  if (resources.runtime.interestStore === null) throw new Error("interest_store_unavailable");
  const action = text(body["action"], "action", 32);
  const now = isoNow();
  if (action === "follow") {
    const interest = createOwnerInterest(text(body["topic"], "topic", 300), optionalText(body["nextQuestion"], "next_question", 500) ?? undefined);
    return resources.runtime.interestStore.append([{
      schemaVersion: 1,
      eventId: "event-" + randomUUID(),
      occurredAt: now,
      event: { type: "interest_created", interestId: interest.id, topic: interest.topic, origin: interest.origin, ...(interest.nextQuestion === undefined ? {} : { nextQuestion: interest.nextQuestion }) },
    }]);
  }
  const interestId = text(body["interestId"], "interest_id", 512);
  const status = action === "pause" ? "paused" : action === "resume" ? "active" : action === "abandon" ? "abandoned" : null;
  if (status === null) throw new Error("interest_action_invalid");
  return resources.runtime.interestStore.append([{
    schemaVersion: 1,
    eventId: "event-" + randomUUID(),
    occurredAt: now,
    event: { type: "interest_status_changed", interestId, status },
  }]);
}

function appendEpisodeAction(resources: Resources, body: JsonObject): unknown {
  if (resources.runtime.episodeStore === null) throw new Error("episode_store_unavailable");
  const action = text(body["action"], "action", 32);
  if (action === "retire") {
    return resources.runtime.episodeStore.append([{
      schemaVersion: 1,
      eventId: "event-" + randomUUID(),
      occurredAt: isoNow(),
      actor: { kind: "owner" },
      event: { type: "episode_deactivated", episodeId: text(body["episodeId"], "episode_id", 512), reason: "owner_retired" },
    }]);
  }
  const now = isoNow();
  if (action === "add") {
    const title = text(body["title"], "episode_title", 300);
    const summary = text(body["summary"], "episode_summary", 4000);
    const startedAt = optionalText(body["startedAt"], "started_at", 64) ?? now;
    const endedAt = optionalText(body["endedAt"], "ended_at", 64) ?? startedAt;
    const episodeScopeValue = episodeScope(body["scope"]);
    const entryId = "manual-" + randomUUID();
    const source = { kind: "manual_entry" as const, entryId, sourceHash: digest({ title, summary, startedAt, endedAt, scope: episodeScopeValue }) };
    const claims = Array.isArray(body["claims"])
      ? body["claims"].map((claim) => ({ text: text(claim, "claim", 1000), evidenceRefs: [] as string[] }))
      : [];
    return resources.runtime.episodeStore.append([{
      schemaVersion: 1,
      eventId: "event-" + randomUUID(),
      occurredAt: now,
      actor: { kind: "owner" },
      event: {
        type: "episode_created",
        snapshot: {
          episodeId: deriveMoteEpisodeId(source),
          title,
          summary,
          claims,
          startedAt: new Date(Date.parse(startedAt)).toISOString(),
          endedAt: new Date(Date.parse(endedAt)).toISOString(),
          scope: episodeScopeValue,
          source,
          provenance: { kind: "owner_authored" },
          revision: 0,
        },
      },
    }]);
  }
  if (action === "correct") {
    const episodeId = text(body["episodeId"], "episode_id", 512);
    const current = resources.runtime.episodeStore.readAll().find((entry) => entry.episodeId === episodeId);
    if (current === undefined || current.lifecycle !== "active") throw new Error("unknown_or_inactive_episode");
    return resources.runtime.episodeStore.append([{
      schemaVersion: 1,
      eventId: "event-" + randomUUID(),
      occurredAt: now,
      actor: { kind: "owner" },
      event: {
        type: "episode_owner_corrected",
        snapshot: {
          ...current.snapshot,
          title: optionalText(body["title"], "episode_title", 300) ?? current.snapshot.title,
          summary: text(body["summary"], "episode_summary", 4000),
          provenance: { kind: "owner_authored" },
          revision: current.snapshot.revision + 1,
        },
        reason: "owner_correction",
      },
    }]);
  }
  throw new Error("episode_action_invalid");
}

function appendContinuityAction(resources: Resources, body: JsonObject): unknown {
  if (resources.runtime.continuityStore === null) throw new Error("continuity_store_unavailable");
  const action = text(body["action"], "action", 32);
  if (action !== "hide" && action !== "restore") throw new Error("continuity_action_invalid");
  const activityId = text(body["activityId"], "activity_id", 512);
  if (resources.runtime.continuityStore.readActivityLifecycle(activityId) === null) throw new Error("unknown_activity");
  return resources.runtime.continuityStore.appendActivityLifecycle([{
    schemaVersion: 1,
    eventId: "event-" + randomUUID(),
    occurredAt: isoNow(),
    actor: { kind: "owner" },
    event: {
      type: "activity_visibility_changed",
      activityId,
      hidden: action === "hide",
      operationId: "operation-" + randomUUID(),
    },
  }]);
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  resources: Resources,
  token: string,
  port: number,
  webRoot: string,
): Promise<void> {
  const requestUrl = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  const method = req.method ?? "GET";
  if (method === "GET" && requestUrl.pathname === "/api/session") {
    json(res, 200, { token, agentId: resources.agentId, localOnly: true });
    return;
  }
  if (method === "GET" && requestUrl.pathname === "/api/state") {
    json(res, 200, readState(resources));
    return;
  }
  if (method === "GET" && requestUrl.pathname === "/api/context") {
    const query = text(requestUrl.searchParams.get("query"), "query", 4000);
    const activeScopes = [
      ...requestUrl.searchParams.getAll("project").map((id) => ({ kind: "project" as const, id: text(id, "project", 256) })),
      ...requestUrl.searchParams.getAll("domain").map((id) => ({ kind: "domain" as const, id: text(id, "domain", 256) })),
    ];
    const envelope = await resources.runtime.buildTurn({ query, nowIso: isoNow(), activeScopes, activeModes: [] });
    resources.runtime.recordContextActivity({
      source: "mote-web",
      conversationId: "owner-console",
      externalTurnKey: "preview-" + randomUUID(),
      activeScopes,
      envelope,
      occurredAt: envelope.context.asOf,
    });
    json(res, 200, envelope);
    return;
  }
  const staticFile = WEB_FILES.get(requestUrl.pathname as "/" | "/app.js" | "/styles.css" | "/favicon.svg");
  if (method === "GET" && staticFile !== undefined) {
    const [file, contentType] = staticFile;
    const path = join(webRoot, file);
    if (!existsSync(path)) {
      json(res, 404, { error: "mote_web_asset_missing" });
      return;
    }
    res.writeHead(200, htmlHeaders(contentType));
    res.end(readFileSync(path));
    return;
  }
  if (method === "GET" && requestUrl.pathname.startsWith("/assets/")) {
    const asset = resolveSafeAsset(webRoot, requestUrl.pathname);
    if (asset === null) {
      json(res, 404, { error: "mote_web_asset_missing" });
      return;
    }
    res.writeHead(200, htmlHeaders(asset.contentType));
    res.end(readFileSync(asset.path));
    return;
  }
  if (method === "POST" && requestUrl.pathname === "/api/action") {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      const parsed = new URL(origin);
      if (!(parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") || String(parsed.port || 80) !== String(port)) {
        json(res, 403, { error: "mote_web_origin_forbidden" });
        return;
      }
    }
    if (req.headers["x-mote-console-token"] !== token) {
      json(res, 403, { error: "mote_web_action_forbidden" });
      return;
    }
    const body = await readJson(req);
    const domain = text(body["domain"], "domain", 32);
    const result = domain === "memory"
      ? appendMemoryAction(resources, body)
      : domain === "current"
        ? appendCurrentAction(resources, body)
        : domain === "projects"
          ? appendProjectAction(resources, body)
          : domain === "interests"
            ? appendInterestAction(resources, body)
            : domain === "episodes"
              ? appendEpisodeAction(resources, body)
              : domain === "continuity"
                ? appendContinuityAction(resources, body)
                : domain === "backup" && text(body["action"], "action", 32) === "create"
                  ? createMoteVaultBackup({
                      vaultPath: resources.vaultPath,
                      backupPath: resolve(dirname(resources.vaultPath), basename(resources.vaultPath) + "-backups", "backup-" + Date.now() + "-" + randomUUID()),
                    })
                  : (() => { throw new Error("mote_web_domain_invalid"); })();
    json(res, 200, { ok: true, result });
    return;
  }
  json(res, 404, { error: "mote_web_route_not_found" });
}

export async function startMoteWebServer(
  options: MoteWebServerOptions,
): Promise<MoteWebServerHandle> {
  const host = options.host ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new Error("mote_web_host_must_be_loopback");
  }
  const requestedPort = options.port ?? 3210;
  if (!Number.isSafeInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error("mote_web_port_invalid");
  }
  const resources = createResources(options);
  const token = randomUUID();
  const webRoot = resolve(import.meta.dirname, "../../../../web");
  const server = createServer((req, res) => {
    void handleRequest(req, res, resources, token, actualPort(server), webRoot)
      .catch((error) => json(res, 400, { error: errorMessage(error) }));
  });
  await new Promise<void>((resolvePromise, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolvePromise();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(requestedPort, host);
  });
  const port = actualPort(server);
  return {
    server,
    host,
    port,
    token,
    close: async () => {
      resources.runtime.close();
      resources.projects.close();
      await new Promise<void>((resolvePromise, reject) => {
        server.close((error) => error ? reject(error) : resolvePromise());
      });
    },
  };
}

function actualPort(server: HttpServer): number {
  const address = server.address();
  if (address === null || typeof address === "string") return 0;
  return address.port;
}
