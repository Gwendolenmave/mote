export interface MoteAgencyPolicy {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly updatedAt: string;
  readonly mayDecideAlone: readonly string[];
  readonly askFirst: readonly string[];
}

function list(
  values: readonly string[],
  code: string,
): readonly string[] {
  if (!Array.isArray(values) || values.length > 64) throw new Error(code);
  return Object.freeze(values.map((value) => {
    const normalized = value.trim();
    if (normalized.length === 0 || normalized.length > 1200) {
      throw new Error(code);
    }
    return normalized;
  }));
}

function instant(value: string): string {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error("mote_agency_time_invalid");
  return new Date(ms).toISOString();
}

export function validateMoteAgencyPolicy(
  input: MoteAgencyPolicy,
): MoteAgencyPolicy {
  if (
    input.schemaVersion !== 1 ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 1
  ) {
    throw new Error("mote_agency_policy_invalid");
  }
  return Object.freeze({
    schemaVersion: 1,
    revision: input.revision,
    updatedAt: instant(input.updatedAt),
    mayDecideAlone: list(
      input.mayDecideAlone,
      "mote_agency_may_decide_invalid",
    ),
    askFirst: list(input.askFirst, "mote_agency_ask_first_invalid"),
  });
}

export function createMoteAgencyPolicy(input: {
  readonly mayDecideAlone: readonly string[];
  readonly askFirst: readonly string[];
  readonly updatedAt: string;
  readonly revision?: number;
}): MoteAgencyPolicy {
  return validateMoteAgencyPolicy({
    schemaVersion: 1,
    revision: input.revision ?? 1,
    updatedAt: input.updatedAt,
    mayDecideAlone: input.mayDecideAlone,
    askFirst: input.askFirst,
  });
}

export function renderMoteAgencyMarkdown(
  policy: MoteAgencyPolicy | null,
): string {
  if (policy === null) {
    return "# Agency\n\n_No owner agency policy has been recorded._\n";
  }
  const bullets = (values: readonly string[]) =>
    values.length === 0
      ? "_None recorded._"
      : values.map((value) => "- " + value).join("\n");
  return [
    "# Agency",
    "",
    "Owner-defined autonomy boundaries.",
    "",
    "## May decide alone",
    "",
    bullets(policy.mayDecideAlone),
    "",
    "## Ask first",
    "",
    bullets(policy.askFirst),
    "",
    "- Revision: " + policy.revision,
    "- Updated: " + policy.updatedAt,
  ].join("\n").trim() + "\n";
}
