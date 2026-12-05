export type MoteDeliveryTransportResult =
  | { readonly status: "delivered"; readonly providerReceipt?: string }
  | { readonly status: "accepted"; readonly providerReceipt?: string }
  | { readonly status: "failed"; readonly error: string };

export type MoteDeliveryReconcileResult =
  | { readonly status: "delivered"; readonly providerReceipt?: string }
  | { readonly status: "not_sent" }
  | { readonly status: "unknown"; readonly detail?: string };

export interface MoteDeliveryPort {
  send(input: {
    readonly deliveryId: string;
    readonly activityId: string;
    readonly text: string;
  }): Promise<MoteDeliveryTransportResult>;
  reconcile(input: {
    readonly deliveryId: string;
    readonly activityId: string;
  }): Promise<MoteDeliveryReconcileResult>;
}

