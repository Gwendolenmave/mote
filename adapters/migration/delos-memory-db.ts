import { DatabaseSync } from "node:sqlite";

import type { DelosMemoryLogRow } from "./delos-memory.js";

function requiredColumnsPresent(names: ReadonlySet<string>): boolean {
  return (
    names.has("seq") &&
    names.has("subject_kind") &&
    names.has("payload")
  );
}

/**
 * Read the legacy authoritative event ledger without importing any legacy
 * runtime code. The source database is always opened read-only.
 */
export function readDelosMemoryLogRows(
  databasePath: string,
): readonly DelosMemoryLogRow[] {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const integrity = db
      .prepare("PRAGMA integrity_check")
      .get() as { integrity_check: string };
    if (integrity.integrity_check !== "ok") {
      throw new Error(
        "delos_migration_source_integrity_failed:" +
          integrity.integrity_check,
      );
    }

    const table = db
      .prepare(
        "SELECT name FROM sqlite_master " +
          "WHERE type='table' AND name='memory_events'",
      )
      .get() as { name: string } | undefined;
    if (table?.name !== "memory_events") {
      throw new Error("delos_migration_memory_events_missing");
    }

    const columns = db
      .prepare("PRAGMA table_info(memory_events)")
      .all() as Array<{ name: string }>;
    const names = new Set(columns.map((column) => String(column.name)));
    if (!requiredColumnsPresent(names)) {
      throw new Error("delos_migration_memory_events_schema_invalid");
    }

    const rows = db
      .prepare(
        "SELECT seq, subject_kind, payload " +
          "FROM memory_events ORDER BY seq",
      )
      .all() as Array<{
        seq: number;
        subject_kind: string;
        payload: string;
      }>;

    return rows.map((row) => {
      let payload: unknown;
      try {
        payload = JSON.parse(String(row.payload));
      } catch {
        throw new Error(
          "delos_migration_payload_json_invalid:seq=" + row.seq,
        );
      }
      return {
        seq: Number(row.seq),
        subjectKind: String(row.subject_kind),
        payload,
      };
    });
  } finally {
    db.close();
  }
}
