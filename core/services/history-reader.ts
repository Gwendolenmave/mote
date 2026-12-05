import type { MoteEvidenceScope, MoteEvidenceMessage, MoteInteractionRecord } from "../domain/interaction-evidence.js";

export interface MoteHistoryTemporalRange {
  readonly start: string;
  readonly end: string;
}

export interface MoteHistoryQuery {
  readonly text?: string;
  readonly conversationId?: string;
  readonly turnId?: string;
  readonly messageId?: string;
  readonly temporalRange?: MoteHistoryTemporalRange;
  readonly scope?: MoteEvidenceScope;
  readonly maxTurns: number;
  readonly maxChars: number;
}

export interface MoteHistoryExcerpt {
  readonly interactionId: string;
  readonly source: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly occurredAt: string;
  readonly sourceRevision: string;
  readonly sourceDigest: string;
  readonly scope: MoteEvidenceScope;
  readonly userMessage: MoteEvidenceMessage;
  readonly assistantMessage: MoteEvidenceMessage;
}

export interface MoteHistoryResult {
  readonly query: MoteHistoryQuery;
  readonly qualified: true;
  readonly excerpts: readonly MoteHistoryExcerpt[];
  readonly charsUsed: number;
}

export interface MoteHistorySource {
  readInteractions(): readonly MoteInteractionRecord[];
}

function scopeKey(scope: MoteEvidenceScope): string {
  return JSON.stringify(scope);
}

function instant(value: unknown, code: string): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || new Date(Date.parse(value)).toISOString() !== value) throw new Error(code);
  return value;
}

function boundedText(value: unknown, code: string, max: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || Array.from(value).length > max) throw new Error(code);
  return value.trim();
}

function positiveInteger(value: unknown, fallback: number, max: number, code: string): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > max) throw new Error(code);
  return Number(value);
}

export function parseMoteHistoryQuery(value: Record<string, unknown>): MoteHistoryQuery {
  const allowed = new Set(["text", "conversationId", "turnId", "messageId", "temporalRange", "scope", "maxTurns", "maxChars"]);
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error("mote_history_unknown_field");
  const text = value["text"] === undefined ? undefined : boundedText(value["text"], "mote_history_text_invalid", 4_000);
  const conversationId = value["conversationId"] === undefined ? undefined : boundedText(value["conversationId"], "mote_history_conversation_invalid", 512);
  const turnId = value["turnId"] === undefined ? undefined : boundedText(value["turnId"], "mote_history_turn_invalid", 512);
  const messageId = value["messageId"] === undefined ? undefined : boundedText(value["messageId"], "mote_history_message_invalid", 512);
  const rangeValue = value["temporalRange"];
  let temporalRange: MoteHistoryTemporalRange | undefined;
  if (rangeValue !== undefined) {
    if (typeof rangeValue !== "object" || rangeValue === null || Array.isArray(rangeValue)) throw new Error("mote_history_range_invalid");
    const range = rangeValue as Record<string, unknown>;
    const start = instant(range["start"], "mote_history_range_invalid");
    const end = instant(range["end"], "mote_history_range_invalid");
    if (Date.parse(end) <= Date.parse(start)) throw new Error("mote_history_range_invalid");
    temporalRange = { start, end };
  }
  const scopeValue = value["scope"];
  let scope: MoteEvidenceScope | undefined;
  if (scopeValue !== undefined) {
    if (typeof scopeValue !== "object" || scopeValue === null || Array.isArray(scopeValue)) throw new Error("mote_history_scope_invalid");
    const candidate = scopeValue as Record<string, unknown>;
    if (candidate["kind"] === "global") scope = { kind: "global" };
    else if ((candidate["kind"] === "project" || candidate["kind"] === "domain") && typeof candidate["id"] === "string" && candidate["id"].trim().length > 0 && candidate["id"].length <= 256) scope = { kind: candidate["kind"], id: candidate["id"].trim() };
    else throw new Error("mote_history_scope_invalid");
  }
  if (text === undefined && conversationId === undefined && turnId === undefined && messageId === undefined && temporalRange === undefined) throw new Error("mote_history_selector_required");
  return {
    ...(text === undefined ? {} : { text }),
    ...(conversationId === undefined ? {} : { conversationId }),
    ...(turnId === undefined ? {} : { turnId }),
    ...(messageId === undefined ? {} : { messageId }),
    ...(temporalRange === undefined ? {} : { temporalRange }),
    ...(scope === undefined ? {} : { scope }),
    maxTurns: positiveInteger(value["maxTurns"], 8, 64, "mote_history_max_turns_invalid"),
    maxChars: positiveInteger(value["maxChars"], 8_000, 50_000, "mote_history_max_chars_invalid"),
  };
}

function messageText(message: MoteEvidenceMessage): string {
  return message.kind === "text" ? message.content : "";
}

function normalized(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("en-US");
}

export function readMoteHistory(source: MoteHistorySource, query: MoteHistoryQuery): MoteHistoryResult {
  const targetScope = query.scope ?? { kind: "global" as const };
  const text = query.text === undefined ? undefined : normalized(query.text);
  const sorted = source.readInteractions()
    .filter((record) => record.lifecycle === "active")
    .filter((record) => scopeKey(record.snapshot.scope) === scopeKey(targetScope))
    .filter((record) => query.conversationId === undefined || record.snapshot.identity.conversationId === query.conversationId)
    .filter((record) => query.turnId === undefined || record.snapshot.identity.turnId === query.turnId)
    .filter((record) => query.messageId === undefined || record.snapshot.userMessage.messageId === query.messageId || record.snapshot.assistantMessage.messageId === query.messageId)
    .filter((record) => query.temporalRange === undefined || (
      Date.parse(record.snapshot.userMessage.occurredAt) >= Date.parse(query.temporalRange.start) &&
      Date.parse(record.snapshot.userMessage.occurredAt) < Date.parse(query.temporalRange.end)
    ))
    .filter((record) => text === undefined || normalized(messageText(record.snapshot.userMessage)).includes(text) || normalized(messageText(record.snapshot.assistantMessage)).includes(text))
    .sort((left, right) => left.snapshot.userMessage.occurredAt.localeCompare(right.snapshot.userMessage.occurredAt) || left.snapshot.identity.turnId.localeCompare(right.snapshot.identity.turnId));
  const excerpts: MoteHistoryExcerpt[] = [];
  let charsUsed = 0;
  for (const record of sorted) {
    if (excerpts.length >= query.maxTurns) break;
    const size = Array.from(messageText(record.snapshot.userMessage)).length + Array.from(messageText(record.snapshot.assistantMessage)).length;
    if (charsUsed + size > query.maxChars) continue;
    excerpts.push({
      interactionId: record.interactionId,
      source: record.snapshot.identity.source,
      conversationId: record.snapshot.identity.conversationId,
      turnId: record.snapshot.identity.turnId,
      occurredAt: record.snapshot.userMessage.occurredAt,
      sourceRevision: record.snapshot.sourceRevision,
      sourceDigest: record.snapshot.sourceDigest,
      scope: record.snapshot.scope,
      userMessage: record.snapshot.userMessage,
      assistantMessage: record.snapshot.assistantMessage,
    });
    charsUsed += size;
  }
  return { query, qualified: true, excerpts, charsUsed };
}
