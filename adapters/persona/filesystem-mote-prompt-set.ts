import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, normalize, relative as relativePath, sep } from "node:path";

import type {
  MotePromptBlock,
  MotePromptSet,
} from "../../core/services/mote-prompt.js";

interface PersonaVariantManifest {
  readonly id: string;
  readonly path: string;
  readonly policy?: string;
}

interface PersonaManifest {
  readonly schemaVersion: number;
  readonly base: readonly string[];
  readonly variants?: readonly PersonaVariantManifest[];
}

function safeRelativePath(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || isAbsolute(trimmed)) {
    throw new Error("mote_persona_path_invalid");
  }
  const normalized = normalize(trimmed);
  if (
    normalized === ".." ||
    normalized.startsWith(`..${sep}`) ||
    normalized.includes(`${sep}..${sep}`)
  ) {
    throw new Error("mote_persona_path_invalid");
  }
  return normalized;
}

function readUtf8File(root: string, relative: string): string {
  const path = realpathSync(join(root, safeRelativePath(relative)));
  const within = relativePath(realpathSync(root), path);
  if (isAbsolute(within) || within === ".." || within.startsWith(".." + sep)) {
    throw new Error("mote_persona_path_invalid");
  }
  const stat = statSync(path);
  if (!stat.isFile() || stat.size === 0 || stat.size > 65536) {
    throw new Error("mote_persona_file_invalid");
  }
  const bytes = readFileSync(path);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.trim().length === 0) {
    throw new Error("mote_persona_file_invalid");
  }
  return text;
}

function blockIdFromPath(path: string): string {
  const normalized = safeRelativePath(path).replace(/\\/gu, "/");
  const name = normalized.split("/").at(-1) ?? normalized;
  return name.replace(/\.md$/u, "");
}

function parseManifest(root: string): PersonaManifest {
  const raw = readUtf8File(root, "persona.json");
  const value = JSON.parse(raw) as Partial<PersonaManifest>;
  if (
    value.schemaVersion !== 1 ||
    !Array.isArray(value.base) ||
    value.base.length === 0 ||
    !value.base.every((entry) => typeof entry === "string")
  ) {
    throw new Error("mote_persona_manifest_invalid");
  }
  if (
    value.variants !== undefined &&
    (!Array.isArray(value.variants) ||
      !value.variants.every(
        (entry) =>
          typeof entry === "object" &&
          entry !== null &&
          typeof entry.id === "string" &&
          typeof entry.path === "string",
      ))
  ) {
    throw new Error("mote_persona_manifest_invalid");
  }
  return value as PersonaManifest;
}

export function loadMotePromptSetFromPersona(root: string): MotePromptSet {
  const manifest = parseManifest(root);

  const base: MotePromptBlock[] = manifest.base.map((path) => ({
    id: blockIdFromPath(path),
    content: readUtf8File(root, path),
  }));

  const modes: Record<string, MotePromptBlock> = {};
  for (const variant of manifest.variants ?? []) {
    if (variant.policy !== undefined && variant.policy !== "manual") {
      throw new Error("mote_persona_mode_policy_unsupported");
    }
    if (Object.prototype.hasOwnProperty.call(modes, variant.id)) {
      throw new Error("mote_persona_duplicate_mode");
    }
    modes[variant.id] = {
      id: variant.id,
      content: readUtf8File(root, variant.path),
    };
  }

  return {
    base,
    modes: Object.freeze(modes),
  };
}
