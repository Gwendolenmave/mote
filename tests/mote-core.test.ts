import assert from "node:assert/strict";
import test from "node:test";

import { createOwnerInterest } from "../core/domain/interest.js";
import { buildMoteTurnEnvelope } from "../core/services/mote-core.js";

const prompts = {
  base: [
    { id: "identity", content: "You are Arti." },
    { id: "style", content: "Be clear and concrete." },
  ],
  modes: {
    "study-mode": { id: "study-mode", content: "Focus on learning." },
  },
};

function contextDeps() {
  const interest = createOwnerInterest("AI agent infrastructure");
  return {
    memory: {
      read() {
        return {
          priors: [{ key: "identity", version: 1, body: "same user" }],
          fragments: [],
          memories: [{
            id: "memory-1",
            title: "project",
            body: "building Mote",
            scope: { kind: "project" as const },
            confidence: "explicit",
            sourcePointer: "turn:1",
          }],
        };
      },
    },
    current: {
      read() {
        return [{
          id: "current-1",
          value: "hackathon preparation",
          validFrom: "2026-12-02T00:00:00.000Z",
          validUntil: null,
          sourceMessageId: "message-1",
          sourceTurnId: "turn-1",
          supersedes: null,
        }];
      },
    },
    interests: {
      read() {
        return [interest];
      },
    },
  };
}

test("different AI clients can consume byte-equivalent user context", async () => {
  const deps = {
    prompts,
    context: contextDeps(),
    readings: { read: () => [] },
  };

  const clientA = await buildMoteTurnEnvelope(
    { query: "What am I working on?", nowIso: "2026-12-02T12:00:00.000Z" },
    deps,
  );
  const clientB = await buildMoteTurnEnvelope(
    { query: "What am I working on?", nowIso: "2026-12-02T12:00:00.000Z" },
    deps,
  );

  assert.deepEqual(clientA.context, clientB.context);
  assert.equal(clientA.prompt.sha256, clientB.prompt.sha256);
});

test("temporary mode changes prompt identity but not user-owned context", async () => {
  const deps = {
    prompts,
    context: contextDeps(),
    readings: { read: () => [] },
  };

  const base = await buildMoteTurnEnvelope(
    { query: "Explain this", nowIso: "2026-12-02T12:00:00.000Z" },
    deps,
  );
  const study = await buildMoteTurnEnvelope(
    {
      query: "Explain this",
      nowIso: "2026-12-02T12:00:00.000Z",
      activeModes: ["study-mode"],
    },
    deps,
  );

  assert.notEqual(base.prompt.sha256, study.prompt.sha256);
  assert.deepEqual(base.context, study.context);
});

test("interest reading degradation does not erase healthy memory/current context", async () => {
  const envelope = await buildMoteTurnEnvelope(
    { query: "status", nowIso: "2026-12-02T12:00:00.000Z" },
    {
      prompts,
      context: contextDeps(),
      readings: {
        read() {
          throw new Error("fixture");
        },
      },
    },
  );

  assert.equal(envelope.context.memory.status, "ok");
  assert.equal(envelope.context.current.status, "ok");
  assert.equal(envelope.context.interests.status, "ok");
  assert.equal(envelope.interestContext.status, "degraded");
  assert.equal(envelope.interestContext.value, null);
});

test("interest reader failure is explicit and isolated", async () => {
  const deps = contextDeps();
  const envelope = await buildMoteTurnEnvelope(
    { query: "status", nowIso: "2026-12-02T12:00:00.000Z" },
    {
      prompts,
      context: {
        ...deps,
        interests: {
          read() {
            throw new Error("fixture");
          },
        },
      },
      readings: { read: () => [] },
    },
  );

  assert.equal(envelope.context.memory.status, "ok");
  assert.equal(envelope.context.current.status, "ok");
  assert.equal(envelope.context.interests.status, "degraded");
  assert.equal(envelope.interestContext.status, "degraded");
});
