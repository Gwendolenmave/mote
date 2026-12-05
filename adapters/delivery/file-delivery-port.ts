import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import type { MoteDeliveryPort, MoteDeliveryReconcileResult, MoteDeliveryTransportResult } from "../../core/ports/delivery.js";

interface FileDeliveryRecord {
  readonly schemaVersion: 1;
  readonly deliveryId: string;
  readonly activityId: string;
  readonly text: string;
  readonly deliveredAt: string;
}

function readRecords(path: string): readonly FileDeliveryRecord[] {
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8").split(/\r?\n/u).filter(Boolean);
  return lines.map((line) => {
    const value = JSON.parse(line) as FileDeliveryRecord;
    if (
      value.schemaVersion !== 1 ||
      typeof value.deliveryId !== "string" ||
      typeof value.activityId !== "string" ||
      typeof value.text !== "string" ||
      typeof value.deliveredAt !== "string"
    ) throw new Error("mote_file_delivery_record_invalid");
    return value;
  });
}

/** A local, user-owned DeliveryPort for product/runtime verification. */
export class MoteFileDeliveryPort implements MoteDeliveryPort {
  constructor(private readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
  }

  async send(input: { readonly deliveryId: string; readonly activityId: string; readonly text: string }): Promise<MoteDeliveryTransportResult> {
    const prior = readRecords(this.path).find((record) => record.deliveryId === input.deliveryId);
    if (prior !== undefined) return { status: "delivered", providerReceipt: prior.deliveryId };
    const record: FileDeliveryRecord = {
      schemaVersion: 1,
      deliveryId: input.deliveryId,
      activityId: input.activityId,
      text: input.text,
      deliveredAt: new Date().toISOString(),
    };
    appendFileSync(this.path, JSON.stringify(record) + "\n", "utf8");
    return { status: "delivered", providerReceipt: record.deliveryId };
  }

  async reconcile(input: { readonly deliveryId: string; readonly activityId: string }): Promise<MoteDeliveryReconcileResult> {
    const record = readRecords(this.path).find(
      (candidate) => candidate.deliveryId === input.deliveryId && candidate.activityId === input.activityId,
    );
    return record === undefined
      ? { status: "not_sent" }
      : { status: "delivered", providerReceipt: record.deliveryId };
  }
}
