// Pure step rules for the order progress (FE-029). The step comes from `order.status` only; a PICKUP order the
// merchant marked SHIPPED shows as Ready (gap G7).
import type { Order } from './types';

export type StepKey = 'paid' | 'handedOver' | 'confirmed' | 'preparing' | 'readyForPickup' | 'collected' | 'ready' | 'onTheWay' | 'delivered';

export const STEPS: Record<string, readonly StepKey[]> = {
  HANDOVER: ['paid', 'handedOver'],
  PICKUP: ['confirmed', 'preparing', 'readyForPickup', 'collected'],
  MERCHANT_DELIVERY: ['confirmed', 'preparing', 'ready', 'onTheWay', 'delivered'],
};

export const BOX_MODES = new Set(['HUB_PICKUP', 'HUB_DELIVERY', 'SPLIT_SHIPPING']);

/** Pure: index of the current step for a mode and status, or -1 when this pair has no step (unknown → no tracking). */
export function stepIndex(mode: string, status: string): number {
  const steps = STEPS[mode];
  if (!steps) return -1;
  const last = steps.length - 1;
  if (status === 'COMPLETED') return last;
  if (mode === 'HANDOVER') return ['CONFIRMED', 'PREPARING', 'READY'].includes(status) ? 0 : -1;
  const at: Record<string, number> = { CONFIRMED: 0, PREPARING: 1, READY: 2, SHIPPED: mode === 'PICKUP' ? 2 : 3 };
  return at[status] ?? -1;
}

/** Shown while the customer still has to collect at the counter. */
export function showsReference(order: Order): boolean {
  const mode = order.fulfillment?.mode ?? (order.channel === 'IN_STORE' ? 'HANDOVER' : '');
  if (mode !== 'HANDOVER' && mode !== 'PICKUP') return false;
  return ['CONFIRMED', 'PREPARING', 'READY'].includes(order.status) || (mode === 'PICKUP' && order.status === 'SHIPPED');
}
