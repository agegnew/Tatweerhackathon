// What the merchant can do next with an order (biz-sell §2.4), mirroring the backend ORDER_TRANSITIONS table. The
// backend stays decisive: a 409 INVALID_TRANSITION refetches the order and shows the step it allows.
import type { Order } from '@liwa/api-client';

export type OrderStatus = Order['status'];
export type FulfillmentMode = Order['fulfillment']['mode'];
export type ToStatus = 'PREPARING' | 'READY' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED';

export type ActionKey = 'handedOver' | 'startPreparing' | 'readyPickup' | 'collected' | 'readySend' | 'markSent' | 'delivered' | 'handedHub';

/** Evidence text sent with a completion (required by the API, stored for audit; never shown back as UI copy). */
export type EvidenceKind = 'handover' | 'collected' | 'delivered';

export interface OrderAction {
  key: ActionKey;
  toStatus: ToStatus;
  evidence?: EvidenceKind;
  /** SHIPPED needs a delivery reference typed by the merchant. */
  needsCarrierRef?: boolean;
}

type OrderLike = Pick<Order, 'channel' | 'status'> & { fulfillment: Pick<Order['fulfillment'], 'mode'> };

const HUB_MODES: ReadonlySet<FulfillmentMode> = new Set(['HUB_PICKUP', 'HUB_DELIVERY']);
const DELIVERY_MODES: ReadonlySet<FulfillmentMode> = new Set(['MERCHANT_DELIVERY', 'SPLIT_SHIPPING']);

export const isHubMode = (o: OrderLike) => o.channel === 'BOX' && HUB_MODES.has(o.fulfillment.mode);
export const isDeliveryMode = (o: OrderLike) => DELIVERY_MODES.has(o.fulfillment.mode);

/** The one primary action for this order, or null (finished, or waiting for the hub). */
export function primaryAction(o: OrderLike): OrderAction | null {
  const { status } = o;
  if (status === 'COMPLETED' || status === 'CANCELLED') return null;
  if (o.fulfillment.mode === 'HANDOVER') {
    return status === 'CONFIRMED' ? { key: 'handedOver', toStatus: 'COMPLETED', evidence: 'handover' } : null;
  }
  if (isHubMode(o)) {
    if (status === 'CONFIRMED') return { key: 'startPreparing', toStatus: 'PREPARING' };
    if (status === 'PREPARING') return { key: 'handedHub', toStatus: 'READY' };
    return null;
  }
  if (isDeliveryMode(o)) {
    if (status === 'CONFIRMED') return { key: 'startPreparing', toStatus: 'PREPARING' };
    if (status === 'PREPARING') return { key: 'readySend', toStatus: 'READY' };
    if (status === 'READY') return { key: 'markSent', toStatus: 'SHIPPED', needsCarrierRef: true };
    if (status === 'SHIPPED') return { key: 'delivered', toStatus: 'COMPLETED', evidence: 'delivered' };
    return null;
  }
  // PICKUP
  if (status === 'CONFIRMED') return { key: 'startPreparing', toStatus: 'PREPARING' };
  if (status === 'PREPARING') return { key: 'readyPickup', toStatus: 'READY' };
  if (status === 'READY') return { key: 'collected', toStatus: 'COMPLETED', evidence: 'collected' };
  return null;
}

/** A box child that is READY in a hub mode: the hub completes it, the merchant has nothing left to do. */
export function waitingForHub(o: OrderLike): boolean {
  return isHubMode(o) && (o.status === 'READY' || o.status === 'SHIPPED');
}

/** Cancel is offered while the order is still open at the shop (the API refuses it after SHIPPED). */
export function canCancelOrder(o: OrderLike): boolean {
  return o.status === 'CONFIRMED' || o.status === 'PREPARING' || o.status === 'READY';
}

export type StatusLabelKey = 'handOver' | 'new' | 'PREPARING' | 'READY' | 'readyHub' | 'readySend' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED';

/** Merchant wording of an order status ("Hand over", "New", "Ready for pickup", "Handed to hub"…). */
export function statusLabelKey(o: OrderLike): StatusLabelKey {
  switch (o.status) {
    case 'CONFIRMED':
      return o.channel === 'IN_STORE' || o.fulfillment.mode === 'HANDOVER' ? 'handOver' : 'new';
    case 'READY':
      return isHubMode(o) ? 'readyHub' : isDeliveryMode(o) ? 'readySend' : 'READY';
    default:
      return o.status;
  }
}

/** Ready to hand over at the counter right now: a READY pickup, or a paid in-store sale waiting for handover. */
export function isCounterHandover(o: OrderLike): boolean {
  return (o.fulfillment.mode === 'PICKUP' && o.status === 'READY') || (o.fulfillment.mode === 'HANDOVER' && o.status === 'CONFIRMED');
}

/** Status filters of the Orders tabs (the API takes a comma list). */
export const ORDER_TABS = ['todo', 'done', 'cancelled', 'all'] as const;
export type OrderTab = (typeof ORDER_TABS)[number];

export function statusesFor(tab: OrderTab): string | undefined {
  switch (tab) {
    case 'todo':
      return 'CONFIRMED,PREPARING,READY,SHIPPED';
    case 'done':
      return 'COMPLETED';
    case 'cancelled':
      return 'CANCELLED';
    default:
      return undefined;
  }
}

export function parseTab(value: string | null | undefined): OrderTab {
  return (ORDER_TABS as readonly string[]).includes(value ?? '') ? (value as OrderTab) : 'todo';
}
