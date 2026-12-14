import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { CampaignStore } from './campaign-store';
import {
  BoxRules,
  CampaignKind,
  canonicalJson,
  CONSOLIDATED_MODES,
  CostPolicy,
  FulfillmentPlan,
  missingBoxTerms,
  sha256Hex,
  termsFromRow,
} from './campaign-terms';

/**
 * Canonical economics inputs of ONE campaign version — everything BE-030 (box economics, Simeion) needs to prove
 * the worst allowed basket is funded (08 §5, BR-035). Volatile counters (reserved/sold quantities, reserved/consumed
 * funding, stock) are deliberately excluded: they change with every checkout and must not invalidate a proof.
 */
export interface CampaignEconomicsInputs {
  schema: 'liwa.campaign.economics/1';
  campaignId: string;
  campaignVersionId: string;
  /** Version number (ParticipationInput.campaignVersion / BoxSelection.campaignVersion). */
  version: number;
  kind: CampaignKind;
  /** Customer goods price per box (fils); null while the draft has no price. */
  priceMinor: number | null;
  /** = rules.itemCount (exact number of selected units per box). */
  itemCount: number | null;
  /** = rules.maxBoxes. */
  maxBoxes: number | null;
  rules: BoxRules | null;
  costPolicy: CostPolicy | null;
  fulfillmentPlan: FulfillmentPlan | null;
  /**
   * Accepted products only (participation ACCEPTED, product row active), sorted by businessId, variantId, branchId,
   * campaignProductId. `maxPerBox` is the merchant's accepted cap; the effective per-box cap is
   * min(maxPerBox, rules.maximumPerSku). `payoutPerUnitMinor` is the contractual merchant payout;
   * `referencePriceMinor` the variant price captured at acceptance (buyer allocation weights, 08 §9).
   */
  products: Array<{
    campaignProductId: string;
    participationId: string;
    businessId: string;
    variantId: string;
    branchId: string;
    payoutPerUnitMinor: number;
    referencePriceMinor: number;
    allocatedQuantity: number;
    maxPerBox: number;
  }>;
  /** Sponsor commitments recorded for this version, sorted by fundingId. */
  funding: Array<{ fundingId: string; committedMinor: number; isSimulated: boolean }>;
  /** Sum of funding[].committedMinor. */
  committedFundingMinor: number;
}

/** sha256 (hex) of the canonical JSON (keys sorted recursively) of the inputs. */
export function hashEconomicsInputs(inputs: CampaignEconomicsInputs): string {
  return sha256Hex(canonicalJson(inputs));
}

export type ReadinessGate = 'KIND' | 'TERMS' | 'WINDOW' | 'ACCEPTANCES' | 'OPERATOR' | 'ECONOMICS' | 'FUNDING';
export interface ReadinessIssue {
  gate: ReadinessGate;
  reason: string;
  [key: string]: unknown;
}
export interface ReadinessReport {
  ready: boolean;
  /** Error code publication fails with: structural gates first, then the economics proof, then funding. */
  code: 'CAMPAIGN_NOT_READY' | 'ECONOMICS_NOT_VALIDATED' | 'UNFUNDED_CAMPAIGN' | null;
  issues: ReadinessIssue[];
  inputHash: string;
}

/**
 * ================================================================================================================
 * BE-029 ⇄ BE-030 SEAM (campaign economics). BE-030 lives in `features/box-economics/` and imports CampaignsModule;
 * it reads campaign terms only through this exported service and never writes campaign tables except through
 * {@link CampaignEconomicsService.recordEconomicsValidation}.
 *
 *  1. `latestVersion(regionId, campaignId)` → { campaignVersionId, version } of the version to validate (admin
 *     authorization stays BE-030's job: AccessService.requireRegion(actor, regionId, 'region.campaigns.manage')).
 *  2. `economicsInputs(campaignVersionId)` → { inputs, inputHash } — canonical inputs (above) and
 *     `inputHash = economicsInputsHash(versionId)` = sha256 hex of canonicalJson(inputs).
 *  3. BE-030 computes the conservative/exact worst-case per-box requirement and its EconomicsProof.
 *  4. `recordEconomicsValidation(campaignVersionId, { inputHash, costUpperBoundMinor, valid })` persists the result in
 *     `campaign_capacity` (one row per version, upserted):
 *        cost_upper_bound_minor = worst-case required funding per box (fils, ≥ 0),
 *        proof_input_hash       = the inputHash the proof was computed from,
 *        validated_at           = now() when `valid`, NULL otherwise (a failed validation never authorizes anything).
 *     It re-hashes the inputs under the campaign lock and refuses (409 ECONOMICS_INPUTS_CHANGED) when they changed
 *     since step 2, then refreshes the INVITING ⇄ READY status. If BE-030 must write the row itself (e.g. a batch
 *     job), it must write exactly those three columns and call `refreshReadiness(campaignId)` afterwards.
 *
 * Publication (and READY) requires `validated_at IS NOT NULL AND proof_input_hash = economicsInputsHash(version)`,
 * otherwise 409 ECONOMICS_NOT_VALIDATED. Any change of price, rules, fulfillment plan, cost policy, accepted
 * products/payouts/allocations or funding changes the hash, so the proof goes stale automatically. When the proven
 * bound exceeds the price (`cost_upper_bound_minor > price_minor`), at least one sponsor commitment must be
 * recorded (422 UNFUNDED_CAMPAIGN); proving that the committed amount covers every allowed basket and box is BE-030's
 * responsibility. `reserved_boxes` / `sold_boxes` on the same row belong to box checkout (BE-031).
 * ================================================================================================================
 */
@Injectable()
export class CampaignEconomicsService {
  constructor(
    private readonly db: Db,
    private readonly store: CampaignStore,
  ) {}

  /** The latest version of a campaign of the region (404 for another region's campaign). */
  async latestVersion(regionId: string, campaignId: string): Promise<{ campaignVersionId: string; version: number }> {
    const c = await this.store.campaign(campaignId, regionId);
    if (!c) throw Errors.notFound('Campaign not found');
    const v = await this.store.latestVersion(c.id);
    return { campaignVersionId: v.id, version: v.version };
  }

  /** Canonical economics inputs of a version and their hash (see the seam comment). */
  async economicsInputs(campaignVersionId: string): Promise<{ inputs: CampaignEconomicsInputs; inputHash: string }> {
    const v = await this.store.version(campaignVersionId);
    if (!v) throw Errors.notFound('Campaign version not found');
    const c = await this.db.one(`SELECT id, kind FROM campaigns WHERE id = $1`, [v.campaign_id]);
    const t = termsFromRow(v);
    const products = await this.db.query(
      `SELECT cp.id, cp.participation_id, cp.business_id, cp.variant_id, cp.branch_id, cp.payout_per_unit_minor,
              cp.reference_price_minor, cp.allocated_quantity, cp.max_per_box
         FROM campaign_products cp JOIN campaign_participations p ON p.id = cp.participation_id
        WHERE p.campaign_version_id = $1 AND p.status = 'ACCEPTED' AND cp.active`,
      [v.id],
    );
    const funding = await this.db.query(
      `SELECT id, committed_minor, is_simulated FROM campaign_funding WHERE campaign_version_id = $1 ORDER BY id`,
      [v.id],
    );
    const inputs: CampaignEconomicsInputs = {
      schema: 'liwa.campaign.economics/1',
      campaignId: c.id,
      campaignVersionId: v.id,
      version: v.version,
      kind: c.kind,
      priceMinor: t.priceMinor,
      itemCount: t.rules?.itemCount ?? null,
      maxBoxes: t.rules?.maxBoxes ?? null,
      rules: t.rules,
      costPolicy: t.costPolicy,
      fulfillmentPlan: t.fulfillmentPlan,
      products: products
        .map((r) => ({
          campaignProductId: r.id as string,
          participationId: r.participation_id as string,
          businessId: r.business_id as string,
          variantId: r.variant_id as string,
          branchId: r.branch_id as string,
          payoutPerUnitMinor: Number(r.payout_per_unit_minor),
          referencePriceMinor: Number(r.reference_price_minor),
          allocatedQuantity: Number(r.allocated_quantity),
          maxPerBox: Number(r.max_per_box),
        }))
        .sort(
          (a, b) =>
            a.businessId.localeCompare(b.businessId) ||
            a.variantId.localeCompare(b.variantId) ||
            a.branchId.localeCompare(b.branchId) ||
            a.campaignProductId.localeCompare(b.campaignProductId),
        ),
      funding: funding.map((f) => ({ fundingId: f.id as string, committedMinor: Number(f.committed_minor), isSimulated: !!f.is_simulated })),
      committedFundingMinor: funding.reduce((sum, f) => sum + Number(f.committed_minor), 0),
    };
    return { inputs, inputHash: hashEconomicsInputs(inputs) };
  }

  /** economicsInputsHash(versionId) = sha256 hex of the canonical JSON of {@link economicsInputs}. */
  async economicsInputsHash(campaignVersionId: string): Promise<string> {
    return (await this.economicsInputs(campaignVersionId)).inputHash;
  }

  /**
   * Records BE-030's validation result for a version (see the seam comment). Refuses a proof computed from inputs
   * that changed in the meantime. Returns the stored capacity row.
   */
  async recordEconomicsValidation(
    campaignVersionId: string,
    result: { inputHash: string; costUpperBoundMinor: number; valid: boolean },
  ): Promise<Row> {
    if (!Number.isSafeInteger(result.costUpperBoundMinor) || result.costUpperBoundMinor < 0) {
      throw Errors.unprocessable('INVALID_ECONOMICS_RESULT', 'costUpperBoundMinor must be a non-negative integer number of fils');
    }
    return this.db.transaction(async () => {
      const v = await this.store.version(campaignVersionId);
      if (!v) throw Errors.notFound('Campaign version not found');
      await this.store.lockCampaign(v.campaign_id);
      const current = await this.economicsInputsHash(v.id);
      if (current !== result.inputHash) {
        throw Errors.conflict('ECONOMICS_INPUTS_CHANGED', 'The campaign terms changed while they were being validated; validate again', [
          { campaignVersion: v.version },
        ]);
      }
      const row = await this.db.one(
        `INSERT INTO campaign_capacity(campaign_version_id, cost_upper_bound_minor, proof_input_hash, validated_at)
         VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN now() END)
         ON CONFLICT (campaign_version_id) DO UPDATE
           SET cost_upper_bound_minor = EXCLUDED.cost_upper_bound_minor, proof_input_hash = EXCLUDED.proof_input_hash,
               validated_at = EXCLUDED.validated_at, updated_at = now()
         RETURNING *`,
        [v.id, result.costUpperBoundMinor, result.inputHash, result.valid],
      );
      await this.refreshReadiness(v.campaign_id);
      return row;
    });
  }

  /**
   * Re-derives INVITING ⇄ READY for a not-yet-published campaign from the gates of its latest version (no effect in
   * other states). Joins the ambient transaction; locks the campaign row.
   */
  async refreshReadiness(campaignId: string): Promise<void> {
    await this.db.transaction(async () => {
      const c = await this.store.lockCampaign(campaignId);
      if (!c || (c.status !== 'INVITING' && c.status !== 'READY')) return;
      const latest = await this.store.latestVersion(c.id);
      const report = await this.evaluate(c, latest);
      const next = report.ready ? 'READY' : 'INVITING';
      if (next !== c.status) {
        await this.db.exec(`UPDATE campaigns SET status = $2, status_changed_at = now(), updated_at = now() WHERE id = $1`, [c.id, next]);
      }
    });
  }

  /**
   * Publication gates of a version (08 §4, BE-029): BOX kind with complete terms, an open window, every invited
   * merchant decided with at least `minimumDistinctBusinesses` verified acceptances, an authorized operator for
   * consolidated fulfillment, a fresh economics proof and, when the proven bound exceeds the price, committed funding.
   */
  async evaluate(c: Row, v: Row): Promise<ReadinessReport> {
    const issues: ReadinessIssue[] = [];
    const t = termsFromRow(v);
    if (c.kind !== 'BOX') issues.push({ gate: 'KIND', reason: 'UNSUPPORTED_KIND', kind: c.kind });
    const missing = missingBoxTerms(t);
    if (missing.length) issues.push({ gate: 'TERMS', reason: 'INCOMPLETE', fields: missing });
    if (Date.parse(t.endsAt) <= Date.now()) issues.push({ gate: 'WINDOW', reason: 'ENDED' });

    const parts = await this.db.query<{ business_id: string; status: string; business_status: string }>(
      `SELECT p.business_id, p.status, b.status AS business_status
         FROM campaign_participations p JOIN businesses b ON b.id = p.business_id WHERE p.campaign_version_id = $1`,
      [v.id],
    );
    const pending = parts.filter((p) => p.status === 'INVITED' || p.status === 'PROPOSED').map((p) => p.business_id);
    if (pending.length) issues.push({ gate: 'ACCEPTANCES', reason: 'PENDING', businessIds: pending.sort() });
    const accepted = parts.filter((p) => p.status === 'ACCEPTED');
    const notOperational = accepted.filter((p) => p.business_status !== 'VERIFIED').map((p) => p.business_id);
    if (notOperational.length) issues.push({ gate: 'ACCEPTANCES', reason: 'BUSINESS_NOT_OPERATIONAL', businessIds: notOperational.sort() });
    const acceptedBusinesses = new Set(accepted.filter((p) => p.business_status === 'VERIFIED').map((p) => p.business_id)).size;
    const required = t.rules?.minimumDistinctBusinesses ?? 1;
    if (acceptedBusinesses < required) {
      issues.push({ gate: 'ACCEPTANCES', reason: 'BELOW_MINIMUM_BUSINESSES', required, accepted: acceptedBusinesses });
    }
    if (t.fulfillmentPlan && CONSOLIDATED_MODES.has(t.fulfillmentPlan.mode) && !(await this.store.hasActiveOperator(v.id, c.region_id))) {
      issues.push({ gate: 'OPERATOR', reason: 'NOT_ASSIGNED', mode: t.fulfillmentPlan.mode });
    }
    const structural = issues.length > 0;

    const inputHash = await this.economicsInputsHash(v.id);
    const capacity = await this.store.capacity(v.id);
    const fresh = !!capacity?.validated_at && capacity.proof_input_hash === inputHash;
    if (!fresh) issues.push({ gate: 'ECONOMICS', reason: capacity?.validated_at ? 'STALE' : 'NOT_VALIDATED' });

    let unfunded = false;
    // Every box collects the goods price plus the plan's delivery charge (the same revenue BE-030's proof uses).
    const deliveryMinor = t.fulfillmentPlan?.deliveryMinor ?? 0;
    if (
      fresh &&
      capacity.cost_upper_bound_minor !== null &&
      t.priceMinor !== null &&
      Number(capacity.cost_upper_bound_minor) > t.priceMinor + deliveryMinor
    ) {
      const funding = await this.store.funding(v.id);
      if (funding.committedMinor <= 0) {
        unfunded = true;
        issues.push({
          gate: 'FUNDING',
          reason: 'REQUIRED',
          costUpperBoundMinor: Number(capacity.cost_upper_bound_minor),
          priceMinor: t.priceMinor,
          deliveryMinor,
        });
      }
    }
    const code = structural ? 'CAMPAIGN_NOT_READY' : !fresh ? 'ECONOMICS_NOT_VALIDATED' : unfunded ? 'UNFUNDED_CAMPAIGN' : null;
    return { ready: issues.length === 0, code, issues, inputHash };
  }

  /** Throws the publication error of a non-ready report. */
  static assertReady(report: ReadinessReport): void {
    if (report.ready) return;
    if (report.code === 'UNFUNDED_CAMPAIGN') {
      throw Errors.unprocessable('UNFUNDED_CAMPAIGN', 'The proven worst-case cost exceeds the price and no sponsor funding is committed', report.issues);
    }
    if (report.code === 'ECONOMICS_NOT_VALIDATED') {
      throw Errors.conflict('ECONOMICS_NOT_VALIDATED', 'The current campaign terms have no passing economics validation; validate them again', report.issues);
    }
    throw Errors.conflict('CAMPAIGN_NOT_READY', 'The campaign version does not meet the publication requirements', report.issues);
  }
}

