import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import { SqliteMoteProjectStore } from "../../projects/sqlite/mote-project-store.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run projects -- [--db PATH] list",
    "  npm run projects -- [--db PATH] create PROJECT_ID NAME",
    "  npm run projects -- [--db PATH] rename PROJECT_ID NAME",
    "  npm run projects -- [--db PATH] archive PROJECT_ID",
    "  npm run projects -- [--db PATH] reopen PROJECT_ID",
  ].join("\n");
}

function main(argv: string[]): void {
  let dbPath = resolve(process.cwd(), ".mote", "projects.sqlite");
  if (argv[0] === "--db") {
    const value = argv[1];
    if (!value?.trim()) throw new Error(usage());
    dbPath = resolve(value);
    argv = argv.slice(2);
  }

  const command = argv[0];
  if (command === undefined || command === "--help" || command === "-h") {
    console.log(usage());
    return;
  }

  const store = new SqliteMoteProjectStore(dbPath);
  try {
    if (command === "list" && argv.length === 1) {
      console.log(JSON.stringify(store.readProjects(), null, 2));
      return;
    }

    const projectId = argv[1]?.trim();
    if (!projectId) throw new Error(usage());
    const occurredAt = new Date().toISOString();
    const eventId = "event-" + randomUUID();

    const name = argv.slice(2).join(" ").trim();
    if (
      (command === "create" || command === "rename") &&
      name.length === 0
    ) {
      throw new Error(usage());
    }

    const event =
      command === "create"
        ? {
            type: "project_created" as const,
            projectId,
            name,
          }
        : command === "rename"
          ? {
              type: "project_renamed" as const,
              projectId,
              name,
            }
          : command === "archive"
            ? {
                type: "project_archived" as const,
                projectId,
              }
            : command === "reopen"
              ? {
                  type: "project_reopened" as const,
                  projectId,
                }
              : null;

    if (event === null) {
      throw new Error(usage());
    }

    const outcome = store.append([{
      schemaVersion: 1,
      eventId,
      occurredAt,
      event,
    }]);
    if (outcome.status === "rejected") {
      throw new Error(outcome.issues.map((issue) => issue.message).join("; "));
    }

    const project = store
      .readProjects()
      .find((entry) => entry.projectId === projectId);
    console.log(JSON.stringify({
      command,
      status: outcome.status,
      project,
    }, null, 2));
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
