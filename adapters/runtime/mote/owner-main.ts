import { validateMoteEntityAliases } from "../../../core/domain/memory-entity-identity.js";
import { foldMoteMemoryEvents } from "../../../core/domain/memory-ledger.js";
import { foldMoteMemoryGovernance } from "../../../core/domain/memory-governance.js";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { SqliteMoteMemoryStore } from "../../memory/sqlite/mote-memory-store.js";
import { SqliteMoteInterestStore } from "../../interests/sqlite/mote-interest-store.js";
import { createOwnerInterest } from "../../../core/domain/interest.js";

const help = "Usage: owner [--vault DIR] list | history MEMORY_ID | revise MEMORY_ID TEXT | identity MEMORY_ID ALIAS1 ALIAS2 [ALIAS...] | seal MEMORY_ID | unseal MEMORY_ID | confirm MEMORY_ID | remember TEXT | retire MEMORY_ID | follow TOPIC | pause INTEREST_ID | resume INTEREST_ID";

function main(args: string[]): void {
  if (args[0] === "--help") {
    console.log(help);
    return;
  }
  let vault = resolve(".mote");
  if (args[0] === "--vault") {
    const directory = args[1];
    if (!directory?.trim()) throw new Error(help);
    vault = resolve(directory);
    args = args.slice(2);
  }
  const [command, raw] = args;
  if (command === "list" && args.length === 1) {
    mkdirSync(vault, { recursive: true, mode: 0o700 });
    const store = new SqliteMoteMemoryStore(resolve(vault, "memory.sqlite"));
    try {
      const snapshot = store.read();
      const governance = foldMoteMemoryGovernance(snapshot.governanceEvents);
      const records = foldMoteMemoryEvents(snapshot.memoryEvents).records.map(record => ({
        memoryId: record.memoryId, text: record.content, evidence: record.evidence,
        lifecycle: record.lifecycle, approval: governance.overlays.get(record.memoryId)?.approvalState ?? "candidate",
      }));
      console.log(JSON.stringify(records, null, 2));
    } finally {
      store.close();
    }
    return;
  }
  const value = raw?.trim();
  if (command === "identity") {
    const memoryId = value;
    const aliases = args.slice(2).map((alias) => alias.trim());
    if (!memoryId || aliases.length < 2 || aliases.length > 8) {
      throw new Error(help);
    }

    const store = new SqliteMoteMemoryStore(resolve(vault, "memory.sqlite"));
    try {
      const snapshot = store.read();
      const memory = foldMoteMemoryEvents(snapshot.memoryEvents);
      const governance = foldMoteMemoryGovernance(snapshot.governanceEvents);
      const record = memory.records.find(
        (candidate) =>
          candidate.memoryId === memoryId &&
          candidate.lifecycle === "active",
      );
      if (record === undefined) throw new Error("unknown_or_inactive_memory");

      const contentEvent = [...record.history]
        .reverse()
        .find(
          (entry) =>
            entry.event.type === "memory_created" ||
            entry.event.type === "memory_revised",
        );
      if (contentEvent === undefined) {
        throw new Error("memory_content_event_missing");
      }

      const identity = validateMoteEntityAliases(
        aliases,
        contentEvent.eventId,
      );
      const overlay = governance.overlays.get(memoryId);
      const occurredAt = new Date().toISOString();
      const eventId = randomUUID();
      const result = store.appendGovernance([{
        eventId,
        occurredAt,
        actor: { kind: "owner" },
        event: {
          type: "attributes_set",
          memoryId,
          title: overlay?.title ?? memoryId,
          tags: [...(overlay?.tags ?? [])],
          importance: overlay?.importance ?? 1,
          contentClass: overlay?.contentClass ?? "standard",
          ...(overlay?.sourceBasis === null || overlay?.sourceBasis === undefined
            ? {}
            : { sourceBasis: overlay.sourceBasis }),
          entityIdentity: identity,
        },
      }]);
      if (result.status === "rejected") {
        throw new Error(JSON.stringify(result.issues));
      }

      console.log(JSON.stringify({
        command,
        memoryId,
        aliases: identity.aliases,
        sourceEventId: identity.sourceEventId,
      }));
    } finally {
      store.close();
    }
    return;
  }
  if (["history", "revise", "seal", "unseal"].includes(command ?? "")) {
    if (!value || args.length !== (command === "revise" ? 3 : 2)) throw new Error(help);
    const store = new SqliteMoteMemoryStore(resolve(vault, "memory.sqlite"));
    try {
      const snapshot = store.read();
      const record = foldMoteMemoryEvents(snapshot.memoryEvents).records.find(r => r.memoryId === value);
      if (!record) throw new Error("unknown_memory");
      if (command === "history") {
        console.log(JSON.stringify({
          content: snapshot.memoryEvents.filter(e => e.event.memoryId === value),
          governance: snapshot.governanceEvents.filter(e => "memoryId" in e.event && e.event.memoryId === value),
        }, null, 2));
        return;
      }
      const occurredAt = new Date().toISOString();
      const eventId = randomUUID();
      const result = command === "revise"
        ? store.appendMemory([{ schemaVersion: 1, occurredAt, eventId, event: {
            type: "memory_revised", memoryId: value, revisionId: randomUUID(), revisionKind: "correction",
            content: args[2]!.trim(), scope: record.scope, visibility: record.visibility,
            evidence: { kind: "owner_statement", source: { kind: "manual_entry", entryId: eventId } },
          } }])
        : store.appendGovernance([{ occurredAt, eventId, actor: { kind: "owner" },
            event: { type: command === "seal" ? "sealed" : "unsealed", memoryId: value } }]);
      if (result.status === "rejected") throw new Error(JSON.stringify(result.issues));
      console.log(JSON.stringify({ command, memoryId: value }));
    } finally {
      store.close();
    }
    return;
  }
  if (args.length !== 2 || !value || value.length > 2000 ||
      !["remember", "retire", "confirm", "follow", "pause", "resume"].includes(command ?? "")) {
    throw new Error(help);
  }
  mkdirSync(vault, { recursive: true, mode: 0o700 });
  const occurredAt = new Date().toISOString();
  const eventId = randomUUID();
  if (command === "remember" || command === "retire" || command === "confirm") {
    const store = new SqliteMoteMemoryStore(resolve(vault, "memory.sqlite"));
    try {
      const memoryId = command === "remember" ? randomUUID() : value;
      if (command === "confirm") {
        const pending = foldMoteMemoryEvents(store.read().memoryEvents).records.find(
          record => record.memoryId === value && record.lifecycle === "active");
        if (!pending) throw new Error("Unknown or inactive memory ID");
        const result = store.appendGovernance([{ eventId, occurredAt, actor: { kind: "owner" },
          event: { type: "owner_confirmed", memoryId } }]);
        if (result.status === "rejected") {
          throw new Error(JSON.stringify(result.issues));
        }
        console.log(JSON.stringify({ command, memoryId }));
        return;
      }
      const result = command === "retire"
        ? store.appendMemory([{ schemaVersion: 1, eventId, occurredAt,
            event: { type: "memory_deactivated", memoryId } }])
        : store.appendNewMemoryGuarded(
            { schemaVersion: 1, eventId, occurredAt, event: {
              type: "memory_created", memoryId, content: value, scope: { kind: "global" },
              visibility: { kind: "shared" }, evidence: { kind: "owner_statement",
                source: { kind: "manual_entry", entryId: eventId } },
            } },
            [{ eventId: randomUUID(), occurredAt, actor: { kind: "owner" },
              event: { type: "owner_confirmed", memoryId } }],
            occurredAt,
          );
      if (result.status === "rejected") throw new Error(JSON.stringify(result.issues));
      if (result.status === "duplicate") {
        console.log(JSON.stringify({ command, status: "duplicate", memoryId: result.memoryId }));
        return;
      }
      if (result.status === "owner_review") {
        console.log(JSON.stringify({
          command,
          status: "owner_review",
          memoryIds: result.memoryIds,
          reason: result.reason,
        }));
        return;
      }
      console.log(JSON.stringify({ command, memoryId }));
    } finally {
      store.close();
    }
    return;
  }
  const store = new SqliteMoteInterestStore(resolve(vault, "interests.sqlite"));
  try {
    const interest = command === "follow" ? createOwnerInterest(value) : undefined;
    const interestId = interest?.id ?? value;
    const result = store.append([{ schemaVersion: 1, eventId, occurredAt,
      event: interest
        ? { type: "interest_created", interestId, topic: interest.topic, origin: interest.origin }
        : { type: "interest_status_changed", interestId, status: command === "pause" ? "paused" : "active" },
    }]);
    if (result.status === "rejected") throw new Error(JSON.stringify(result.issues));
    console.log(JSON.stringify({ command, interestId }));
  } finally {
    store.close();
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
