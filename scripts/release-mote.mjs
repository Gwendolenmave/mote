import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, extname, join, resolve, sep } from "node:path";

const root = resolve(import.meta.dirname, "..");
const manifest = JSON.parse(readFileSync(resolve(root, "mote-public-surface.json"), "utf8"));
const listed = new Set(manifest.files);
const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
  .trim()
  .split(/\r?\n/u)
  .filter(Boolean);
const extra = tracked.filter((file) => !listed.has(file));
const generatedPublicMetadata = extra.filter(
  (file) => file === "PUBLIC-SNAPSHOT-REPORT.json",
);
const internalExtra = extra.filter(
  (file) =>
    file === ".github/workflows/export-gemini-bundle.yml" ||
    file.startsWith(".github/") ||
    file.startsWith("tasks/") ||
    file.startsWith("private/"),
);
const unknownExtra = extra.filter(
  (file) =>
    !internalExtra.includes(file) &&
    !generatedPublicMetadata.includes(file),
);

const privatePatternPath = resolve(root, "private", "release-patterns.json");
const privatePatterns = existsSync(privatePatternPath)
  ? JSON.parse(readFileSync(privatePatternPath, "utf8"))
  : { replacements: [] };
const replacements = Array.isArray(privatePatterns.replacements)
  ? privatePatterns.replacements.filter(
      (entry) =>
        entry &&
        typeof entry === "object" &&
        typeof entry.code === "string" &&
        typeof entry.value === "string" &&
        entry.value.length > 0 &&
        typeof entry.replacement === "string",
    )
  : [];

function escapeRegExp(value) {
  return value.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&");
}

const builtInSensitivePatterns = [
  { code: "owner_email", pattern: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu },
  {
    code: "private_key",
    pattern:
      /-----BEGIN (?:RSA|OPENSSH|EC|PRIVATE) KEY-----|\bsk-(?:proj|live|test)-[A-Za-z0-9_-]+/u,
  },
];
const configuredSensitivePatterns = replacements.map((entry) => ({
  code: entry.code,
  pattern: new RegExp(escapeRegExp(entry.value), "iu"),
}));
const sensitivePatterns = [
  ...builtInSensitivePatterns,
  ...configuredSensitivePatterns,
];
const textExtensions = new Set([
  ".md", ".json", ".ts", ".js", ".mjs", ".yml", ".yaml",
  ".txt", ".css", ".html", ".svg",
]);

function sanitize(value) {
  let output = value;
  for (const entry of replacements) {
    output = output.replaceAll(entry.value, entry.replacement);
  }
  return output;
}

function scanManifest({ sanitized }) {
  const blockers = [];
  for (const file of manifest.files) {
    const path = resolve(root, file);
    if (!existsSync(path)) {
      blockers.push({ code: "missing_manifest_source", file });
      continue;
    }
    const stat = statSync(path);
    if (stat.isFile() && stat.size > 2_000_000) {
      blockers.push({ code: "large_tracked_file", file, bytes: stat.size });
    }
    if (!textExtensions.has(extname(file).toLowerCase())) continue;
    const raw = readFileSync(path, "utf8");
    const text = sanitized ? sanitize(raw) : raw;
    for (const entry of sensitivePatterns) {
      if (entry.pattern.test(text)) blockers.push({ code: entry.code, file });
    }
  }
  return blockers;
}

function scanGeneratedPublicMetadata() {
  const blockers = [];
  for (const file of generatedPublicMetadata) {
    const path = resolve(root, file);
    if (!existsSync(path)) {
      blockers.push({ code: "missing_generated_public_metadata", file });
      continue;
    }
    const stat = statSync(path);
    if (stat.size > 512_000) {
      blockers.push({ code: "large_generated_public_metadata", file, bytes: stat.size });
    }
    const text = readFileSync(path, "utf8");
    for (const entry of sensitivePatterns) {
      if (entry.pattern.test(text)) blockers.push({ code: entry.code, file });
    }
  }
  return blockers;
}

const repositoryBlockers = [];
if (unknownExtra.length > 0) {
  repositoryBlockers.push({ code: "unknown_tracked_files", files: unknownExtra });
}
if (internalExtra.length > 0) {
  repositoryBlockers.push({ code: "internal_tracked_files", files: internalExtra });
}
repositoryBlockers.push(...scanManifest({ sanitized: false }));
repositoryBlockers.push(...scanGeneratedPublicMetadata());
const snapshotBlockers = scanManifest({ sanitized: true });

function report() {
  return {
    schemaVersion: 2,
    repository: "mote",
    sourceTree:
      generatedPublicMetadata.length > 0
        ? "clean public snapshot repository"
        : "private engineering repository",
    manifestFiles: manifest.files.length,
    trackedFiles: tracked.length,
    extraTrackedFiles: extra,
    classifications: {
      internal: internalExtra,
      generatedPublicMetadata,
      unknown: unknownExtra,
    },
    repositoryBlockers,
    snapshotBlockers,
    blockers: repositoryBlockers,
    publicationDecision:
      repositoryBlockers.length === 0
        ? "candidate_pass"
        : "do_not_publish_current_repository",
    snapshotDecision:
      snapshotBlockers.length === 0 ? "candidate_pass" : "do_not_publish_snapshot",
    note:
      "Repository blockers may describe omitted private-history/internal surfaces. PUBLIC-SNAPSHOT-REPORT.json is generated publication metadata and is allowed in a clean snapshot repository. Snapshot blockers are evaluated after configured sanitization and must be empty before snapshot generation.",
  };
}

function snapshotDestination(output) {
  const destination = resolve(output);
  const normalizedRoot = root.toLowerCase();
  const normalizedDestination = destination.toLowerCase();
  if (
    normalizedDestination === normalizedRoot ||
    normalizedDestination.startsWith(normalizedRoot + sep)
  ) {
    throw new Error("snapshot output must be outside the source tree");
  }
  if (existsSync(destination) && readdirSync(destination).length > 0) {
    throw new Error("snapshot output must be a new or empty directory");
  }
  return destination;
}

function snapshot(output) {
  if (snapshotBlockers.length > 0) {
    throw new Error(
      "snapshot blocked by public-surface preflight: " +
        snapshotBlockers
          .map((entry) => entry.code + ":" + (entry.file ?? "manifest"))
          .join(","),
    );
  }
  const destination = snapshotDestination(output);
  mkdirSync(destination, { recursive: true });
  for (const file of manifest.files) {
    const source = resolve(root, file);
    if (!existsSync(source)) throw new Error("missing manifest source: " + file);
    const target = join(destination, file);
    mkdirSync(dirname(target), { recursive: true });
    if (textExtensions.has(extname(file).toLowerCase())) {
      writeFileSync(target, sanitize(readFileSync(source, "utf8")), "utf8");
    } else {
      cpSync(source, target);
    }
  }

  const destinationBlockers = [];
  for (const file of manifest.files) {
    const path = join(destination, file);
    if (!textExtensions.has(extname(file).toLowerCase())) continue;
    const text = readFileSync(path, "utf8");
    for (const entry of sensitivePatterns) {
      if (entry.pattern.test(text)) {
        destinationBlockers.push({ code: entry.code, file });
      }
    }
  }
  if (destinationBlockers.length > 0) {
    throw new Error(
      "snapshot post-copy verification failed: " +
        destinationBlockers
          .map((entry) => entry.code + ":" + entry.file)
          .join(","),
    );
  }

  const snapshotReport = {
    schemaVersion: 2,
    sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).trim(),
    fileCount: manifest.files.length,
    files: manifest.files,
    preflight: {
      snapshotDecision: "candidate_pass",
      blockers: snapshotBlockers,
      sanitizedCodes: replacements.map((entry) => entry.code),
    },
    repositoryVisibility: "not changed",
  };
  writeFileSync(
    join(destination, "PUBLIC-SNAPSHOT-REPORT.json"),
    JSON.stringify(snapshotReport, null, 2) + "\n",
    "utf8",
  );
  return snapshotReport;
}

const [command, argument] = process.argv.slice(2);
if (command === "snapshot") {
  if (!argument) {
    throw new Error("Usage: npm run mote:release -- snapshot OUTPUT_DIR");
  }
  process.stdout.write(JSON.stringify(snapshot(argument), null, 2) + "\n");
} else if (command === "audit") {
  const result = report();
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (repositoryBlockers.length > 0) process.exitCode = 2;
} else {
  throw new Error("Usage: npm run mote:release -- audit | snapshot OUTPUT_DIR");
}
