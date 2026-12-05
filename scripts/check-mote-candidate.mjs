import { existsSync, readFileSync } from "node:fs";
import {
  dirname,
  extname,
  join,
  normalize,
  relative,
  resolve,
  sep,
} from "node:path";

const root = resolve(import.meta.dirname, "..");
const manifestPath = resolve(root, "mote-public-surface.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.files)) {
  throw new Error("invalid Mote public surface manifest");
}

const restricted = [
  ["ame", "lia"],
  ["inti", "macy"],
  ["comp", "anion"],
  ["roman", "tic"],
  ["sex", "ual"],
  ["girl", "friend"],
  ["boy", "friend"],
  ["hus", "band"],
  ["wi", "fe"],
].map((parts) => parts.join("").toLowerCase());

const publicFiles = new Set();
const problems = [];

for (const relativePath of manifest.files) {
  if (
    typeof relativePath !== "string" ||
    relativePath.length === 0 ||
    relativePath.includes("\0") ||
    relativePath.split("/").includes("..")
  ) {
    problems.push(`invalid path: ${String(relativePath)}`);
    continue;
  }
  if (publicFiles.has(relativePath)) {
    problems.push(`duplicate manifest entry: ${relativePath}`);
    continue;
  }
  publicFiles.add(relativePath);
}

function repoRelative(absolutePath) {
  return relative(root, absolutePath).split(sep).join("/");
}

function candidateSourcePaths(importer, specifier) {
  const importerDir = dirname(resolve(root, importer));
  const requested = normalize(join(importerDir, specifier));
  const extension = extname(requested);
  const candidates = [];

  if (extension === ".js") {
    candidates.push(requested.slice(0, -3) + ".ts");
    candidates.push(requested);
  } else if (extension.length > 0) {
    candidates.push(requested);
  } else {
    candidates.push(
      requested + ".ts",
      requested + ".js",
      requested + ".mjs",
      requested + ".json",
      join(requested, "index.ts"),
      join(requested, "index.js"),
      join(requested, "index.mjs"),
    );
  }
  return candidates;
}

function relativeSpecifiers(text) {
  const found = new Set();
  const patterns = [
    /\bfrom\s*["'](\.[^"']+)["']/gu,
    /\bimport\s*\(\s*["'](\.[^"']+)["']\s*\)/gu,
    /\bimport\s*["'](\.[^"']+)["']/gu,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.add(match[1]);
  }
  return [...found];
}

for (const relativePath of publicFiles) {
  const absolute = resolve(root, relativePath);
  if (!existsSync(absolute)) {
    problems.push(`missing: ${relativePath}`);
    continue;
  }

  const lowerPath = relativePath.toLowerCase();
  const text = readFileSync(absolute, "utf8");
  let vocabularyScanText = text;
  if (relativePath === "README.md" || relativePath === "README.zh-CN.md") {
    const approvedCreatorCredit = [
      "Created by Gwendolen with ",
      ["Ame", "liaGPT"].join(""),
      " and ",
      ["Ame", "liaGemini"].join(""),
    ].join("");
    vocabularyScanText = vocabularyScanText.replaceAll(
      approvedCreatorCredit,
      "Created by public project authors",
    );
  }
  const lower = vocabularyScanText.toLowerCase();

  for (const token of restricted) {
    if (lowerPath.includes(token)) {
      problems.push(`restricted path vocabulary: ${relativePath}`);
    }
    if (lower.includes(token)) {
      problems.push(`restricted content vocabulary: ${relativePath}`);
    }
  }

  if (!/\.(?:ts|js|mjs)$/u.test(relativePath)) continue;

  for (const specifier of relativeSpecifiers(text)) {
    const candidates = candidateSourcePaths(relativePath, specifier);
    const existing = candidates.find((candidate) => existsSync(candidate));
    if (existing === undefined) {
      problems.push(
        `unresolved relative import: ${relativePath} -> ${specifier}`,
      );
      continue;
    }
    const dependency = repoRelative(existing);
    if (!publicFiles.has(dependency)) {
      problems.push(
        `public dependency escapes manifest: ${relativePath} -> ${dependency}`,
      );
    }
  }
}

const tsconfigPath = resolve(root, "tsconfig.mote.json");
if (!existsSync(tsconfigPath)) {
  problems.push("missing: tsconfig.mote.json");
} else {
  const tsconfig = JSON.parse(readFileSync(tsconfigPath, "utf8"));
  const compiledFiles = new Set(
    Array.isArray(tsconfig.files)
      ? tsconfig.files.filter((entry) => typeof entry === "string")
      : [],
  );
  const publicTypeScript = [...publicFiles].filter((path) => path.endsWith(".ts"));

  for (const path of publicTypeScript) {
    if (!compiledFiles.has(path)) {
      problems.push(
        `public TypeScript omitted from tsconfig.mote.json: ${path}`,
      );
    }
  }
  for (const path of compiledFiles) {
    if (!publicFiles.has(path)) {
      problems.push(`tsconfig.mote.json compiles non-public file: ${path}`);
    }
  }
}

if (problems.length > 0) {
  throw new Error(
    "Mote candidate check failed:\n" +
      [...new Set(problems)].map((problem) => `- ${problem}`).join("\n"),
  );
}

process.stdout.write(
  `Mote candidate OK (${manifest.files.length} files; vocabulary, dependency and compiler closure verified)\n`,
);
