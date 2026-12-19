import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';

export interface LiveSale {
  id: string;
  businessId: string;
  businessName: { en: string; ar?: string };
  category: string;
  coordinates: { latitude: number; longitude: number };
  channel: 'IN_STORE' | 'ONLINE' | 'BOX';
  /** The shop brings it to the customer's home. An online order can also be collected at the stall. */
  homeDelivery: boolean;
  simulated: boolean;
  /** Demo shops only; null for a real shop. */
  amountMinor: number | null;
  paidAt: string;
}

export interface LiveSales {
  serverNow: string;
  /**
   * `totalMinor` is null as soon as one real shop sold today: on a live screen the total jumps with every sale, so it
   * would give that shop's amount away.
   */
  today: { totalMinor: number | null; orders: number; shops: number; hasSimulated: boolean };
  /** Newest first. */
  sales: LiveSale[];
}

export const LIVE_SALES_LIMIT = 12;

/**
 * Orders paid in region $1 since its own local midnight, at shops and locations visitors can see. The list and the
 * day's numbers come from one statement, so they always match. No customer column is read.
 */
const LIVE_SALES_SQL = `
WITH paid AS (
  SELECT o.id, o.business_id, b.name_en, b.name_ar, b.category, b.is_demo, o.channel, o.total_minor, o.created_at,
         o.assurance = 'SIMULATED' AS simulated, br.location
    FROM regions r
    JOIN businesses b ON b.region_id = r.id AND b.status = 'VERIFIED'
    JOIN orders o ON o.business_id = b.id
    JOIN branches br ON br.id = o.branch_id AND br.status = 'ACTIVE'
   WHERE r.id = $1
     AND o.created_at >= date_trunc('day', now() AT TIME ZONE r.timezone) AT TIME ZONE r.timezone
     AND o.status <> 'CANCELLED' AND o.financial_status <> 'REFUNDED'
), latest AS (
  SELECT * FROM paid ORDER BY created_at DESC, id DESC LIMIT $2
)
SELECT
  now() AS "serverNow",
  (SELECT count(*) FROM paid)::int AS orders,
  (SELECT count(DISTINCT business_id) FROM paid)::int AS shops,
  (SELECT COALESCE(bool_or(simulated), false) FROM paid) AS "hasSimulated",
  (SELECT CASE WHEN COALESCE(bool_and(is_demo), true) THEN COALESCE(sum(total_minor), 0) END FROM paid)::bigint AS "totalMinor",
  (SELECT COALESCE(json_agg(json_build_object(
      'id', id, 'businessId', business_id, 'nameEn', name_en, 'nameAr', name_ar, 'category', category,
      'latitude', ST_Y(location::geometry), 'longitude', ST_X(location::geometry), 'channel', channel, 'simulated', simulated,
      'homeDelivery', EXISTS (SELECT 1 FROM fulfillments f WHERE f.order_id = latest.id AND f.mode = 'MERCHANT_DELIVERY'),
      'amountMinor', CASE WHEN is_demo THEN total_minor END, 'paidAt', created_at) ORDER BY created_at DESC, id DESC), '[]'::json)
     FROM latest) AS sales`;

interface Row {
  serverNow: Date;
  orders: number;
  shops: number;
  hasSimulated: boolean;
  totalMinor: number | string | null;
  sales: {
    id: string;
    businessId: string;
    nameEn: string;
    nameAr: string | null;
    category: string;
    latitude: number;
    longitude: number;
    channel: LiveSale['channel'];
    homeDelivery: boolean;
    simulated: boolean;
    amountMinor: number | null;
    paidAt: string;
  }[];
}

@Injectable()
export class LiveSalesQueries {
  constructor(private readonly db: Db) {}

  async load(regionId: string): Promise<LiveSales> {
    const row = await this.db.one<Row>(LIVE_SALES_SQL, [regionId, LIVE_SALES_LIMIT]);
    return {
      serverNow: new Date(row.serverNow).toISOString(),
      today: {
        totalMinor: row.totalMinor === null ? null : Number(row.totalMinor),
        orders: row.orders,
        shops: row.shops,
        hasSimulated: row.hasSimulated,
      },
      sales: row.sales.map(({ nameEn, nameAr, latitude, longitude, paidAt, ...sale }) => ({
        ...sale,
        businessName: { en: nameEn, ...(nameAr ? { ar: nameAr } : {}) },
        coordinates: { latitude, longitude },
        paidAt: new Date(paidAt).toISOString(),
      })),
    };
  }
}
