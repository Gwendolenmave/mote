import { resolve } from "node:path";

import { startMoteWebServer } from "./web-server.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run mote:web -- [options]",
    "",
    "Options:",
    "  --vault PATH     Local Mote vault (default: .mote)",
    "  --persona PATH   Persona pack (default: personas/arti)",
    "  --agent ID       Client identity (default: arti)",
    "  --host HOST      Loopback only (default: 127.0.0.1)",
    "  --port PORT      Web port (default: 3210; 0 selects a free port)",
    "  --help           Show this help",
  ].join("\n");
}

function value(argv: readonly string[], index: number, flag: string): string {
  const found = argv[index + 1];
  if (found === undefined || found.startsWith("--")) {
    throw new Error("missing value for " + flag);
  }
  return found;
}

async function main(): Promise<void> {
  let vault = resolve(process.cwd(), ".mote");
  let persona = resolve(process.cwd(), "personas", "arti");
  let agent = "arti";
  let host = "127.0.0.1";
  let port = 3210;

  const argv = process.argv.slice(2);
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    switch (flag) {
      case "--help":
      case "-h":
        console.log(usage());
        return;
      case "--vault":
        vault = resolve(value(argv, index, flag));
        index += 1;
        break;
      case "--persona":
        persona = resolve(value(argv, index, flag));
        index += 1;
        break;
      case "--agent":
        agent = value(argv, index, flag).trim();
        index += 1;
        break;
      case "--host":
        host = value(argv, index, flag).trim();
        index += 1;
        break;
      case "--port":
        port = Number(value(argv, index, flag));
        index += 1;
        break;
      default:
        throw new Error(usage());
    }
  }

  const handle = await startMoteWebServer({
    vaultPath: vault,
    personaRoot: persona,
    agentId: agent,
    host,
    port,
  });
  console.log(`Mote owner console: http://${handle.host}:${handle.port}/`);
  console.log("The console is loopback-only; keep this terminal running while you use it.");

  const close = (): void => {
    void handle.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
