// What the live wall plays next. Pure, so it is easy to test.

export interface LiveSale {
  id: string;
  businessId: string;
  businessName: { en: string; ar?: string };
  category: string;
  coordinates: { latitude: number; longitude: number };
  channel: 'IN_STORE' | 'ONLINE' | 'BOX';
  homeDelivery: boolean;
  simulated: boolean;
  /** Null for a real shop: its sales are its own business. */
  amountMinor: number | null;
  paidAt: string;
}

/** `GET /v1/admin/regions/:regionId/live-sales` (not in the public contract yet). */
export interface LiveSales {
  serverNow: string;
  today: { totalMinor: number | null; orders: number; shops: number; hasSimulated: boolean };
  sales: LiveSale[];
}

/** The light needs this long to reach the shop; the numbers change when it lands. */
export const ARC_MS = 900;
export const PLAY_MS = 4200;
export const BUSY_PLAY_MS = 1600;

/** Sales to play, oldest first. On the first answer nothing is new: an old sale must never look like a new one. */
export function freshSales(seen: ReadonlySet<string> | null, sales: readonly LiveSale[]): LiveSale[] {
  if (seen === null) return [];
  return sales.filter((s) => !seen.has(s.id)).reverse();
}

/** When sales come in faster than the wall can show them, each one gets less time. */
export function playTime(waiting: number): number {
  return waiting > 2 ? BUSY_PLAY_MS : PLAY_MS;
}

/** The numbers and the list without the sales still on their way, so the counter moves when the light lands. */
export function shownNow(live: LiveSales, onTheWay: ReadonlySet<string>): LiveSales {
  const hidden = live.sales.filter((s) => onTheWay.has(s.id));
  if (hidden.length === 0) return live;
  const { totalMinor, orders } = live.today;
  return {
    ...live,
    today: {
      ...live.today,
      orders: orders - hidden.length,
      totalMinor: totalMinor === null ? null : totalMinor - hidden.reduce((sum, s) => sum + (s.amountMinor ?? 0), 0),
    },
    sales: live.sales.filter((s) => !onTheWay.has(s.id)),
  };
}
