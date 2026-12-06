import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { isUuid } from '../memberships/access.service';
import { EligibleProductDto, VariantView } from './campaign-terms';

const MAX_QUANTITY = 1_000_000;

/**
 * SQL access to the campaign tables owned by this feature (campaigns, campaign_versions, campaign_participations,
 * campaign_products, campaign_funding, campaign_operator_grants, campaign_capacity).
 *
 * Documented read-only cross-feature reads (projections only, never writes): `businesses` (status, owner, region),
 * `branches` (ownership/status), `product_variants` / `products` (eligible SKU scope and reference price),
 * `inventory_balances` (usable branch stock for availability, 11-DATABASE §6: availability is the minimum of the
 * remaining campaign allocation and current usable branch stock), `users` / `region_memberships` (operator
 * eligibility).
 */
@Injectable()
export class CampaignStore {
  constructor(private readonly db: Db) {}

  /** Campaign row, optionally scoped to a region (cross-region ids are invisible). */
  async campaign(campaignId: string, regionId?: string): Promise<Row | null> {
    if (!isUuid(campaignId) || (regionId !== undefined && !isUuid(regionId))) return null;
    return this.db.maybeOne(`SELECT * FROM campaigns WHERE id = $1 AND ($2::uuid IS NULL OR region_id = $2::uuid)`, [campaignId, regionId ?? null]);
  }

  /** Locks the campaign aggregate (every campaign mutation serializes on this row, always locked first). */
  async lockCampaign(campaignId: string, regionId?: string): Promise<Row | null> {
    if (!isUuid(campaignId) || (regionId !== undefined && !isUuid(regionId))) return null;
    return this.db.maybeOne(`SELECT * FROM campaigns WHERE id = $1 AND ($2::uuid IS NULL OR region_id = $2::uuid) FOR UPDATE`, [
      campaignId,
      regionId ?? null,
    ]);
  }

  async latestVersion(campaignId: string): Promise<Row> {
    return this.db.one(`SELECT * FROM campaign_versions WHERE campaign_id = $1 ORDER BY version DESC LIMIT 1`, [campaignId]);
  }

  async version(versionId: string): Promise<Row | null> {
    if (!isUuid(versionId)) return null;
    return this.db.maybeOne(`SELECT * FROM campaign_versions WHERE id = $1`, [versionId]);
  }

  /** The version customers are served (null before the first publication). */
  async servedVersion(c: Row): Promise<Row | null> {
    return c.published_version_id ? this.version(c.published_version_id) : null;
  }

  /** Participations of the given versions with their version number and merchant-facing terms hash. */
  async participationsOfVersions(versionIds: string[], businessIds?: string[]): Promise<Row[]> {
    if (!versionIds.length) return [];
    return this.db.query(
      `SELECT p.*, v.version, v.campaign_id, v.terms_hash AS version_terms_hash
         FROM campaign_participations p JOIN campaign_versions v ON v.id = p.campaign_version_id
        WHERE p.campaign_version_id = ANY($1::uuid[]) AND ($2::uuid[] IS NULL OR p.business_id = ANY($2::uuid[]))
        ORDER BY v.version DESC, p.created_at, p.id`,
      [versionIds, businessIds ?? null],
    );
  }

  /** One participation scoped to its business, with its campaign and version context. */
  async participation(participationId: string, businessId: string, lock = false): Promise<Row | null> {
    if (!isUuid(participationId) || !isUuid(businessId)) return null;
    return this.db.maybeOne(
      `SELECT p.*, v.version, v.campaign_id, v.terms_hash AS version_terms_hash, v.published_at AS version_published_at
         FROM campaign_participations p JOIN campaign_versions v ON v.id = p.campaign_version_id
        WHERE p.id = $1 AND p.business_id = $2 ${lock ? 'FOR UPDATE OF p' : ''}`,
      [participationId, businessId],
    );
  }

  async productsOf(participationIds: string[]): Promise<Map<string, Row[]>> {
    const out = new Map<string, Row[]>();
    if (!participationIds.length) return out;
    const rows = await this.db.query(`SELECT * FROM campaign_products WHERE participation_id = ANY($1::uuid[]) ORDER BY created_at, id`, [
      participationIds,
    ]);
    for (const r of rows) {
      const list = out.get(r.participation_id) ?? [];
      list.push(r);
      out.set(r.participation_id, list);
    }
    return out;
  }

  /**
   * Eligible products of versions: ACCEPTED participations only, active rows of VERIFIED businesses with ACTIVE
   * products/variants at ACTIVE branches. `availableQuantity` = min(allocated − reserved − sold, usable branch stock);
   * `maximumPerBox` = min(merchant per-box cap, version maximumPerSku). Never carries payouts.
   */
  async eligibleProducts(
    versionIds: string[],
    opts: { businessId?: string; maximumPerSku: Map<string, number | null>; available: boolean },
  ): Promise<Map<string, EligibleProductDto[]>> {
    const out = new Map<string, EligibleProductDto[]>();
    if (!versionIds.length) return out;
    const rows = await this.db.query(
      `SELECT cp.id, cp.business_id, cp.max_per_box, cp.allocated_quantity, cp.reserved_quantity, cp.sold_quantity,
              p.campaign_version_id, GREATEST(COALESCE(ib.on_hand - ib.reserved, 0), 0)::int AS stock_available,
              pv.id AS v_id, pv.product_id AS v_product_id, pv.sku AS v_sku, pv.label AS v_label, pv.price_minor AS v_price_minor,
              pv.unit AS v_unit, pv.tax_code AS v_tax_code, pv.attributes AS v_attributes, pv.active AS v_active, pv.version AS v_version
         FROM campaign_products cp
         JOIN campaign_participations p ON p.id = cp.participation_id AND p.status = 'ACCEPTED'
         JOIN businesses b ON b.id = cp.business_id AND b.status = 'VERIFIED'
         JOIN product_variants pv ON pv.id = cp.variant_id AND pv.business_id = cp.business_id AND pv.active
         JOIN products pr ON pr.id = pv.product_id AND pr.business_id = pv.business_id AND pr.status = 'ACTIVE'
         JOIN branches br ON br.id = cp.branch_id AND br.business_id = cp.business_id AND br.status = 'ACTIVE'
         LEFT JOIN inventory_balances ib ON ib.branch_id = cp.branch_id AND ib.variant_id = cp.variant_id
        WHERE p.campaign_version_id = ANY($1::uuid[]) AND cp.active AND ($2::uuid IS NULL OR cp.business_id = $2::uuid)
        ORDER BY cp.business_id, cp.created_at, cp.id`,
      [versionIds, opts.businessId ?? null],
    );
    for (const r of rows) {
      const remaining = Number(r.allocated_quantity) - Number(r.reserved_quantity) - Number(r.sold_quantity);
      const available = opts.available ? Math.max(0, Math.min(remaining, Number(r.stock_available), MAX_QUANTITY)) : 0;
      const perSku = opts.maximumPerSku.get(r.campaign_version_id) ?? null;
      const variant: VariantView = {
        id: r.v_id,
        businessId: r.business_id,
        productId: r.v_product_id,
        sku: r.v_sku,
        label: r.v_label,
        priceMinor: Number(r.v_price_minor),
        currency: 'AED',
        unit: r.v_unit,
        attributes: r.v_attributes ?? {},
        active: r.v_active,
        version: r.v_version,
      };
      if (r.v_tax_code) variant.taxCode = r.v_tax_code;
      const list = out.get(r.campaign_version_id) ?? [];
      list.push({
        campaignProductId: r.id,
        businessId: r.business_id,
        variant,
        maximumPerBox: perSku === null ? Number(r.max_per_box) : Math.min(Number(r.max_per_box), perSku),
        availableQuantity: available,
      });
      out.set(r.campaign_version_id, list);
    }
    return out;
  }

  /** Sum and count of sponsor commitments recorded for a version. */
  async funding(versionId: string): Promise<{ committedMinor: number; commitments: number }> {
    const r = await this.db.one<{ committed: number; n: number }>(
      `SELECT COALESCE(sum(committed_minor), 0)::bigint AS committed, count(*)::int AS n FROM campaign_funding WHERE campaign_version_id = $1`,
      [versionId],
    );
    return { committedMinor: Number(r.committed), commitments: r.n };
  }

  /** An active `fulfillment.operate` grant held by an ACTIVE user who is still an active member of the region. */
  async hasActiveOperator(versionId: string, regionId: string): Promise<boolean> {
    const r = await this.db.one<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM campaign_operator_grants g
           JOIN users u ON u.id = g.user_id AND u.status = 'ACTIVE'
           JOIN region_memberships rm ON rm.user_id = g.user_id AND rm.region_id = $2 AND rm.status = 'ACTIVE'
          WHERE g.campaign_version_id = $1 AND g.revoked_at IS NULL AND 'fulfillment.operate' = ANY(g.permissions)) AS ok`,
      [versionId, regionId],
    );
    return r.ok;
  }

  async capacity(versionId: string): Promise<Row | null> {
    return this.db.maybeOne(`SELECT * FROM campaign_capacity WHERE campaign_version_id = $1`, [versionId]);
  }
}
