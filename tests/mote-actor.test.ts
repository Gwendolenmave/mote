import assert from "node:assert/strict";
import test from "node:test";
import { moteActorKey } from "../core/domain/mote-actor.js";

test("Mote actor keys preserve arbitrary agent identity", () => {
  assert.equal(moteActorKey({ kind: "owner" }), "owner");
  assert.equal(moteActorKey({ kind: "system" }), "system");
  assert.equal(moteActorKey({ kind: "agent", id: "claude.desktop" }), "agent:claude.desktop");
  assert.equal(moteActorKey({ kind: "agent", id: "chatgpt:work" }), "agent:chatgpt:work");
});

test("invalid Mote agent ids fail closed", () => {
  assert.throws(
    () => moteActorKey({ kind: "agent", id: "../secret" }),
    /mote_actor_invalid/u,
  );
  assert.throws(
    () => moteActorKey({ kind: "agent", id: "" }),
    /mote_actor_invalid/u,
  );
});
