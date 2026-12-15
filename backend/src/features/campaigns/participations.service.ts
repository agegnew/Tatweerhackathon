import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, requireUserId } from '../../core/security/actor';
import { AccessService, BusinessAccess } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { CampaignEconomicsService } from './campaign-economics.service';
import { CampaignStore } from './campaign-store';
import { effectiveStatus, ParticipationDto, PublicCampaignDto, termsFromRow, toParticipationDto, toPublicCampaignDto, zMinor } from './campaign-terms';
import { CampaignsService } from './campaigns.service';

export const ParticipationInputSchema = z.strictObject({
  campaignVersion: z.number().int().min(1).max(1_000_000),
  termsHash: z.string().min(1).max(256),
  products: z
    .array(
      z.strictObject({
        variantId: z.uuid(),
        branchId: z.uuid(),
        allocatedQuantity: z.number().int().min(1).max(1_000_000),
        payoutPerUnitMinor: zMinor,
        maxPerBox: z.number().int().min(1).max(50),
      }),
    )
    .min(1)
    .max(100),
});
export type ParticipationInput = z.infer<typeof ParticipationInputSchema>;

export interface ParticipationDetailDto {
  participation: ParticipationDto;
  campaignTerms: PublicCampaignDto;
  fundingAssuranceSummary: string;
}

type Page = { cursor?: string; limit: number };

/**
 * Merchant side of community campaigns (BE-029, 03 §3 "Join community campaign/change commitments", BR-034).
 *
 * Only members holding `campaigns.accept_terms` (owner by default; a manager only by explicit, owner-assigned
 * financial delegation; never staff) accept, decline or withdraw — on their own business only (non-members 404,
 * missing permission 403). The acceptance records the exact version, its merchant-facing terms hash, the merchant's
 * products / per-unit payouts / allocations / branch / per-box caps, the accepting user and the membership whose
 * authority was used. Reading invitations needs `campaigns.read`.
 *
 * acceptCampaign:
 *  - INVITED / PROPOSED / ACCEPTED participation of the LATEST, unpublished version → ACCEPTED with the submitted
 *    products (re-acceptance replaces the products; the economics proof goes stale).
 *  - ACCEPTED participation of the PUBLISHED version → controlled allocation reduction only (same products, payouts
 *    and per-box caps; lower allocations, never below reserved + sold → 409 ALLOCATION_BELOW_OBLIGATIONS); any other
 *    change → 409 CAMPAIGN_VERSION_IMMUTABLE.
 *  - `campaignVersion` must be the participation's version and that version must still be current, otherwise
 *    409 CAMPAIGN_VERSION_STALE; `termsHash` must equal the version's terms hash, otherwise 409 TERMS_HASH_MISMATCH.
 *  - DECLINED and WITHDRAWN are final for that version (a later version re-invites).
 * declineCampaign: INVITED / PROPOSED of the latest unpublished version → DECLINED. No financial commitment and no
 *   effect on ordinary marketplace visibility.
 * withdrawCampaign: ACCEPTED → WITHDRAWN: future allocation stops (allocation shrinks to reserved + sold, rows
 *   inactive) while existing obligations stay; the business also leaves any pending successor version. If the served
 *   version falls below its minimum distinct businesses the campaign is paused automatically.
 */
@Injectable()
export class ParticipationsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly store: CampaignStore,
    private readonly economics: CampaignEconomicsService,
    private readonly campaigns: CampaignsService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  /**
   * listParticipations (campaigns.read): current invitations and commitments (latest and served versions), each with
   * the campaign summary (B12: name, kind, observed status, the participation version's start and end).
   */
  async list(actor: Actor, businessId: string, page: Page): Promise<{ items: ParticipationDto[]; nextCursor: string | null }> {
    const access = await this.access.requireBusiness(actor, businessId, 'campaigns.read');
    const cur = readCursor(page.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT p.*, v.version, v.campaign_id, v.terms_hash AS version_terms_hash, ${cursorAtSql('p.created_at')} AS cursor_at,
              c.name_en AS campaign_name_en, c.name_ar AS campaign_name_ar, c.kind AS campaign_kind, c.status AS campaign_status,
              v.starts_at AS version_starts_at, v.ends_at AS version_ends_at,
              (SELECT sv.ends_at FROM campaign_versions sv WHERE sv.id = c.published_version_id) AS served_ends_at,
              b.name_en AS business_name_en, b.name_ar AS business_name_ar
         FROM campaign_participations p
         JOIN campaign_versions v ON v.id = p.campaign_version_id
         JOIN campaigns c ON c.id = v.campaign_id
         JOIN businesses b ON b.id = p.business_id
        WHERE p.business_id = $1 AND (v.version = c.version OR v.id = c.published_version_id)
          AND ($2::timestamptz IS NULL OR (p.created_at, p.id) < ($2::timestamptz, $3::uuid))
        ORDER BY p.created_at DESC, p.id DESC LIMIT $4`,
      [access.businessId, cur?.at ?? null, cur?.id ?? null, page.limit + 1],
    );
    const p = pageOf(rows, page.limit);
    const products = await this.store.productsOf(p.rows.map((r) => r.id));
    return { items: p.rows.map((r) => toParticipationDto(r, products.get(r.id) ?? [])), nextCursor: p.nextCursor };
  }

  /**
   * getParticipationTerms (campaigns.read): the participation, the exact campaign terms of its version (even while
   * unpublished; eligible products limited to this business's own accepted products — other merchants' terms are
   * never shown) and a funding assurance summary without sponsor amounts or references.
   */
  async terms(actor: Actor, businessId: string, participationId: string): Promise<ParticipationDetailDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'campaigns.read');
    const p = await this.store.participation(participationId, access.businessId);
    if (!p) throw Errors.notFound('Participation not found');
    return this.detail(p, access.businessId);
  }

  async accept(actor: Actor, businessId: string, participationId: string, input: ParticipationInput): Promise<ParticipationDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'campaigns.accept_terms');
    return this.db.transaction(async () => {
      const { c, p, v } = await this.lockParticipation(access, participationId);
      this.access.requireOperational(access);
      const latest = await this.assertCurrent(c, v, input.campaignVersion);
      if (input.termsHash !== v.terms_hash) {
        throw Errors.conflict('TERMS_HASH_MISMATCH', 'The terms hash does not match the exact terms of this campaign version; re-read the terms', [
          { campaignVersion: v.version },
        ]);
      }
      if (p.status === 'DECLINED' || p.status === 'WITHDRAWN') {
        throw Errors.conflict('INVALID_TRANSITION', `A ${p.status} participation cannot be accepted; a new campaign version would invite the business again`, [
          { from: p.status, to: 'ACCEPTED' },
        ]);
      }
      if (v.published_at) return this.reduceAllocation(c, p, v, input, access, userId);
      if (latest.id !== v.id) throw stale(latest.version);

      const rules = termsFromRow(v).rules;
      const products = await this.validateProducts(access, rules?.maximumPerSku ?? 50, input.products);
      const existing = (await this.store.productsOf([p.id])).get(p.id) ?? [];
      if (p.status === 'ACCEPTED' && sameCommitment(existing, products)) return this.dto(p.id, access.businessId);

      await this.db.exec(`DELETE FROM campaign_products WHERE participation_id = $1`, [p.id]);
      for (const x of products) {
        await this.db.exec(
          `INSERT INTO campaign_products(participation_id, business_id, variant_id, branch_id, payout_per_unit_minor, reference_price_minor,
                                         allocated_quantity, max_per_box)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [p.id, access.businessId, x.variantId, x.branchId, x.payoutPerUnitMinor, x.referencePriceMinor, x.allocatedQuantity, x.maxPerBox],
        );
      }
      await this.db.exec(
        `UPDATE campaign_participations SET status = 'ACCEPTED', accepted_by = $2, accepted_at = now(), accepted_membership_id = $3,
                terms_hash = $4, updated_at = now() WHERE id = $1`,
        [p.id, userId, access.membershipId, v.terms_hash],
      );
      await this.audit.record({
        action: p.status === 'ACCEPTED' ? 'campaign.participation.reaccepted' : 'campaign.participation.accepted',
        resourceType: 'campaign_participation',
        resourceId: p.id,
        actorUserId: userId,
        businessId: access.businessId,
        regionId: c.region_id,
        detail: {
          campaignId: c.id,
          version: v.version,
          termsHash: v.terms_hash,
          membershipRole: access.role,
          products: products.map((x) => ({
            variantId: x.variantId,
            branchId: x.branchId,
            allocatedQuantity: x.allocatedQuantity,
            payoutPerUnitMinor: x.payoutPerUnitMinor,
            referencePriceMinor: x.referencePriceMinor,
            maxPerBox: x.maxPerBox,
          })),
        },
      });
      await this.publish('campaign.participation.accepted', c, p, v);
      await this.economics.refreshReadiness(c.id);
      return this.dto(p.id, access.businessId);
    });
  }

  async decline(actor: Actor, businessId: string, participationId: string, reason: string): Promise<ParticipationDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'campaigns.accept_terms');
    return this.db.transaction(async () => {
      const { c, p, v } = await this.lockParticipation(access, participationId);
      if (p.status === 'DECLINED') return this.dto(p.id, access.businessId);
      if (p.status !== 'INVITED' && p.status !== 'PROPOSED') {
        throw Errors.conflict('INVALID_TRANSITION', `A ${p.status} participation cannot be declined${p.status === 'ACCEPTED' ? '; withdraw it instead' : ''}`, [
          { from: p.status, to: 'DECLINED' },
        ]);
      }
      const latest = await this.assertCurrent(c, v, v.version);
      if (latest.id !== v.id || v.published_at) throw stale(latest.version);
      await this.decide(p.id, 'DECLINED', userId, reason);
      await this.audit.record({
        action: 'campaign.participation.declined',
        resourceType: 'campaign_participation',
        resourceId: p.id,
        actorUserId: userId,
        businessId: access.businessId,
        regionId: c.region_id,
        reason,
        detail: { campaignId: c.id, version: v.version },
      });
      await this.publish('campaign.participation.declined', c, p, v);
      await this.economics.refreshReadiness(c.id);
      return this.dto(p.id, access.businessId);
    });
  }

  async withdraw(actor: Actor, businessId: string, participationId: string, reason: string): Promise<ParticipationDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'campaigns.accept_terms');
    return this.db.transaction(async () => {
      const { c, p, v } = await this.lockParticipation(access, participationId);
      if (p.status === 'WITHDRAWN') return this.dto(p.id, access.businessId);
      if (p.status !== 'ACCEPTED') {
        throw Errors.conflict('INVALID_TRANSITION', `A ${p.status} participation cannot be withdrawn${p.status === 'DECLINED' ? '' : '; decline it instead'}`, [
          { from: p.status, to: 'WITHDRAWN' },
        ]);
      }
      await this.assertCurrent(c, v, v.version);
      const obligations = await this.withdrawOne(p.id, userId, reason);
      // Leaving the campaign also leaves any pending successor version.
      const successors = await this.db.query<{ id: string; status: string }>(
        `SELECT p.id, p.status FROM campaign_participations p JOIN campaign_versions v ON v.id = p.campaign_version_id
          WHERE v.campaign_id = $1 AND v.version > $2 AND p.business_id = $3 AND p.status IN ('INVITED','PROPOSED','ACCEPTED')
          ORDER BY p.id FOR UPDATE OF p`,
        [c.id, v.version, access.businessId],
      );
      for (const s of successors) {
        if (s.status === 'ACCEPTED') await this.withdrawOne(s.id, userId, reason);
        else await this.decide(s.id, 'DECLINED', userId, reason);
      }
      await this.audit.record({
        action: 'campaign.participation.withdrawn',
        resourceType: 'campaign_participation',
        resourceId: p.id,
        actorUserId: userId,
        businessId: access.businessId,
        regionId: c.region_id,
        reason,
        detail: { campaignId: c.id, version: v.version, preservedObligations: obligations, successorParticipationIds: successors.map((s) => s.id) },
      });
      await this.publish('campaign.participation.withdrawn', c, p, v);

      if (c.status === 'PUBLISHED' && c.published_version_id === v.id) {
        const minimum = termsFromRow(v).rules?.minimumDistinctBusinesses ?? 1;
        const remaining = await this.db.one<{ n: number }>(
          `SELECT count(DISTINCT p.business_id)::int AS n FROM campaign_participations p JOIN businesses b ON b.id = p.business_id
            WHERE p.campaign_version_id = $1 AND p.status = 'ACCEPTED' AND b.status = 'VERIFIED'`,
          [v.id],
        );
        if (remaining.n < minimum) await this.campaigns.pauseRow(c, v, 'PARTICIPANT_WITHDRAWN', userId, true);
      }
      await this.economics.refreshReadiness(c.id);
      return this.dto(p.id, access.businessId);
    });
  }

  // --------------------------------------------------------------------------------------------- internals

  /** Locks the campaign (always first), then the participation; scoped to the caller's business (404 otherwise). */
  private async lockParticipation(access: BusinessAccess, participationId: string): Promise<{ c: Row; p: Row; v: Row }> {
    const pre = await this.store.participation(participationId, access.businessId);
    if (!pre) throw Errors.notFound('Participation not found');
    const c = (await this.store.lockCampaign(pre.campaign_id))!;
    const p = (await this.store.participation(participationId, access.businessId, true))!;
    const v = (await this.store.version(p.campaign_version_id))!;
    return { c, p, v };
  }

  /**
   * The participation's version must be the requested one and still current: the latest version or the served
   * (published) one, of a campaign that is not closed. Returns the latest version.
   */
  private async assertCurrent(c: Row, v: Row, requestedVersion: number): Promise<Row> {
    const served = await this.store.servedVersion(c);
    const status = effectiveStatus(c.status, served ? new Date(served.ends_at).toISOString() : null);
    if (status === 'ENDED' || status === 'CANCELLED') {
      throw Errors.conflict('CAMPAIGN_STATE_CONFLICT', `The campaign is ${status}`, [{ status }]);
    }
    const latest = await this.store.latestVersion(c.id);
    if (requestedVersion !== v.version || (latest.id !== v.id && c.published_version_id !== v.id)) throw stale(latest.version);
    return latest;
  }

  /** Products must be sellable variants and active branches of this business, inside the caller's branch scope. */
  private async validateProducts(access: BusinessAccess, maximumPerSku: number, input: ParticipationInput['products']) {
    const problems: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    for (const x of input) {
      const key = `${x.variantId}:${x.branchId}`;
      if (seen.has(key)) problems.push({ variantId: x.variantId, branchId: x.branchId, reason: 'DUPLICATE' });
      seen.add(key);
    }
    const variants = new Map(
      (
        await this.db.query(
          `SELECT v.id, v.price_minor, v.active, pr.status AS product_status FROM product_variants v
             JOIN products pr ON pr.id = v.product_id AND pr.business_id = v.business_id
            WHERE v.business_id = $1 AND v.id = ANY($2::uuid[])`,
          [access.businessId, [...new Set(input.map((x) => x.variantId))]],
        )
      ).map((r) => [r.id as string, r]),
    );
    const branches = new Map(
      (
        await this.db.query(`SELECT id, status FROM branches WHERE business_id = $1 AND id = ANY($2::uuid[])`, [
          access.businessId,
          [...new Set(input.map((x) => x.branchId))],
        ])
      ).map((r) => [r.id as string, r]),
    );
    for (const x of input) {
      const variant = variants.get(x.variantId);
      const branch = branches.get(x.branchId);
      if (!variant) problems.push({ variantId: x.variantId, reason: 'UNKNOWN_VARIANT' });
      else if (!variant.active || variant.product_status !== 'ACTIVE') problems.push({ variantId: x.variantId, reason: 'VARIANT_NOT_SELLABLE' });
      else if (Number(variant.price_minor) < 1) problems.push({ variantId: x.variantId, reason: 'NO_REFERENCE_PRICE' });
      if (!branch) problems.push({ branchId: x.branchId, reason: 'UNKNOWN_BRANCH' });
      else if (branch.status !== 'ACTIVE') problems.push({ branchId: x.branchId, reason: 'BRANCH_NOT_ACTIVE' });
      if (x.maxPerBox > maximumPerSku) problems.push({ variantId: x.variantId, reason: 'MAX_PER_BOX_ABOVE_RULE', maximumPerSku });
    }
    if (problems.length) throw Errors.unprocessable('INVALID_CAMPAIGN_PRODUCT', 'Some nominated products cannot join this campaign', problems);
    for (const branchId of branches.keys()) {
      if (!this.access.coversBranch(access, branchId)) throw Errors.forbidden('Your membership does not cover this branch');
    }
    return input.map((x) => ({ ...x, referencePriceMinor: Number(variants.get(x.variantId)!.price_minor) }));
  }

  /** Published version: same products, payouts and per-box caps; allocations may only shrink, never below obligations. */
  private async reduceAllocation(c: Row, p: Row, v: Row, input: ParticipationInput, access: BusinessAccess, userId: string): Promise<ParticipationDto> {
    if (p.status !== 'ACCEPTED' || c.published_version_id !== v.id) throw stale((await this.store.latestVersion(c.id)).version);
    const rows = await this.db.query(`SELECT * FROM campaign_products WHERE participation_id = $1 ORDER BY id FOR UPDATE`, [p.id]);
    const byKey = new Map(rows.map((r) => [`${r.variant_id}:${r.branch_id}`, r]));
    const immutable = () =>
      Errors.conflict(
        'CAMPAIGN_VERSION_IMMUTABLE',
        'Published terms cannot change: only allocations can be reduced. Ask the administrator for a new campaign version for other changes',
        [{ campaignVersion: v.version }],
      );
    if (input.products.length !== rows.length || new Set(input.products.map((x) => `${x.variantId}:${x.branchId}`)).size !== rows.length) throw immutable();
    const changes: Array<{ row: Row; to: number }> = [];
    const below: Array<Record<string, unknown>> = [];
    for (const x of input.products) {
      const r = byKey.get(`${x.variantId}:${x.branchId}`);
      if (!r || !r.active || Number(r.payout_per_unit_minor) !== x.payoutPerUnitMinor || Number(r.max_per_box) !== x.maxPerBox) throw immutable();
      if (x.allocatedQuantity > Number(r.allocated_quantity)) throw immutable();
      const obligations = Number(r.reserved_quantity) + Number(r.sold_quantity);
      if (x.allocatedQuantity < obligations) below.push({ variantId: x.variantId, branchId: x.branchId, minimumQuantity: obligations });
      else if (x.allocatedQuantity < Number(r.allocated_quantity)) changes.push({ row: r, to: x.allocatedQuantity });
    }
    if (below.length) throw allocationBelowObligations(below);
    if (!changes.length) return this.dto(p.id, access.businessId);
    for (const ch of changes) {
      try {
        await this.db.exec(`UPDATE campaign_products SET allocated_quantity = $2, updated_at = now() WHERE id = $1`, [ch.row.id, ch.to]);
      } catch (err) {
        if (pgCode(err) === '23514') throw allocationBelowObligations([{ variantId: ch.row.variant_id, branchId: ch.row.branch_id }]);
        throw err;
      }
    }
    await this.audit.record({
      action: 'campaign.participation.allocation_reduced',
      resourceType: 'campaign_participation',
      resourceId: p.id,
      actorUserId: userId,
      businessId: access.businessId,
      regionId: c.region_id,
      detail: {
        campaignId: c.id,
        version: v.version,
        changes: changes.map((ch) => ({ variantId: ch.row.variant_id, branchId: ch.row.branch_id, from: Number(ch.row.allocated_quantity), to: ch.to })),
      },
    });
    await this.publish('campaign.participation.allocation_reduced', c, p, v);
    return this.dto(p.id, access.businessId);
  }

  /** Stops future allocation of one accepted participation; reserved and sold units remain owed. */
  private async withdrawOne(participationId: string, userId: string, reason: string): Promise<Array<Record<string, unknown>>> {
    const rows = await this.db.query(
      `UPDATE campaign_products SET allocated_quantity = reserved_quantity + sold_quantity, active = false, updated_at = now()
        WHERE participation_id = $1 RETURNING variant_id, branch_id, reserved_quantity, sold_quantity`,
      [participationId],
    );
    await this.decide(participationId, 'WITHDRAWN', userId, reason);
    return rows
      .filter((r) => Number(r.reserved_quantity) + Number(r.sold_quantity) > 0)
      .map((r) => ({ variantId: r.variant_id, branchId: r.branch_id, reserved: Number(r.reserved_quantity), sold: Number(r.sold_quantity) }));
  }

  private async decide(participationId: string, status: 'DECLINED' | 'WITHDRAWN', userId: string, reason: string): Promise<void> {
    await this.db.exec(
      `UPDATE campaign_participations SET status = $2, decided_by = $3, decided_at = now(), decision_reason = $4, updated_at = now() WHERE id = $1`,
      [participationId, status, userId, reason],
    );
  }

  private async publish(type: string, c: Row, p: Row, v: Row): Promise<void> {
    await this.outbox.publish({
      type,
      aggregateType: 'campaign_participation',
      aggregateId: p.id,
      aggregateVersion: v.version,
      payload: { campaignId: c.id, participationId: p.id, businessId: p.business_id, regionId: c.region_id, version: v.version },
    });
  }

  private async dto(participationId: string, businessId: string): Promise<ParticipationDto> {
    const p = (await this.store.participation(participationId, businessId))!;
    const products = await this.store.productsOf([p.id]);
    return toParticipationDto(p, products.get(p.id) ?? []);
  }

  private async detail(p: Row, businessId: string): Promise<ParticipationDetailDto> {
    const c = (await this.store.campaign(p.campaign_id))!;
    const v = (await this.store.version(p.campaign_version_id))!;
    const served = await this.store.servedVersion(c);
    const status = effectiveStatus(c.status, served ? new Date(served.ends_at).toISOString() : null);
    const perSku = new Map([[v.id as string, termsFromRow(v).rules?.maximumPerSku ?? null]]);
    const eligible = await this.store.eligibleProducts([v.id], { businessId, maximumPerSku: perSku, available: true });
    const products = await this.store.productsOf([p.id]);
    const funding = await this.store.funding(v.id);
    const capacity = await this.store.capacity(v.id);
    const validated = !!capacity?.validated_at && capacity.proof_input_hash === (await this.economics.economicsInputsHash(v.id));
    const fundingAssuranceSummary =
      `Version ${v.version}: ${funding.commitments} sponsor funding commitment(s) recorded` +
      `${funding.commitments ? ' (simulated, not real funds)' : ''}. ` +
      `Economics validation: ${validated ? 'passed for the current terms' : 'not yet passed for the current terms'}. ` +
      'Accepted per-unit payouts are contractual; the administrator cannot reduce them.';
    return {
      participation: toParticipationDto(p, products.get(p.id) ?? []),
      campaignTerms: toPublicCampaignDto(c, v, eligible.get(v.id) ?? [], status),
      fundingAssuranceSummary,
    };
  }
}

function stale(currentVersion: number) {
  return Errors.conflict('CAMPAIGN_VERSION_STALE', 'These campaign terms were superseded by a newer version; review and accept the current version', [
    { currentVersion },
  ]);
}

function allocationBelowObligations(details: Array<Record<string, unknown>>) {
  return Errors.conflict('ALLOCATION_BELOW_OBLIGATIONS', 'An allocation cannot drop below the units already reserved or sold', details);
}

function sameCommitment(existing: Row[], next: Array<{ variantId: string; branchId: string; allocatedQuantity: number; payoutPerUnitMinor: number; maxPerBox: number; referencePriceMinor: number }>): boolean {
  if (existing.length !== next.length) return false;
  const key = (v: string, b: string, a: number, p: number, m: number, r: number) => `${v}:${b}:${a}:${p}:${m}:${r}`;
  const a = existing
    .map((r) => key(r.variant_id, r.branch_id, Number(r.allocated_quantity), Number(r.payout_per_unit_minor), Number(r.max_per_box), Number(r.reference_price_minor)))
    .sort();
  const b = next.map((x) => key(x.variantId, x.branchId, x.allocatedQuantity, x.payoutPerUnitMinor, x.maxPerBox, x.referencePriceMinor)).sort();
  return a.every((k, i) => k === b[i]);
}

function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; driverError?: { code?: string } } | null;
  return e?.driverError?.code ?? e?.code;
}
