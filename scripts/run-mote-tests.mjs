import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const manifest = JSON.parse(
  readFileSync(resolve(root, "mote-public-surface.json"), "utf8"),
);

if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.files)) {
  throw new Error("invalid Mote public surface manifest");
}

const selected = manifest.files
  .filter((path) => /^tests\/.+\.test\.ts$/u.test(path))
  .map((path) => path.replace(/^tests\//u, "").replace(/\.ts$/u, ".js"))
  .sort();

if (selected.length === 0) {
  throw new Error("Mote manifest selected zero tests");
}

const buildDir = resolve(root, "mote-build", "tests");
const emitted = new Set(
  existsSync(buildDir)
    ? readdirSync(buildDir).filter((name) => name.endsWith(".test.js"))
    : [],
);

for (const name of selected) {
  if (!emitted.has(name)) {
    throw new Error(`Mote test was not emitted: ${name}`);
  }
}

const concurrency = process.env.MOTE_TEST_CONCURRENCY ?? "1";
if (!/^[1-4]$/u.test(concurrency)) {
  throw new Error("MOTE_TEST_CONCURRENCY must be 1..4");
}

const result = spawnSync(
  process.execPath,
  [
    "--test",
    `--test-concurrency=${concurrency}`,
    ...selected.map((name) => join(buildDir, name)),
  ],
  {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  },
);

if (result.error !== undefined) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
