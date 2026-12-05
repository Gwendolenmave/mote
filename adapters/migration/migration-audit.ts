export interface DelosMigrationAuditMetadata {
  readonly sourceRepository: string;
  readonly sourceVersion: string;
  readonly importedAt: string;
}

function bounded(
  value: string,
  field: string,
  max: number,
): string {
  if (typeof value !== "string") {
    throw new Error("delos_migration_audit_" + field + "_invalid");
  }
  const normalized = value.trim();
  if (
    normalized.length === 0 ||
    Array.from(normalized).length > max
  ) {
    throw new Error("delos_migration_audit_" + field + "_invalid");
  }
  return normalized;
}

export function normalizeDelosMigrationAudit(
  input: DelosMigrationAuditMetadata,
): DelosMigrationAuditMetadata {
  const importedAtMs = Date.parse(input.importedAt);
  if (!Number.isFinite(importedAtMs)) {
    throw new Error("delos_migration_audit_imported_at_invalid");
  }
  return {
    sourceRepository: bounded(
      input.sourceRepository,
      "source_repository",
      512,
    ),
    sourceVersion: bounded(
      input.sourceVersion,
      "source_version",
      256,
    ),
    importedAt: new Date(importedAtMs).toISOString(),
  };
}
