import { resolve } from "node:path";

import {
  createMoteVaultBackup,
  restoreMoteVaultBackup,
  verifyMoteVaultBackup,
} from "./mote-vault.js";

function usage(): string {
  return [
    "Usage:",
    "  mote:vault backup --vault DIR --output DIR",
    "  mote:vault verify --backup DIR",
    "  mote:vault restore --backup DIR --destination DIR",
  ].join("\n");
}

function values(argv: readonly string[]): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (
      flag === undefined ||
      value === undefined ||
      !flag.startsWith("--") ||
      value.startsWith("--")
    ) {
      throw new Error(usage());
    }
    if (result.has(flag)) throw new Error("duplicate argument: " + flag);
    result.set(flag, value);
  }
  return result;
}

function required(
  args: ReadonlyMap<string, string>,
  flag: string,
): string {
  const value = args.get(flag)?.trim();
  if (!value) throw new Error("missing required argument: " + flag);
  return resolve(value);
}

function main(): void {
  const argv = process.argv.slice(2);
  if (
    argv.length === 0 ||
    argv.includes("--help") ||
    argv.includes("-h")
  ) {
    console.log(usage());
    return;
  }

  const command = argv[0];
  try {
    const args = values(argv.slice(1));

    if (command === "backup") {
      const allowed = new Set(["--vault", "--output"]);
      if ([...args.keys()].some((key) => !allowed.has(key))) {
        throw new Error("unknown backup argument");
      }
      const receipt = createMoteVaultBackup({
        vaultPath: required(args, "--vault"),
        backupPath: required(args, "--output"),
      });
      console.log(JSON.stringify(receipt, null, 2));
      return;
    }

    if (command === "verify") {
      if (
        args.size !== 1 ||
        !args.has("--backup")
      ) {
        throw new Error(usage());
      }
      console.log(JSON.stringify(
        verifyMoteVaultBackup(required(args, "--backup")),
        null,
        2,
      ));
      return;
    }

    if (command === "restore") {
      const allowed = new Set(["--backup", "--destination"]);
      if ([...args.keys()].some((key) => !allowed.has(key))) {
        throw new Error("unknown restore argument");
      }
      console.log(JSON.stringify(
        restoreMoteVaultBackup({
          backupPath: required(args, "--backup"),
          destinationPath: required(args, "--destination"),
        }),
        null,
        2,
      ));
      return;
    }

    throw new Error("unknown command: " + String(command));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(usage());
    process.exitCode = 2;
  }
}

main();
