import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { isUuid } from '../memberships/access.service';
import { OfferAudience } from './offer-terms';

export interface PayerIdentity {
  userId: string | null;
  guestSessionId: string | null;
}

const NO_CHECKOUT = '00000000-0000-0000-0000-000000000000';

/**
 * Shared SQL of the offers feature (owns `offers`, `offer_versions`, `offer_usages`).
 *
 * Documented read-only cross-feature reads (guide §3 rule 2), never written here:
 *  - `checkouts` (status/reservation expiry) to decide whether a RESERVED usage still holds capacity, so capacity of a
 *    cancelled/expired unpaid checkout is released immediately (BR-016) even before the release consumer runs;
 *  - audience evidence: `orders` (completed purchases → RETURNING_CUSTOMER), `passports`/`passport_programs`
 *    (PASSPORT_HOLDER) and `follows` (FOLLOWER) — actual platform evidence, never a merchant-assigned label.
 */
@Injectable()
export class OfferStore {
  constructor(private readonly db: Db) {}

  /** Latest version row per offer (optionally only published versions). */
  async latestVersions(offerIds: string[], publishedOnly = false): Promise<Map<string, Row>> {
    const ids = [...new Set(offerIds)].filter(isUuid);
    if (!ids.length) return new Map();
    const rows = await this.db.query(
      `SELECT DISTINCT ON (offer_id) * FROM offer_versions
        WHERE offer_id = ANY($1::uuid[]) AND (NOT $2::boolean OR published_at IS NOT NULL)
        ORDER BY offer_id, version DESC`,
      [ids, publishedOnly],
    );
    return new Map(rows.map((r) => [r.offer_id as string, r]));
  }

  async latestVersion(offerId: string, publishedOnly = false): Promise<Row | null> {
    return (await this.latestVersions([offerId], publishedOnly)).get(offerId) ?? null;
  }

  /** Locks the offer identity row: every capacity reservation and lifecycle change of an offer serializes here. */
  async lockOffer(offerId: string, businessId?: string): Promise<Row | null> {
    if (!this.db.inTransaction()) throw new Error('lockOffer must run inside a transaction');
    if (!isUuid(offerId)) return null;
    return this.db.maybeOne(`SELECT * FROM offers WHERE id = $1 AND ($2::uuid IS NULL OR business_id = $2::uuid) FOR UPDATE`, [
      offerId,
      businessId ?? null,
    ]);
  }

  /**
   * Usages currently holding capacity of an offer (all of its versions — editing terms never resets a cap):
   * APPLIED, or RESERVED on a checkout that is paid, payment-pending or open with an unexpired hold.
   * `mine` counts the payer's own usages (user id, else guest session), excluding `excludeCheckoutId`.
   */
  async usageCounts(offerId: string, payer: PayerIdentity | null, excludeCheckoutId?: string): Promise<{ total: number; mine: number }> {
    const row = await this.db.one<{ total: number; mine: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE ($2::uuid IS NOT NULL AND u.user_id = $2::uuid)
                                  OR ($2::uuid IS NULL AND $3::uuid IS NOT NULL AND u.guest_session_id = $3::uuid))::int AS mine
         FROM offer_usages u
         JOIN offer_versions v ON v.id = u.offer_version_id
         JOIN checkouts c ON c.id = u.checkout_id
        WHERE v.offer_id = $1 AND u.checkout_id <> $4::uuid
          AND (u.status = 'APPLIED'
               OR (u.status = 'RESERVED' AND (c.status IN ('PAYMENT_PENDING','PAID')
                                              OR (c.status = 'OPEN' AND c.reservation_expires_at > now()))))`,
      [offerId, payer?.userId ?? null, payer?.guestSessionId ?? null, excludeCheckoutId ?? NO_CHECKOUT],
    );
    return { total: row.total, mine: row.mine };
  }

  /**
   * Usage summary per offer for the managed views (B10), with the same liveness rule as {@link usageCounts}: APPLIED
   * usages, and RESERVED usages whose checkout still holds capacity (paid, payment pending, or open within its hold).
   */
  async usageSummaries(offerIds: string[]): Promise<Map<string, { applied: number; reserved: number }>> {
    const ids = [...new Set(offerIds)].filter(isUuid);
    const out = new Map<string, { applied: number; reserved: number }>();
    if (!ids.length) return out;
    const rows = await this.db.query<{ offer_id: string; applied: number; reserved: number }>(
      `SELECT v.offer_id,
              count(*) FILTER (WHERE u.status = 'APPLIED')::int AS applied,
              count(*) FILTER (WHERE u.status = 'RESERVED' AND (c.status IN ('PAYMENT_PENDING','PAID')
                                                               OR (c.status = 'OPEN' AND c.reservation_expires_at > now())))::int AS reserved
         FROM offer_usages u
         JOIN offer_versions v ON v.id = u.offer_version_id
         JOIN checkouts c ON c.id = u.checkout_id
        WHERE v.offer_id = ANY($1::uuid[])
        GROUP BY v.offer_id`,
      [ids],
    );
    for (const r of rows) out.set(r.offer_id, { applied: r.applied, reserved: r.reserved });
    return out;
  }

  /** Audience evidence for an authenticated user (ALL needs none). */
  async audienceMet(audience: OfferAudience, businessId: string, userId: string | null): Promise<boolean> {
    if (audience === 'ALL') return true;
    if (!userId) return false;
    const sql: Record<Exclude<OfferAudience, 'ALL'>, string> = {
      RETURNING_CUSTOMER: `SELECT EXISTS (SELECT 1 FROM orders WHERE business_id = $1 AND customer_user_id = $2 AND status = 'COMPLETED') AS ok`,
      PASSPORT_HOLDER: `SELECT EXISTS (SELECT 1 FROM passports p JOIN passport_programs pp ON pp.id = p.program_id
                                         JOIN businesses b ON b.region_id = pp.region_id
                                        WHERE b.id = $1 AND p.user_id = $2) AS ok`,
      FOLLOWER: `SELECT EXISTS (SELECT 1 FROM follows WHERE business_id = $1 AND user_id = $2) AS ok`,
    };
    return (await this.db.one<{ ok: boolean }>(sql[audience], [businessId, userId])).ok;
  }
}
