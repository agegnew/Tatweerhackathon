// Folds the visitor's order list so the shop parts of one Liwa Box (same `orderGroupId`) become one row. There is no
// GET /me/order-groups; the parts carry the group id (verified on /v1/me/orders). Pure, unit-tested.
export interface FoldableOrder {
  id: string;
  channel?: string;
  status?: string;
  orderGroupId?: string | null;
  money?: { totalMinor: number };
}

export interface BoxOrderGroupRow<T extends FoldableOrder = FoldableOrder> {
  kind: 'box';
  groupId: string;
  orders: T[];
  totalMinor: number;
  /** The least advanced part's status (what the visitor is still waiting for). */
  status: string;
}

export type FoldedOrder<T extends FoldableOrder> = { kind: 'order'; order: T } | BoxOrderGroupRow<T>;

const PROGRESS = ['CONFIRMED', 'PREPARING', 'READY', 'SHIPPED', 'COMPLETED'];

function lowestStatus(statuses: string[]): string {
  const live = statuses.filter((s) => s !== 'CANCELLED');
  if (live.length === 0) return 'CANCELLED';
  return live.reduce((low, s) => {
    const a = PROGRESS.indexOf(low);
    const c = PROGRESS.indexOf(s);
    return c !== -1 && (a === -1 || c < a) ? s : low;
  });
}

/** Keeps the list order; a box appears where its first part appears. Orders without a group pass through. */
export function foldBoxOrders<T extends FoldableOrder>(orders: readonly T[]): FoldedOrder<T>[] {
  const out: FoldedOrder<T>[] = [];
  const groups = new Map<string, BoxOrderGroupRow<T>>();
  for (const order of orders) {
    const groupId = order.orderGroupId;
    if (!groupId) {
      out.push({ kind: 'order', order });
      continue;
    }
    let group = groups.get(groupId);
    if (!group) {
      group = { kind: 'box', groupId, orders: [], totalMinor: 0, status: 'CONFIRMED' };
      groups.set(groupId, group);
      out.push(group);
    }
    group.orders.push(order);
    group.totalMinor += order.money?.totalMinor ?? 0;
    group.status = lowestStatus(group.orders.map((o) => o.status ?? 'CONFIRMED'));
  }
  return out;
}
