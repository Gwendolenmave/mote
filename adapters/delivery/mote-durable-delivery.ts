import { createHash } from "node:crypto";

import type { AgentActivityRecord } from "../../core/domain/agent-activity.js";
import type { MoteDeliveryPort } from "../../core/ports/delivery.js";
import { deriveMoteDeliveryId, SqliteMoteDeliveryStore, type MoteDeliveryRow } from "./sqlite/mote-delivery-store.js";

export interface MoteDeliveryActivityReader {
  readActivityViews(): readonly { readonly record: AgentActivityRecord }[];
}

export class MoteDurableDelivery {
  constructor(
    private readonly store: SqliteMoteDeliveryStore,
    private readonly activities: MoteDeliveryActivityReader,
    private readonly port: MoteDeliveryPort,
  ) {}

  accept(activity: AgentActivityRecord, acceptedAt = new Date().toISOString()): MoteDeliveryRow | null {
    if (activity.delivery.kind !== "send" || activity.delivery.text === null) return null;
    const contentSha256 = createHash("sha256").update(activity.delivery.text, "utf8").digest("hex");
    return this.store.accept({ activityId: activity.identity.activityId, contentSha256, acceptedAt });
  }

  async tick(nowIso = new Date().toISOString()): Promise<MoteDeliveryRow | null> {
    const pending = this.store.listPending()[0];
    if (pending === undefined) return null;
    const activity = this.activities.readActivityViews().find((view) => view.record.identity.activityId === pending.activityId)?.record;
    if (activity === undefined || activity.delivery.kind !== "send" || activity.delivery.text === null) {
      return this.store.markFailed(pending.deliveryId, "activity_delivery_payload_missing");
    }
    if (pending.state === "attempted") {
      const reconciled = await this.port.reconcile({ deliveryId: pending.deliveryId, activityId: pending.activityId });
      if (reconciled.status === "delivered") {
        this.store.markDelivered(pending.deliveryId, nowIso, reconciled.providerReceipt);
        return this.store.markReceiptCommitted(pending.deliveryId, nowIso);
      }
      if (reconciled.status === "unknown") return pending;
    }
    this.store.markAttempted(pending.deliveryId, nowIso);
    const result = await this.port.send({ deliveryId: pending.deliveryId, activityId: pending.activityId, text: activity.delivery.text });
    if (result.status === "failed") return this.store.markFailed(pending.deliveryId, result.error);
    if (result.status === "accepted") return this.store.read(pending.deliveryId);
    this.store.markDelivered(pending.deliveryId, nowIso, result.providerReceipt);
    return this.store.markReceiptCommitted(pending.deliveryId, nowIso);
  }

  supersede(activityId: string, reason = "user_preempted"): MoteDeliveryRow | null {
    const activity = this.activities.readActivityViews().find((view) => view.record.identity.activityId === activityId)?.record;
    if (activity === undefined || activity.delivery.kind !== "send" || activity.delivery.text === null) return null;
    const contentSha256 = createHash("sha256").update(activity.delivery.text, "utf8").digest("hex");
    return this.store.supersede(deriveMoteDeliveryId(activityId, contentSha256), reason);
  }

  status(): readonly MoteDeliveryRow[] {
    return this.store.listPending();
  }

  close(): void {
    this.store.close();
  }
}

