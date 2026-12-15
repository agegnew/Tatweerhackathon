// The orders board: which column an order sits in, and what moving it to another column means. Mirrors the backend
// ORDER_TRANSITIONS table (the server stays decisive: a refused move puts the card back and says why).
import type { Order } from '@liwa/api-client';
import { canCancelOrder, isDeliveryMode, isHubMode, type EvidenceKind, type ToStatus } from './transitions';

export const BOARD_COLUMNS = ['new', 'preparing', 'ready', 'done', 'cancelled'] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

type OrderLike = Pick<Order, 'channel' | 'status'> & { fulfillment: Pick<Order['fulfillment'], 'mode'> };

export function columnOf(o: Pick<Order, 'status'>): BoardColumn {
  switch (o.status) {
    case 'CONFIRMED':
      return 'new';
    case 'PREPARING':
      return 'preparing';
    case 'READY':
    case 'SHIPPED':
      return 'ready';
    case 'COMPLETED':
      return 'done';
    default:
      return 'cancelled';
  }
}

export interface BoardMove {
  toStatus: ToStatus;
  /** Completion evidence the API requires. */
  evidence?: EvidenceKind;
  /** Cancelling asks for a reason first. */
  needsReason?: boolean;
}

/** What dropping this order on `to` does, or null when that move is not allowed (orders never go back). */
export function moveFor(o: OrderLike, to: BoardColumn): BoardMove | null {
  if (o.status === 'COMPLETED' || o.status === 'CANCELLED' || columnOf(o) === to) return null;
  if (to === 'cancelled') return canCancelOrder(o) ? { toStatus: 'CANCELLED', needsReason: true } : null;
  const handover = o.fulfillment.mode === 'HANDOVER';
  if (to === 'done') {
    // Box items in a hub mode are completed by the hub, not the shop.
    if (isHubMode(o)) return null;
    if (handover) return o.status === 'CONFIRMED' ? { toStatus: 'COMPLETED', evidence: 'handover' } : null;
    return { toStatus: 'COMPLETED', evidence: isDeliveryMode(o) ? 'delivered' : 'collected' };
  }
  if (handover || o.status === 'SHIPPED') return null;
  if (to === 'preparing') return o.status === 'CONFIRMED' ? { toStatus: 'PREPARING' } : null;
  if (to === 'ready') return o.status === 'CONFIRMED' || o.status === 'PREPARING' ? { toStatus: 'READY' } : null;
  return null;
}

/** The columns this order may move to, in board order. */
export function targetsFor(o: OrderLike): BoardColumn[] {
  return BOARD_COLUMNS.filter((c) => moveFor(o, c) !== null);
}
