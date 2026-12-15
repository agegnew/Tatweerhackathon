import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { assertVersion } from '../../core/http/etag';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, requireUserId } from '../../core/security/actor';
import { AccessService } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { CampaignEconomicsService, ReadinessIssue, ReadinessReport } from './campaign-economics.service';
import { CampaignStore } from './campaign-store';
import {
  CampaignDto,
  CampaignInput,
  CampaignStatus,
  changedTermFields,
  effectiveStatus,
  merchantTermsHash,
  missingBoxTerms,
  ParticipationDto,
  PublicCampaignDto,
  sameTerms,
  termShapeIssues,
  termsFromInput,
  termsFromRow,
  toCampaignDto,
  toParticipationDto,
  toPublicCampaignDto,
  VersionTerms,
} from './campaign-terms';

export const CAMPAIGNS_END_JOB = 'campaigns.end-expired';

type Page = { cursor?: string; limit: number };
export interface Ack {
  accepted: boolean;
  reference?: string;
}

/** getCampaignReadiness: the live publication checklist of the latest version (read-only). */
export interface CampaignReadinessDto {
  campaignId: string;
  version: number;
  ready: boolean;
  /** The error publishCampaign would fail with now (null when ready). */
  code: ReadinessReport['code'];
  operatorAssigned: boolean;
  funding: { committedMinor: number; commitments: number };
  economics: { status: 'VALIDATED' | 'STALE' | 'NOT_VALIDATED'; validatedAt: string | null; costUpperBoundMinor: number | null };
  issues: ReadinessIssue[];
}

/**
 * Community campaigns — administrator side and public projection (BE-029, 08 §3–§4, BR-034, 03 §5).
 * Owns `campaigns`, `campaign_versions`, `campaign_participations`, `campaign_products`, `campaign_funding`,
 * `campaign_operator_grants` and `campaign_capacity` (the latter's proof columns are written for BE-030 through
 * CampaignEconomicsService; its box counters belong to BE-031).
 *
 * Lifecycle DRAFT → INVITING ⇄ READY → PUBLISHED ⇄ PAUSED → ENDED (job `campaigns.end-expired`; reads already project
 * ENDED). CANCELLED exists in the schema but no contract operation reaches it yet.
 *  - `campaigns.version` is always the LATEST terms version number; it is the ETag / If-Match value of updateCampaign
 *    and publishCampaign (publishing "version N" means exactly the terms the administrator reviewed).
 *  - A version is *sealed* once offered to merchants (first invitation) and immutable once sealed or published
 *    (DB trigger, migration 0420). Before sealing (DRAFT) material edits rewrite the single draft version in place and
 *    bump its number. After sealing, a material edit (price, rules, fulfillment plan, cost policy, window) creates a
 *    successor version: continuing merchants are re-invited (PROPOSED, pre-filled with their previous commitment, or
 *    INVITED) and must accept again; the economics proof of the new version starts empty. A published version keeps
 *    serving customers until its successor is published; publishing the successor shrinks the old version's
 *    allocations to their reserved + sold obligations so allocations are never double-committed.
 *  - Name edits are not material (no new version). The kind can change only while DRAFT.
 *  - Sponsor funding is additive and attaches to the latest version. Funding and operator grants of a superseded,
 *    never-published version move to its successor; for the successor of a published version operator grants are
 *    copied but funding is NOT (it backs the live version's orders) — record the remaining sponsor commitment again.
 *
 * Authorization: region-scoped (`AccessService.requireRegion`: non-members 404, missing permission 403) and every
 * campaign query is scoped by `region_id`, so another region's campaign is invisible (404). No administrator
 * operation can accept, decline or withdraw on a merchant's behalf (03 §5).
 *
 * Publishes campaign.participation.invited (in-app notice to the business owner), campaign.version_created,
 * campaign.published, campaign.paused, campaign.ended.
 */
@Injectable()
export class CampaignsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly store: CampaignStore,
    private readonly economics: CampaignEconomicsService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  // ============================================================================================== admin reads

  /** listManagedCampaigns (region.campaigns.manage): drafts included, latest terms of each campaign. */
  async listManaged(actor: Actor, regionId: string, page: Page): Promise<{ items: CampaignDto[]; nextCursor: string | null }> {
    const region = await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    const c = readCursor(page.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT c.*, ${cursorAtSql('c.created_at')} AS cursor_at FROM campaigns c
        WHERE c.region_id = $1 AND ($2::timestamptz IS NULL OR (c.created_at, c.id) < ($2::timestamptz, $3::uuid))
        ORDER BY c.created_at DESC, c.id DESC LIMIT $4`,
      [region.regionId, c?.at ?? null, c?.id ?? null, page.limit + 1],
    );
    const p = pageOf(rows, page.limit);
    return { items: await this.managedDtos(p.rows), nextCursor: p.nextCursor };
  }

  /** getManagedCampaign (region.campaigns.manage): private terms (cost policy included) of the latest version. */
  async getManaged(actor: Actor, regionId: string, campaignId: string): Promise<CampaignDto> {
    await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    const c = await this.store.campaign(campaignId, regionId);
    if (!c) throw Errors.notFound('Campaign not found');
    return (await this.managedDtos([c]))[0];
  }

  /**
   * getCampaignReadiness (region.campaigns.manage): the publication checklist of the latest version, computed live by
   * the same evaluation publishCampaign enforces (never stored, never a write): hub operator, recorded funding, the
   * economics proof and every open gate. Lets any administrator's device show the same checklist.
   */
  async readiness(actor: Actor, regionId: string, campaignId: string): Promise<CampaignReadinessDto> {
    await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    const c = await this.store.campaign(campaignId, regionId);
    if (!c) throw Errors.notFound('Campaign not found');
    const v = await this.store.latestVersion(c.id);
    const report = await this.economics.evaluate(c, v);
    const capacity = await this.store.capacity(v.id);
    const funding = await this.store.funding(v.id);
    const economicsIssue = report.issues.find((i) => i.gate === 'ECONOMICS');
    return {
      campaignId: c.id,
      version: Number(v.version),
      ready: report.ready,
      code: report.code,
      operatorAssigned: await this.store.hasActiveOperator(v.id, c.region_id),
      funding: { committedMinor: funding.committedMinor, commitments: funding.commitments },
      economics: {
        status: economicsIssue ? (economicsIssue.reason as 'STALE' | 'NOT_VALIDATED') : 'VALIDATED',
        validatedAt: capacity?.validated_at ? new Date(capacity.validated_at).toISOString() : null,
        costUpperBoundMinor: capacity?.cost_upper_bound_minor !== null && capacity?.cost_upper_bound_minor !== undefined ? Number(capacity.cost_upper_bound_minor) : null,
      },
      issues: report.issues,
    };
  }

  /**
   * listCampaignParticipations (region.campaigns.manage): participations of the latest version and, while a
   * successor is negotiated, of the published version (newest version first). Payouts are visible to the
   * coordinating administrator but cannot be edited by them. Items carry the business's public name (read-only join).
   */
  async listParticipations(actor: Actor, regionId: string, campaignId: string, page: Page): Promise<{ items: ParticipationDto[]; nextCursor: string | null }> {
    await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    const c = await this.store.campaign(campaignId, regionId);
    if (!c) throw Errors.notFound('Campaign not found');
    const latest = await this.store.latestVersion(c.id);
    const versionIds = [latest.id, ...(c.published_version_id && c.published_version_id !== latest.id ? [c.published_version_id] : [])];
    const cur = readCursor(page.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT p.*, v.version, v.campaign_id, v.terms_hash AS version_terms_hash, ${cursorAtSql('p.created_at')} AS cursor_at,
              b.name_en AS business_name_en, b.name_ar AS business_name_ar
         FROM campaign_participations p JOIN campaign_versions v ON v.id = p.campaign_version_id
         JOIN businesses b ON b.id = p.business_id
        WHERE p.campaign_version_id = ANY($1::uuid[])
          AND ($2::timestamptz IS NULL OR (p.created_at, p.id) < ($2::timestamptz, $3::uuid))
        ORDER BY p.created_at DESC, p.id DESC LIMIT $4`,
      [versionIds, cur?.at ?? null, cur?.id ?? null, page.limit + 1],
    );
    const p = pageOf(rows, page.limit);
    const products = await this.store.productsOf(p.rows.map((r) => r.id));
    return { items: p.rows.map((r) => toParticipationDto(r, products.get(r.id) ?? [])), nextCursor: p.nextCursor };
  }

  // ============================================================================================== admin commands

  /** createCampaign (region.campaigns.manage, idempotent): a DRAFT with draft version 1. */
  async create(actor: Actor, regionId: string, input: CampaignInput): Promise<CampaignDto> {
    const userId = requireUserId(actor);
    const region = await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    assertSimulatedPlan(input.fulfillmentPlan);
    return this.db.transaction(async () => {
      const c = await this.db.one(
        `INSERT INTO campaigns(region_id, created_by, name_en, name_ar, kind, status, version) VALUES ($1,$2,$3,$4,$5,'DRAFT',1) RETURNING *`,
        [region.regionId, userId, input.name.en, input.name.ar?.trim() || null, input.kind],
      );
      const v = await this.insertVersion(c, 1, termsFromInput(input), userId);
      await this.audit.record({
        action: 'campaign.created',
        resourceType: 'campaign',
        resourceId: c.id,
        actorUserId: userId,
        regionId: c.region_id,
        detail: { kind: c.kind, version: 1, termsHash: v.terms_hash },
      });
      return toCampaignDto(c, v, [], null);
    });
  }

  /** updateCampaign (region.campaigns.manage, If-Match = latest version). See the class comment. */
  async update(actor: Actor, regionId: string, campaignId: string, expectedVersion: number, input: CampaignInput): Promise<CampaignDto> {
    const userId = requireUserId(actor);
    await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    assertSimulatedPlan(input.fulfillmentPlan);
    return this.db.transaction(async () => {
      let c = await this.lockManaged(regionId, campaignId);
      assertVersion(expectedVersion, c.version);
      assertNotClosed(c);
      const latest = await this.store.latestVersion(c.id);
      const sealed = !!latest.sealed_at || !!latest.published_at;
      if (input.kind !== c.kind && sealed) {
        throw Errors.conflict('CAMPAIGN_STATE_CONFLICT', 'The kind of a campaign already offered to merchants cannot change', [{ status: c.status }]);
      }
      const current = termsFromRow(latest);
      const next = termsFromInput(input, current);
      const shape = termShapeIssues(next);
      if (shape.length) throw Errors.validation('The resulting campaign terms are inconsistent', shape.map((i) => ({ field: i.path.join('.'), message: i.message })));

      const kindChanged = input.kind !== c.kind;
      const material = kindChanged || !sameTerms(current, next);
      const nameAr = input.name.ar?.trim() || null;
      const renamed = input.name.en !== c.name_en || nameAr !== (c.name_ar ?? null);
      if (!material && !renamed) return (await this.managedDtos([c]))[0];

      if (renamed || kindChanged) {
        c = await this.db.one(`UPDATE campaigns SET name_en = $2, name_ar = $3, kind = $4, updated_at = now() WHERE id = $1 RETURNING *`, [
          c.id,
          input.name.en,
          nameAr,
          input.kind,
        ]);
      }
      if (!material) {
        await this.audit.record({ action: 'campaign.renamed', resourceType: 'campaign', resourceId: c.id, actorUserId: userId, regionId: c.region_id, detail: { version: c.version } });
        return (await this.managedDtos([c]))[0];
      }

      const nextNo = c.version + 1;
      const changed = [...changedTermFields(current, next), ...(kindChanged ? ['kind'] : [])];
      if (!sealed) {
        // Draft never offered to anybody: rewrite in place under the next number (the ETag still moves forward).
        await this.db.exec(
          `UPDATE campaign_versions SET version = $2, price_minor = $3, item_count = $4, max_boxes = $5, rules = $6, fulfillment_plan = $7,
                  cost_policy = $8, starts_at = $9, ends_at = $10, purchase_cutoff_at = $11, terms_hash = $12, updated_at = now()
            WHERE id = $1 AND sealed_at IS NULL AND published_at IS NULL`,
          [latest.id, nextNo, ...versionColumns(next), merchantTermsHash(c.id, nextNo, c.kind, next)],
        );
        c = await this.db.one(`UPDATE campaigns SET version = $2, updated_at = now() WHERE id = $1 RETURNING *`, [c.id, nextNo]);
        await this.audit.record({
          action: 'campaign.draft_revised',
          resourceType: 'campaign',
          resourceId: c.id,
          actorUserId: userId,
          regionId: c.region_id,
          detail: { fromVersion: latest.version, toVersion: nextNo, changed },
        });
      } else {
        c = await this.successorVersion(c, latest, next, userId, changed);
      }
      await this.economics.refreshReadiness(c.id);
      c = (await this.store.campaign(c.id))!;
      return (await this.managedDtos([c]))[0];
    });
  }

  /**
   * inviteCampaignBusinesses (region.campaigns.manage, idempotent): offers the latest (unpublished) version to
   * VERIFIED businesses of the same region. Sealing the version makes its terms immutable. Re-inviting an already
   * invited business is a no-op; nothing here can accept for the merchant.
   */
  async invite(actor: Actor, regionId: string, campaignId: string, businessIds: string[]): Promise<ParticipationDto[]> {
    const userId = requireUserId(actor);
    await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    return this.db.transaction(async () => {
      const c = await this.lockManaged(regionId, campaignId);
      assertNotClosed(c);
      assertBox(c);
      const v = await this.store.latestVersion(c.id);
      if (v.published_at) {
        throw Errors.conflict('CAMPAIGN_VERSION_IMMUTABLE', 'The published version cannot gain participants; edit the campaign to create a new version first', [
          { version: v.version },
        ]);
      }
      const t = termsFromRow(v);
      assertOfferable(t);
      const ids = [...new Set(businessIds)].sort();
      const found = await this.db.query<{ id: string; status: string; owner_user_id: string }>(
        `SELECT id, status, owner_user_id FROM businesses WHERE region_id = $1 AND id = ANY($2::uuid[])`,
        [c.region_id, ids],
      );
      const byId = new Map(found.map((b) => [b.id, b]));
      const problems = ids.flatMap((id) => {
        const b = byId.get(id);
        if (!b) return [{ businessId: id, reason: 'NOT_IN_REGION' }];
        if (b.status !== 'VERIFIED') return [{ businessId: id, reason: 'NOT_VERIFIED' }];
        return [];
      });
      if (problems.length) throw Errors.unprocessable('BUSINESS_NOT_ELIGIBLE', 'Only verified businesses of this region can be invited', problems);

      if (!v.sealed_at) await this.db.exec(`UPDATE campaign_versions SET sealed_at = now(), updated_at = now() WHERE id = $1`, [v.id]);
      const inserted = await this.db.query<{ id: string; business_id: string }>(
        `INSERT INTO campaign_participations(campaign_version_id, business_id, status, invited_by)
         SELECT $1::uuid, b, 'INVITED', $3::uuid FROM unnest($2::uuid[]) AS b
         ON CONFLICT (campaign_version_id, business_id) DO NOTHING RETURNING id, business_id`,
        [v.id, ids, userId],
      );
      for (const p of [...inserted].sort((a, b) => a.business_id.localeCompare(b.business_id))) {
        await this.publishInvitation(c, v.version, p.id, p.business_id, byId.get(p.business_id)!.owner_user_id);
      }
      if (c.status === 'DRAFT' || (c.status === 'READY' && inserted.length)) await this.setStatus(c.id, 'INVITING', null);
      await this.audit.record({
        action: 'campaign.businesses_invited',
        resourceType: 'campaign',
        resourceId: c.id,
        actorUserId: userId,
        regionId: c.region_id,
        detail: { version: v.version, businessIds: ids, newlyInvited: inserted.map((p) => p.business_id).sort() },
      });
      const parts = await this.store.participationsOfVersions([v.id], ids);
      const products = await this.store.productsOf(parts.map((p) => p.id));
      return parts.map((p) => toParticipationDto(p, products.get(p.id) ?? []));
    });
  }

  /**
   * commitCampaignFunding (region.campaigns.finance, idempotent): records a simulated sponsor commitment on the latest
   * version. Additive only; it invalidates the stored economics proof (the hash covers funding).
   */
  async commitFunding(
    actor: Actor,
    regionId: string,
    campaignId: string,
    input: { funderName: string; commitmentReference: string; committedMinor: number; isSimulated: boolean },
  ): Promise<Ack> {
    const userId = requireUserId(actor);
    await this.access.requireRegion(actor, regionId, 'region.campaigns.finance');
    if (!input.isSimulated) {
      throw Errors.unprocessable('SIMULATION_ONLY', 'Live sponsor funding is not available (D-008 is open); record a simulated commitment');
    }
    return this.db.transaction(async () => {
      const c = await this.lockManaged(regionId, campaignId);
      assertNotClosed(c);
      assertBox(c);
      const v = await this.store.latestVersion(c.id);
      const row = await this.db.maybeOne<{ id: string }>(
        `INSERT INTO campaign_funding(campaign_version_id, funder_name, commitment_reference, committed_minor, is_simulated, committed_by)
         VALUES ($1,$2,$3,$4,true,$5) ON CONFLICT (campaign_version_id, commitment_reference) DO NOTHING RETURNING id`,
        [v.id, input.funderName, input.commitmentReference, input.committedMinor, userId],
      );
      if (!row) {
        throw Errors.conflict('DUPLICATE_COMMITMENT', 'This commitment reference is already recorded for the current campaign version', [{ version: v.version }]);
      }
      await this.audit.record({
        action: 'campaign.funding_committed',
        resourceType: 'campaign',
        resourceId: c.id,
        actorUserId: userId,
        regionId: c.region_id,
        detail: { version: v.version, fundingId: row.id, funderName: input.funderName, commitmentReference: input.commitmentReference, committedMinor: input.committedMinor, isSimulated: true },
      });
      await this.economics.refreshReadiness(c.id);
      return { accepted: true, reference: row.id };
    });
  }

  /**
   * assignCampaignOperator (region.fulfillment.manage, idempotent): grants an ACTIVE user who is an active member of
   * the campaign's region fulfillment authority on the latest version (and on the published version while a successor
   * is negotiated). The plan's `operatorName` is descriptive only; this grant is the authority (11-DATABASE §8).
   */
  async assignOperator(actor: Actor, regionId: string, campaignId: string, input: { userId: string; permissions: string[] }): Promise<Ack> {
    const userId = requireUserId(actor);
    await this.access.requireRegion(actor, regionId, 'region.fulfillment.manage');
    return this.db.transaction(async () => {
      const c = await this.lockManaged(regionId, campaignId);
      assertNotClosed(c);
      const eligible = await this.db.maybeOne(
        `SELECT 1 FROM users u JOIN region_memberships rm ON rm.user_id = u.id AND rm.region_id = $2 AND rm.status = 'ACTIVE'
          WHERE u.id = $1 AND u.status = 'ACTIVE'`,
        [input.userId, c.region_id],
      );
      if (!eligible) {
        throw Errors.unprocessable('OPERATOR_NOT_ELIGIBLE', 'A campaign operator must be an active member of the campaign region', [{ userId: input.userId }]);
      }
      const permissions = [...new Set(input.permissions)].sort();
      const latest = await this.store.latestVersion(c.id);
      const targets = [latest.id, ...(c.published_version_id && c.published_version_id !== latest.id ? [c.published_version_id] : [])];
      let reference = '';
      for (const versionId of targets) {
        const g = await this.db.one<{ id: string }>(
          `INSERT INTO campaign_operator_grants(campaign_version_id, user_id, granted_by, permissions) VALUES ($1,$2,$3,$4)
           ON CONFLICT (campaign_version_id, user_id) DO UPDATE
             SET permissions = EXCLUDED.permissions, granted_by = EXCLUDED.granted_by, revoked_at = NULL, updated_at = now()
           RETURNING id`,
          [versionId, input.userId, userId, permissions],
        );
        if (versionId === latest.id) reference = g.id;
      }
      await this.audit.record({
        action: 'campaign.operator_assigned',
        resourceType: 'campaign',
        resourceId: c.id,
        actorUserId: userId,
        regionId: c.region_id,
        detail: { operatorUserId: input.userId, permissions, version: latest.version },
      });
      await this.economics.refreshReadiness(c.id);
      return { accepted: true, reference };
    });
  }

  /**
   * publishCampaign (region.campaigns.manage, idempotent, If-Match = latest version): publishes exactly the latest
   * version after every gate passes (CampaignEconomicsService.evaluate): INVITING/READY → PUBLISHED, PAUSED → PUBLISHED
   * (resume, gates re-checked), PUBLISHED with a pending successor → the successor replaces the served version.
   * Publishing the already-served version of a PUBLISHED campaign is a no-op.
   */
  async publish(actor: Actor, regionId: string, campaignId: string, expectedVersion: number): Promise<CampaignDto> {
    const userId = requireUserId(actor);
    await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    return this.db.transaction(async () => {
      const c = await this.lockManaged(regionId, campaignId);
      assertVersion(expectedVersion, c.version);
      const latest = await this.store.latestVersion(c.id);
      const served = await this.store.servedVersion(c);
      const status = effectiveStatus(c.status, served ? new Date(served.ends_at).toISOString() : null);
      if (status === 'PUBLISHED' && c.published_version_id === latest.id) return (await this.managedDtos([c]))[0];
      if (!['INVITING', 'READY', 'PAUSED', 'PUBLISHED'].includes(status)) {
        throw Errors.conflict('INVALID_TRANSITION', `A campaign cannot move from ${status} to PUBLISHED`, [{ from: status, to: 'PUBLISHED' }]);
      }
      const report = await this.economics.evaluate(c, latest);
      CampaignEconomicsService.assertReady(report);

      const previous = c.published_version_id as string | null;
      if (!latest.published_at) await this.db.exec(`UPDATE campaign_versions SET published_at = now(), updated_at = now() WHERE id = $1`, [latest.id]);
      if (previous && previous !== latest.id) {
        // The superseded version takes no new reservations: release its unreserved allocation, keep obligations.
        await this.db.exec(
          `UPDATE campaign_products cp SET allocated_quantity = cp.reserved_quantity + cp.sold_quantity, updated_at = now()
             FROM campaign_participations p
            WHERE p.id = cp.participation_id AND p.campaign_version_id = $1 AND cp.allocated_quantity > cp.reserved_quantity + cp.sold_quantity`,
          [previous],
        );
      }
      const updated = await this.db.one(
        `UPDATE campaigns SET status = 'PUBLISHED', published_version_id = $2, status_reason = NULL, status_changed_at = now(), updated_at = now()
          WHERE id = $1 RETURNING *`,
        [c.id, latest.id],
      );
      const previousVersion = previous && previous !== latest.id ? ((await this.store.version(previous))?.version ?? null) : null;
      await this.outbox.publish({
        type: 'campaign.published',
        aggregateType: 'campaign',
        aggregateId: c.id,
        aggregateVersion: latest.version,
        payload: { campaignId: c.id, regionId: c.region_id, campaignVersionId: latest.id, version: latest.version, previousVersion },
      });
      await this.audit.record({
        action: status === 'PAUSED' && previous === latest.id ? 'campaign.resumed' : 'campaign.published',
        resourceType: 'campaign',
        resourceId: c.id,
        actorUserId: userId,
        regionId: c.region_id,
        detail: { version: latest.version, previousVersion, termsHash: latest.terms_hash, economicsInputHash: report.inputHash },
      });
      return (await this.managedDtos([updated]))[0];
    });
  }

  /** pauseCampaign (region.campaigns.manage, idempotent): stops new boxes; paid commitments stay valid (BR rules §6). */
  async pause(actor: Actor, regionId: string, campaignId: string, reason: string): Promise<CampaignDto> {
    const userId = requireUserId(actor);
    await this.access.requireRegion(actor, regionId, 'region.campaigns.manage');
    return this.db.transaction(async () => {
      const c = await this.lockManaged(regionId, campaignId);
      const served = await this.store.servedVersion(c);
      const status = effectiveStatus(c.status, served ? new Date(served.ends_at).toISOString() : null);
      if (status === 'PAUSED') return (await this.managedDtos([c]))[0];
      if (status !== 'PUBLISHED') {
        throw Errors.conflict('INVALID_TRANSITION', `A campaign cannot move from ${status} to PAUSED`, [{ from: status, to: 'PAUSED' }]);
      }
      const updated = await this.pauseRow(c, served!, reason, userId, false);
      return (await this.managedDtos([updated]))[0];
    });
  }

  // ============================================================================================== public reads

  /**
   * listCampaigns (public): PUBLISHED campaigns whose served version has not ended (upcoming windows included; the
   * quote enforces the window). PAUSED and ENDED campaigns are not listed; they stay readable through getCampaign
   * with their status and zero availability. No cost policy, funding or payouts.
   */
  async listPublic(query: Page & { regionId?: string }): Promise<{ items: PublicCampaignDto[]; nextCursor: string | null }> {
    const cur = readCursor(query.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT c.*, ${cursorAtSql('c.created_at')} AS cursor_at
         FROM campaigns c JOIN campaign_versions v ON v.id = c.published_version_id
        WHERE c.status = 'PUBLISHED' AND v.ends_at > now() AND ($1::uuid IS NULL OR c.region_id = $1::uuid)
          AND ($2::timestamptz IS NULL OR (c.created_at, c.id) < ($2::timestamptz, $3::uuid))
        ORDER BY c.created_at DESC, c.id DESC LIMIT $4`,
      [query.regionId ?? null, cur?.at ?? null, cur?.id ?? null, query.limit + 1],
    );
    const p = pageOf(rows, query.limit);
    return { items: await this.publicDtos(p.rows), nextCursor: p.nextCursor };
  }

  /** getCampaign (public): the served version of a PUBLISHED, PAUSED or ENDED campaign; anything else is 404. */
  async getPublic(campaignId: string): Promise<PublicCampaignDto> {
    const c = await this.store.campaign(campaignId);
    if (!c || !c.published_version_id || !['PUBLISHED', 'PAUSED', 'ENDED'].includes(c.status)) throw Errors.notFound('Campaign not found');
    return (await this.publicDtos([c]))[0];
  }

  // ============================================================================================== job

  /** Persists ENDED for published/paused campaigns whose served version ended (reads never depend on it). */
  async endExpired(): Promise<number> {
    return this.db.transaction(async () => {
      const rows = await this.db.query<{ id: string; region_id: string; version: number }>(
        `UPDATE campaigns c SET status = 'ENDED', status_reason = 'WINDOW_ENDED', status_changed_at = now(), updated_at = now()
           FROM campaign_versions v
          WHERE v.id = c.published_version_id AND c.status IN ('PUBLISHED','PAUSED') AND v.ends_at <= now()
          RETURNING c.id, c.region_id, v.version`,
      );
      for (const r of rows) {
        await this.outbox.publish({
          type: 'campaign.ended',
          aggregateType: 'campaign',
          aggregateId: r.id,
          aggregateVersion: r.version,
          payload: { campaignId: r.id, regionId: r.region_id, version: r.version },
        });
      }
      return rows.length;
    });
  }

  // ============================================================================================== shared internals

  /** Pauses a PUBLISHED campaign (administrator decision or automatic after a participant withdrawal). */
  async pauseRow(c: Row, served: Row, reason: string, actorUserId: string, automatic: boolean): Promise<Row> {
    const updated = await this.db.one(
      `UPDATE campaigns SET status = 'PAUSED', status_reason = $2, status_changed_at = now(), updated_at = now() WHERE id = $1 RETURNING *`,
      [c.id, reason],
    );
    await this.outbox.publish({
      type: 'campaign.paused',
      aggregateType: 'campaign',
      aggregateId: c.id,
      aggregateVersion: served.version,
      payload: { campaignId: c.id, regionId: c.region_id, version: served.version, automatic },
    });
    await this.audit.record({
      action: 'campaign.paused',
      resourceType: 'campaign',
      resourceId: c.id,
      actorUserId,
      regionId: c.region_id,
      reason,
      detail: { version: served.version, automatic },
    });
    return updated;
  }

  private async lockManaged(regionId: string, campaignId: string): Promise<Row> {
    const c = await this.store.lockCampaign(campaignId, regionId);
    if (!c) throw Errors.notFound('Campaign not found');
    return c;
  }

  private async setStatus(campaignId: string, status: CampaignStatus, reason: string | null): Promise<void> {
    await this.db.exec(`UPDATE campaigns SET status = $2, status_reason = $3, status_changed_at = now(), updated_at = now() WHERE id = $1`, [
      campaignId,
      status,
      reason,
    ]);
  }

  private async insertVersion(c: Row, version: number, terms: VersionTerms, userId: string): Promise<Row> {
    return this.db.one(
      `INSERT INTO campaign_versions(campaign_id, version, price_minor, item_count, max_boxes, rules, fulfillment_plan, cost_policy,
                                     starts_at, ends_at, purchase_cutoff_at, terms_hash, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [c.id, version, ...versionColumns(terms), merchantTermsHash(c.id, version, c.kind, terms), userId],
    );
  }

  /**
   * Material edit of a sealed version: version n+1 is offered to the continuing merchants (INVITED/PROPOSED/ACCEPTED in
   * version n). Their previous commitment is pre-filled as a PROPOSED participation (allocation = what remains after
   * reserved + sold, per-box cap clipped to the new rule) that only an authorized member of the business can accept.
   */
  private async successorVersion(c: Row, prev: Row, terms: VersionTerms, userId: string, changed: string[]): Promise<Row> {
    const nextNo = c.version + 1;
    const v = await this.insertVersion(c, nextNo, terms, userId);
    const continuing = (await this.store.participationsOfVersions([prev.id])).filter((p) => ['INVITED', 'PROPOSED', 'ACCEPTED'].includes(p.status));
    continuing.sort((a, b) => a.business_id.localeCompare(b.business_id));
    const prevProducts = await this.store.productsOf(continuing.map((p) => p.id));
    const owners = new Map(
      (
        await this.db.query<{ id: string; owner_user_id: string }>(`SELECT id, owner_user_id FROM businesses WHERE id = ANY($1::uuid[])`, [
          continuing.map((p) => p.business_id),
        ])
      ).map((b) => [b.id, b.owner_user_id]),
    );
    const perSku = terms.rules?.maximumPerSku ?? 50;
    for (const p of continuing) {
      const proposal = (p.status === 'INVITED' ? [] : (prevProducts.get(p.id) ?? []))
        .filter((r) => r.active)
        .map((r) => ({ r, remaining: Number(r.allocated_quantity) - Number(r.reserved_quantity) - Number(r.sold_quantity) }))
        .filter((x) => x.remaining > 0);
      const np = await this.db.one<{ id: string }>(
        `INSERT INTO campaign_participations(campaign_version_id, business_id, status, invited_by) VALUES ($1,$2,$3,$4) RETURNING id`,
        [v.id, p.business_id, proposal.length ? 'PROPOSED' : 'INVITED', userId],
      );
      for (const { r, remaining } of proposal) {
        await this.db.exec(
          `INSERT INTO campaign_products(participation_id, business_id, variant_id, branch_id, payout_per_unit_minor, reference_price_minor,
                                         allocated_quantity, max_per_box)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [np.id, p.business_id, r.variant_id, r.branch_id, r.payout_per_unit_minor, r.reference_price_minor, remaining, Math.min(Number(r.max_per_box), perSku)],
        );
      }
      await this.publishInvitation(c, nextNo, np.id, p.business_id, owners.get(p.business_id) ?? null);
    }
    if (continuing.length) await this.db.exec(`UPDATE campaign_versions SET sealed_at = now(), updated_at = now() WHERE id = $1`, [v.id]);
    if (prev.published_at) {
      await this.db.exec(
        `INSERT INTO campaign_operator_grants(campaign_version_id, user_id, granted_by, permissions)
         SELECT $2::uuid, user_id, granted_by, permissions FROM campaign_operator_grants WHERE campaign_version_id = $1 AND revoked_at IS NULL`,
        [prev.id, v.id],
      );
    } else {
      await this.db.exec(`UPDATE campaign_operator_grants SET campaign_version_id = $2, updated_at = now() WHERE campaign_version_id = $1`, [prev.id, v.id]);
      await this.db.exec(`UPDATE campaign_funding SET campaign_version_id = $2, updated_at = now() WHERE campaign_version_id = $1`, [prev.id, v.id]);
    }
    const status: CampaignStatus = c.status === 'READY' || c.status === 'INVITING' ? 'INVITING' : c.status;
    const updated = await this.db.one(
      `UPDATE campaigns SET version = $2, status = $3,
              status_changed_at = CASE WHEN status <> $3 THEN now() ELSE status_changed_at END, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [c.id, nextNo, status],
    );
    await this.outbox.publish({
      type: 'campaign.version_created',
      aggregateType: 'campaign',
      aggregateId: c.id,
      aggregateVersion: nextNo,
      payload: { campaignId: c.id, regionId: c.region_id, campaignVersionId: v.id, version: nextNo, previousVersion: prev.version },
    });
    await this.audit.record({
      action: 'campaign.version_created',
      resourceType: 'campaign',
      resourceId: c.id,
      actorUserId: userId,
      regionId: c.region_id,
      detail: {
        fromVersion: prev.version,
        toVersion: nextNo,
        changed,
        previousPublished: !!prev.published_at,
        reinvitedBusinessIds: continuing.map((p) => p.business_id),
      },
    });
    return updated;
  }

  /** In-app notice to the business owner (transactional, no marketing consent involved). */
  private async publishInvitation(c: Row, version: number, participationId: string, businessId: string, ownerUserId: string | null): Promise<void> {
    await this.outbox.publish({
      type: 'campaign.participation.invited',
      aggregateType: 'campaign_participation',
      aggregateId: participationId,
      aggregateVersion: version,
      payload: { campaignId: c.id, participationId, businessId, regionId: c.region_id, version, userId: ownerUserId },
    });
  }

  private async managedDtos(campaigns: Row[]): Promise<CampaignDto[]> {
    if (!campaigns.length) return [];
    const latestRows = await this.db.query(
      `SELECT DISTINCT ON (campaign_id) * FROM campaign_versions WHERE campaign_id = ANY($1::uuid[]) ORDER BY campaign_id, version DESC`,
      [campaigns.map((c) => c.id)],
    );
    const latest = new Map(latestRows.map((v) => [v.campaign_id as string, v]));
    const servedIds = campaigns.map((c) => c.published_version_id).filter((id): id is string => !!id);
    const servedRows = servedIds.length ? await this.db.query(`SELECT id, ends_at FROM campaign_versions WHERE id = ANY($1::uuid[])`, [servedIds]) : [];
    const servedEnds = new Map(servedRows.map((v) => [v.id as string, new Date(v.ends_at).toISOString()]));
    const perSku = new Map(latestRows.map((v) => [v.id as string, termsFromRow(v).rules?.maximumPerSku ?? null]));
    const eligible = await this.store.eligibleProducts(latestRows.map((v) => v.id), { maximumPerSku: perSku, available: true });
    return campaigns.map((c) => {
      const v = latest.get(c.id)!;
      return toCampaignDto(c, v, eligible.get(v.id) ?? [], c.published_version_id ? (servedEnds.get(c.published_version_id) ?? null) : null);
    });
  }

  private async publicDtos(campaigns: Row[]): Promise<PublicCampaignDto[]> {
    if (!campaigns.length) return [];
    const versions = await this.db.query(`SELECT * FROM campaign_versions WHERE id = ANY($1::uuid[])`, [campaigns.map((c) => c.published_version_id)]);
    const byId = new Map(versions.map((v) => [v.id as string, v]));
    const perSku = new Map(versions.map((v) => [v.id as string, termsFromRow(v).rules?.maximumPerSku ?? null]));
    const statuses = new Map(
      campaigns.map((c) => [c.id as string, effectiveStatus(c.status, new Date(byId.get(c.published_version_id)!.ends_at).toISOString())]),
    );
    const live = campaigns.filter((c) => statuses.get(c.id) === 'PUBLISHED').map((c) => c.published_version_id as string);
    const notLive = campaigns.filter((c) => statuses.get(c.id) !== 'PUBLISHED').map((c) => c.published_version_id as string);
    const eligible = new Map([
      ...(await this.store.eligibleProducts(live, { maximumPerSku: perSku, available: true })),
      ...(await this.store.eligibleProducts(notLive, { maximumPerSku: perSku, available: false })),
    ]);
    // Box availability of the served versions (counters owned by box checkout; read-only here).
    const used = new Map(
      (
        await this.db.query<{ campaign_version_id: string; used: number }>(
          `SELECT campaign_version_id, (reserved_boxes + sold_boxes)::int AS used FROM campaign_capacity WHERE campaign_version_id = ANY($1::uuid[])`,
          [versions.map((v) => v.id)],
        )
      ).map((r) => [r.campaign_version_id, r.used]),
    );
    return campaigns.map((c) => {
      const v = byId.get(c.published_version_id)!;
      const dto = toPublicCampaignDto(c, v, eligible.get(v.id) ?? [], statuses.get(c.id)!);
      const cap = c.kind === 'BOX' ? termsFromRow(v).rules?.maxBoxes : undefined;
      if (typeof cap === 'number' && cap > 0) {
        dto.remainingBoxes = Math.max(0, cap - (used.get(v.id) ?? 0));
        dto.soldOut = dto.remainingBoxes === 0;
      }
      return dto;
    });
  }
}

/** Column values of a version row in insert/update order (price … terms hash excluded). */
function versionColumns(t: VersionTerms): unknown[] {
  return [
    t.priceMinor,
    t.rules?.itemCount ?? null,
    t.rules?.maxBoxes ?? null,
    JSON.stringify(t.rules),
    JSON.stringify(t.fulfillmentPlan),
    JSON.stringify(t.costPolicy),
    t.startsAt,
    t.endsAt,
    t.fulfillmentPlan?.cutoffAt ?? null,
  ];
}

export function assertNotClosed(c: Row): void {
  if (c.status === 'ENDED' || c.status === 'CANCELLED') {
    throw Errors.conflict('CAMPAIGN_STATE_CONFLICT', `A ${c.status} campaign cannot be changed`, [{ status: c.status }]);
  }
}

function assertBox(c: Row): void {
  if (c.kind !== 'BOX') {
    throw Errors.unprocessable('CAMPAIGN_KIND_UNSUPPORTED', 'Only BOX campaigns support merchant invitations, funding and publication in this release', [
      { kind: c.kind },
    ]);
  }
}

function assertOfferable(t: VersionTerms): void {
  const missing = missingBoxTerms(t);
  if (missing.length) {
    throw Errors.unprocessable('CAMPAIGN_TERMS_INCOMPLETE', 'Define the price, box rules, fulfillment plan and cost policy before inviting merchants', missing.map((field) => ({ field })));
  }
  if (Date.parse(t.endsAt) <= Date.now()) throw Errors.unprocessable('CAMPAIGN_WINDOW_ENDED', 'The campaign window has already ended');
}

function assertSimulatedPlan(plan: { isSimulated: boolean } | undefined): void {
  if (plan && !plan.isSimulated) {
    throw Errors.unprocessable('SIMULATION_ONLY', 'Live box fulfillment is not available (D-005 is open); declare a simulated fulfillment plan');
  }
}
