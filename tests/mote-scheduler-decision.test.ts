import assert from "node:assert/strict";
import test from "node:test";

import { OpenAICompatibleDecisionProvider } from "../adapters/scheduler/openai-compatible-decision.js";

test("OpenAI-compatible scheduler adapter returns one bounded JSON object", async () => {
  let request: RequestInit | undefined;
  const provider = new OpenAICompatibleDecisionProvider({
    endpoint: "https://model.example.test/v1/chat/completions",
    model: "fixture-model",
    apiKey: "secret",
    fetchImpl: async (_url, init) => {
      request = init;
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              decision: "DEFER",
            }),
          },
        }],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  assert.deepEqual(
    await provider.ask("Choose.", { topic: "birds" }),
    { decision: "DEFER" },
  );
  assert.equal(
    (request?.headers as Record<string, string>)["authorization"],
    "Bearer secret",
  );
  const body = JSON.parse(String(request?.body)) as {
    model: string;
    response_format: { type: string };
  };
  assert.equal(body.model, "fixture-model");
  assert.deepEqual(body.response_format, { type: "json_object" });
});

test("scheduler adapter fails closed on non-JSON model content", async () => {
  const provider = new OpenAICompatibleDecisionProvider({
    endpoint: "http://127.0.0.1:8080/v1/chat/completions",
    model: "local-model",
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{
        message: { content: "not-json" },
      }],
    })),
  });

  await assert.rejects(
    () => provider.ask("Choose.", {}),
    /mote_scheduler_model_content_invalid_json/u,
  );
});
