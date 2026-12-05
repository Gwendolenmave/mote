import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";

import {
  deriveMoteEpisodeId,
  type MoteEpisodeClaim,
  type MoteEpisodeEventEnvelope,
  type MoteEpisodeScope,
} from "../../../core/domain/episode.js";
import { SqliteMoteEpisodeStore } from "../../episodes/sqlite/mote-episode-store.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run timeline -- [--db PATH] list",
    "  npm run timeline -- [--db PATH] add --title TEXT --summary TEXT [--claim TEXT] [--project ID | --domain ID] [--started-at ISO] [--ended-at ISO]",
    "  npm run timeline -- [--db PATH] correct EPISODE_ID --summary TEXT [--title TEXT]",
    "  npm run timeline -- [--db PATH] retire EPISODE_ID",
  ].join("\n");
}

function parseValues(argv: readonly string[]): Map<string, string[]> {
  const values = new Map<string, string[]>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!flag?.startsWith("--")) throw new Error(usage());
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error("missing value for " + flag);
    }
    const current = values.get(flag) ?? [];
    current.push(value);
    values.set(flag, current);
    index += 1;
  }
  return values;
}

function one(
  values: ReadonlyMap<string, readonly string[]>,
  flag: string,
  required = false,
): string | undefined {
  const entries = values.get(flag) ?? [];
  if (entries.length > 1) throw new Error(flag + " may be specified once");
  const value = entries[0]?.trim();
  if (required && !value) throw new Error(flag + " is required");
  return value || undefined;
}

function canonical(value: string, flag: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(flag + " is invalid");
  return new Date(ms).toISOString();
}

function sourceHash(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value), "utf8")
    .digest("hex");
}

function scope(values: ReadonlyMap<string, readonly string[]>): MoteEpisodeScope {
  const project = one(values, "--project");
  const domain = one(values, "--domain");
  if (project !== undefined && domain !== undefined) {
    throw new Error("--project and --domain are mutually exclusive");
  }
  return project !== undefined
    ? { kind: "project", id: project }
    : domain !== undefined
      ? { kind: "domain", id: domain }
      : { kind: "global" };
}

function main(argv: string[]): void {
  let dbPath = resolve(process.cwd(), ".mote", "episodes.sqlite");
  if (argv[0] === "--db") {
    const path = argv[1];
    if (!path?.trim()) throw new Error(usage());
    dbPath = resolve(path);
    argv = argv.slice(2);
  }

  const command = argv[0];
  if (command === undefined || command === "--help" || command === "-h") {
    console.log(usage());
    return;
  }

  const store = new SqliteMoteEpisodeStore(dbPath);
  try {
    if (command === "list") {
      if (argv.length !== 1) throw new Error(usage());
      console.log(JSON.stringify(store.readAll(), null, 2));
      return;
    }

    if (command === "add") {
      const values = parseValues(argv.slice(1));
      const allowed = new Set([
        "--title",
        "--summary",
        "--claim",
        "--project",
        "--domain",
        "--started-at",
        "--ended-at",
      ]);
      if ([...values.keys()].some((key) => !allowed.has(key))) {
        throw new Error(usage());
      }
      const title = one(values, "--title", true)!;
      const summary = one(values, "--summary", true)!;
      const now = new Date().toISOString();
      const startedAt = canonical(
        one(values, "--started-at") ?? now,
        "--started-at",
      );
      const endedAt = canonical(
        one(values, "--ended-at") ?? startedAt,
        "--ended-at",
      );
      const claims: MoteEpisodeClaim[] = (values.get("--claim") ?? [])
        .map((text) => ({
          text: text.trim(),
          evidenceRefs: [],
        }));
      if (claims.some((claim) => claim.text.length === 0)) {
        throw new Error("--claim cannot be empty");
      }

      const entryId = "manual-" + randomUUID();
      const source = {
        kind: "manual_entry" as const,
        entryId,
        sourceHash: sourceHash({
          entryId,
          title,
          summary,
          claims,
          startedAt,
          endedAt,
          scope: scope(values),
        }),
      };
      const episodeId = deriveMoteEpisodeId(source);
      const event: MoteEpisodeEventEnvelope = {
        schemaVersion: 1,
        eventId: "event-" + randomUUID(),
        occurredAt: now,
        actor: { kind: "owner" },
        event: {
          type: "episode_created",
          snapshot: {
            episodeId,
            title,
            summary,
            claims,
            startedAt,
            endedAt,
            scope: scope(values),
            source,
            provenance: { kind: "owner_authored" },
            revision: 0,
          },
        },
      };
      const outcome = store.append([event]);
      if (outcome.status === "rejected") {
        throw new Error(outcome.issues.map((issue) => issue.message).join("; "));
      }
      console.log(JSON.stringify({
        command,
        episodeId,
        status: outcome.status,
      }));
      return;
    }

    const episodeId = argv[1]?.trim();
    if (!episodeId) throw new Error(usage());
    const current = store
      .readAll()
      .find((record) => record.episodeId === episodeId);
    if (current === undefined || current.lifecycle !== "active") {
      throw new Error("unknown_or_inactive_episode");
    }

    if (command === "retire") {
      if (argv.length !== 2) throw new Error(usage());
      const outcome = store.append([{
        schemaVersion: 1,
        eventId: "event-" + randomUUID(),
        occurredAt: new Date().toISOString(),
        actor: { kind: "owner" },
        event: {
          type: "episode_deactivated",
          episodeId,
          reason: "owner_retired",
        },
      }]);
      if (outcome.status === "rejected") {
        throw new Error(outcome.issues.map((issue) => issue.message).join("; "));
      }
      console.log(JSON.stringify({ command, episodeId, status: outcome.status }));
      return;
    }

    if (command === "correct") {
      const values = parseValues(argv.slice(2));
      const allowed = new Set(["--title", "--summary"]);
      if ([...values.keys()].some((key) => !allowed.has(key))) {
        throw new Error(usage());
      }
      const summary = one(values, "--summary", true)!;
      const title = one(values, "--title") ?? current.snapshot.title;
      const outcome = store.append([{
        schemaVersion: 1,
        eventId: "event-" + randomUUID(),
        occurredAt: new Date().toISOString(),
        actor: { kind: "owner" },
        event: {
          type: "episode_owner_corrected",
          snapshot: {
            ...structuredClone(current.snapshot),
            title,
            summary,
            provenance: { kind: "owner_authored" },
            revision: current.snapshot.revision + 1,
          },
          reason: "owner_correction",
        },
      }]);
      if (outcome.status === "rejected") {
        throw new Error(outcome.issues.map((issue) => issue.message).join("; "));
      }
      console.log(JSON.stringify({ command, episodeId, status: outcome.status }));
      return;
    }

    throw new Error(usage());
  } finally {
    store.close();
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
