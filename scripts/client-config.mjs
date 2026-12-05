import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const server = resolve(root, "mote-build/adapters/runtime/mote/mcp-main.js");
const vault = resolve(root, ".mote");
const argv = process.argv.slice(2);
const agentId = argv[0];

let projectId;
let semanticConfig;
let searxng;
const toggles = [];
let invalid = false;

for (let index = 1; index < argv.length; index += 1) {
  const value = argv[index];
  if (
    value === "--project" ||
    value === "--semantic-config" ||
    value === "--searxng"
  ) {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      invalid = true;
      break;
    }
    if (value === "--project") {
      if (!/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,255}$/u.test(next)) {
        invalid = true;
        break;
      }
      projectId = next;
    } else if (value === "--semantic-config") {
      semanticConfig = resolve(next);
    } else {
      try {
        const url = new URL(next);
        if (
          (url.protocol !== "https:" && url.protocol !== "http:") ||
          url.username ||
          url.password
        ) {
          invalid = true;
          break;
        }
        searxng = url.toString();
      } catch {
        invalid = true;
        break;
      }
    }
    index += 1;
    continue;
  }
  if (
    value !== "--allow-proposals" &&
    value !== "--allow-episode-projections" &&
    value !== "--explore" &&
    value !== "--auto-explore"
  ) {
    invalid = true;
    break;
  }
  toggles.push(value);
}

if (
  !agentId ||
  !/^[a-zA-Z0-9_.-]{1,128}$/u.test(agentId) ||
  invalid
) {
  console.error(
    "Usage: npm run --silent client-config -- CLIENT_ID " +
      "[--project PROJECT_ID] [--semantic-config PATH] [--searxng URL] " +
      "[--allow-proposals] [--allow-episode-projections] " +
      "[--explore | --auto-explore]",
  );
  process.exitCode = 2;
} else if (!existsSync(server)) {
  console.error("Run npm run build first, then generate the client configuration.");
  process.exitCode = 1;
} else {
  const args = [
    server,
    "--persona",
    resolve(root, "personas/arti"),
    "--memory-db",
    resolve(vault, "memory.sqlite"),
    "--current-db",
    resolve(vault, "current.sqlite"),
    "--interest-db",
    resolve(vault, "interests.sqlite"),
    "--episode-db",
    resolve(vault, "episodes.sqlite"),
    "--episode-production-db",
    resolve(vault, "episode-production.sqlite"),
    "--continuity-db",
    resolve(vault, "continuity.sqlite"),
    "--evidence-db",
    resolve(vault, "evidence.sqlite"),
    "--memory-maintenance-db",
    resolve(vault, "memory-maintenance.sqlite"),
    "--agent",
    agentId,
  ];
  if (projectId !== undefined) args.push("--project", projectId);
  if (semanticConfig !== undefined) {
    args.push("--semantic-config", semanticConfig);
  }
  if (searxng !== undefined) args.push("--searxng", searxng);
  args.push(...toggles);
  console.log(JSON.stringify({
    mcpServers: {
      mote: {
        command: process.execPath,
        args,
      },
    },
  }, null, 2));
}
