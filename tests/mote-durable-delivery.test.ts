import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { buildAgentActivityIdentity, type AgentActivityRecord } from "../core/domain/agent-activity.js";
import { MoteDurableDelivery } from "../adapters/delivery/mote-durable-delivery.js";
import { MoteFileDeliveryPort } from "../adapters/delivery/file-delivery-port.js";
import { SqliteMoteDeliveryStore } from "../adapters/delivery/sqlite/mote-delivery-store.js";

const NOW = "2026-12-05T00:00:00.000Z";

function activity(id: string): AgentActivityRecord {
  return {
    schemaVersion: 1,
    identity: buildAgentActivityIdentity({ agentId: "arti", source: "general-wake", conversationId: "wake", externalTurnKey: id, jobId: "wake" }),
    occurredAt: NOW,
    kind: "write",
    scope: { kind: "global" },
    note: null,
    continuation: null,
    delivery: { kind: "send", reason: null, text: "bounded proactive output" },
    contextRefs: [],
    operationRefs: [],
  };
}

test("delivery ACK loss reconciles delivered bytes without a second send", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-delivery-ack-loss-"));
  const store = new SqliteMoteDeliveryStore(join(root, "delivery.sqlite"));
  const record = activity("wake-1");
  const views = { readActivityViews: () => [{ record }] };
  let sends = 0;
  const first = new MoteDurableDelivery(store, views, {
    send: async () => {
      sends += 1;
      throw new Error("receipt_ack_lost_after_bytes_delivered");
    },
    reconcile: async () => ({ status: "unknown" as const }),
  });
  try {
    first.accept(record);
    await assert.rejects(first.tick());
    assert.equal(store.listPending()[0]?.state, "attempted");
    const restarted = new MoteDurableDelivery(store, views, {
      send: async () => {
        sends += 1;
        return { status: "delivered" as const };
      },
      reconcile: async () => ({ status: "delivered" as const, providerReceipt: "provider-receipt-1" }),
    });
    const settled = await restarted.tick();
    assert.equal(settled?.state, "receipt_committed");
    assert.equal(sends, 1);
    restarted.close();
  } finally {
    try { first.close(); } catch {}
    rmSync(root, { recursive: true, force: true });
  }
});

test("NO_SEND activity never enters the delivery control lane", () => {
  const root = mkdtempSync(join(tmpdir(), "mote-delivery-no-send-"));
  const store = new SqliteMoteDeliveryStore(join(root, "delivery.sqlite"));
  const record = { ...activity("wake-no-send"), delivery: { kind: "no_send" as const, reason: "NO_ACTION", text: null } };
  try {
    const controller = new MoteDurableDelivery(store, { readActivityViews: () => [{ record }] }, {
      send: async () => ({ status: "failed" as const, error: "must_not_send" }),
      reconcile: async () => ({ status: "not_sent" as const }),
    });
    assert.equal(controller.accept(record), null);
    assert.equal(controller.status().length, 0);
    controller.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("file DeliveryPort reconciles bytes after a delivery ledger acknowledgement loss", async () => {
  const root = mkdtempSync(join(tmpdir(), "mote-file-delivery-"));
  const port = new MoteFileDeliveryPort(join(root, "outbox", "delivery.jsonl"));
  const first = await port.send({ deliveryId: "delivery-1", activityId: "activity-1", text: "one file delivery" });
  assert.equal(first.status, "delivered");
  const reconciled = await port.reconcile({ deliveryId: "delivery-1", activityId: "activity-1" });
  assert.equal(reconciled.status, "delivered");
  const retry = await port.send({ deliveryId: "delivery-1", activityId: "activity-1", text: "one file delivery" });
  assert.equal(retry.status, "delivered");
  rmSync(root, { recursive: true, force: true });
});
