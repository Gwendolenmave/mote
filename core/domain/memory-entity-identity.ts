import type { MoteMemoryScope } from "./memory-ledger.js";

export interface MoteEntityIdentity {
  readonly aliases: readonly string[];
  readonly sourceEventId: string;
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,511}$/u;
const WORD = /[\p{L}\p{N}\p{M}_]/u;

export function normalizeMoteEntityAlias(value: string): string {
  return value.normalize("NFC").toLowerCase();
}

export function validMoteEntityIdentity(
  value: unknown,
): value is MoteEntityIdentity {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Partial<MoteEntityIdentity>;
  if (
    typeof record.sourceEventId !== "string" ||
    !SAFE_ID.test(record.sourceEventId) ||
    !Array.isArray(record.aliases) ||
    record.aliases.length < 2 ||
    record.aliases.length > 8
  ) {
    return false;
  }

  const aliases: string[] = [];
  for (const alias of record.aliases) {
    if (
      typeof alias !== "string" ||
      alias !== alias.trim() ||
      Array.from(alias).length < 2 ||
      Array.from(alias).length > 80 ||
      /[\p{Cc}\p{Cf}]/u.test(alias) ||
      !/\p{L}/u.test(alias)
    ) {
      return false;
    }
    aliases.push(alias);
  }

  return new Set(aliases.map(normalizeMoteEntityAlias)).size === aliases.length;
}

export function activeMoteEntityIdentity(
  value: MoteEntityIdentity | null | undefined,
  contentEventId: string,
): MoteEntityIdentity | null {
  if (
    value === null ||
    value === undefined ||
    !validMoteEntityIdentity(value) ||
    value.sourceEventId !== contentEventId
  ) {
    return null;
  }
  return {
    aliases: [...value.aliases],
    sourceEventId: value.sourceEventId,
  };
}

/**
 * Alias association is bounded by Mote's semantic scope namespace.
 *
 * Delos isolates alternate-world realms. Mote has provider-neutral
 * global/project/domain scopes instead, so an alias bridge must not leak from
 * one project or domain into another. Session state never participates in
 * durable memory recall.
 */
export function moteEntityScopeKey(scope: MoteMemoryScope): string | null {
  switch (scope.kind) {
    case "global":
      return "global";
    case "project":
      return `project:${scope.id ?? "default"}`;
    case "domain":
      return `domain:${scope.id}`;
    case "session":
      return null;
  }
}

const WORD_CHAR = /[\p{L}\p{N}\p{M}_]/u;

/**
 * Unicode-aware alias presence without substring-in-word matching.
 * Normalization intentionally follows Delos identity semantics: NFC +
 * locale-independent lowercase, never transliteration or NFKC folding.
 */
export function hasMoteEntityAlias(text: string, alias: string): boolean {
  const haystack = normalizeMoteEntityAlias(text);
  const needle = normalizeMoteEntityAlias(alias);
  if (needle.length === 0) return false;

  let offset = 0;
  while (offset <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, offset);
    if (index < 0) return false;

    const before = Array.from(haystack.slice(0, index)).at(-1);
    const after = Array.from(haystack.slice(index + needle.length))[0];

    if (
      (before === undefined || !WORD_CHAR.test(before)) &&
      (after === undefined || !WORD_CHAR.test(after))
    ) {
      return true;
    }
    offset = index + Math.max(1, needle.length);
  }
  return false;
}

export function validateMoteEntityAliases(
  aliases: readonly string[],
  sourceEventId: string,
): MoteEntityIdentity {
  const identity: MoteEntityIdentity = {
    aliases: [...aliases],
    sourceEventId,
  };
  if (!validMoteEntityIdentity(identity)) {
    throw new Error("mote_entity_identity_invalid");
  }
  return identity;
}
