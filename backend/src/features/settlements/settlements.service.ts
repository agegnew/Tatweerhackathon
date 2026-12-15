import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor } from '../../core/security/actor';
import { AccessService, isUuid } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { BoxChildTermsSnapshot } from '../orders/orders.types';
import {
  FEE_POLICY,
  fundingShortfallMinor,
  LineToReconcile,
  planRefundReversals,
  reconcilePayoutLines,
  REFUND_POLICY,
  RefundLineFact,
  settlementStatus,
  SettlementHold,
  SettlementStatus,
} from './settlement-math';
import { SETTLEMENT_TERMS_SCHEMA, SettlementDto, SettlementListQuery, SettlementTermsSnapshot } from './settlement.types';

/** Platform fee on box payouts: zero until D-006 approves a fee schedule. */
const PLATFORM_FEE_MINOR = 0;

type FactsRow = Row & {
  id: string;
  order_id: string;
  business_id: string;
  region_id: string;
  order_group_id: string;
  amount_minor: number;
  recorded_status: SettlementStatus;
  released_minor: number | null;
  terms_snapshot: SettlementTermsSnapshot;
  cursor_at: string;
  order_status: Parameters<typeof settlementStatus>[0]['orderStatus'];
  financial_status: Parameters<typeof settlementStatus>[0]['financialStatus'];
  adjustment_minor: number;
  open_refunds: number;
  merchandise_minor: number;
  subsidy_minor: number;
  group_payables_minor: number;
  group_refunded_merchandise_minor: number;
  order_reference: string;
  order_group_reference: string;
  business_name_en: string;
  business_name_ar: string | null;
};

/** Live facts of settlements (one row each). `where` is a fixed fragment over `sa` and `o`, never request text. */
const FACTS_SQL = (where: string, tail = '') => `
  SELECT sa.id, sa.order_id, sa.business_id, sa.region_id, sa.order_group_id, sa.amount_minor, sa.status AS recorded_status,
         sa.released_minor, sa.terms_snapshot, ${cursorAtSql('sa.created_at')} AS cursor_at,
         o.status AS order_status, o.financial_status, o.reference AS order_reference, g.reference AS order_group_reference,
         b.name_en AS business_name_en, b.name_ar AS business_name_ar,
         COALESCE((SELECT sum(a.delta_minor) FROM settlement_adjustments a WHERE a.settlement_allocation_id = sa.id), 0)::bigint AS adjustment_minor,
         (SELECT count(*) FROM refunds r WHERE r.order_id = sa.order_id AND r.status IN ('REQUESTED','PENDING'))::int AS open_refunds,
         g.merchandise_minor, g.subsidy_minor,
         (SELECT COALESCE(sum(s2.amount_minor), 0) + COALESCE((SELECT sum(a2.delta_minor) FROM settlement_adjustments a2
                   JOIN settlement_allocations s3 ON s3.id = a2.settlement_allocation_id WHERE s3.order_group_id = sa.order_group_id), 0)
            FROM settlement_allocations s2 WHERE s2.order_group_id = sa.order_group_id)::bigint AS group_payables_minor,
         (SELECT COALESCE(sum(rl.amount_minor), 0) FROM refund_lines rl JOIN refunds r ON r.id = rl.refund_id JOIN orders o2 ON o2.id = r.order_id
           WHERE o2.order_group_id = sa.order_group_id AND r.status = 'SUCCEEDED' AND rl.kind = 'MERCHANDISE')::bigint AS group_refunded_merchandise_minor
    FROM settlement_allocations sa
    JOIN orders o ON o.id = sa.order_id
    JOIN order_groups g ON g.id = sa.order_group_id
    JOIN businesses b ON b.id = sa.business_id
   WHERE ${where}
   ${tail}`;

/**
 * Settlement statements and payout simulation (BE-032, 08 §9, D-003/D-006). Owns `settlement_allocations` and
 * `settlement_adjustments`.
 *
 * One allocation per Liwa Box merchant child order: the merchant's contractual payable = the agreed per-item payouts
 * of its lines (accepted campaign terms; never a share of the box price, never an equal split) less the platform fee
 * (zero). Every later change is an appended adjustment (one per refund line, source key `refund-line:<id>`); the
 * database freezes the payable and rejects edits to adjustments. Statuses are derived from facts by
 * {@link settlementStatus}; reads compute them live, consumers and the release record the last value.
 *
 * Writers: outbox consumers (`box.order_group.paid` → statements, `refund.succeeded` → adjustments,
 * `order.completed` / `order.cancelled` → status) and `simulateSettlementRelease`, which only records a labelled
 * simulated release: there is no transfer, payout provider or live release path (D-003/D-006 OPEN-LIVE).
 *
 * Documented read-only projections of other features (guide §3 rule 2): `order_groups`, `orders`, `order_lines`,
 * `checkout_lines`, `campaign_versions`, `campaign_products`, `campaign_participations`, `campaign_funding`,
 * `box_reservation_funding`, `refunds`, `refund_lines` and `businesses` (display name). Nothing outside the two settlement
 * tables is written.
 */
@Injectable()
export class SettlementsService {
  private readonly logger = new Logger('Settlements');

  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly config: AppConfig,
  ) {}

  // ============================================================================================ statements (consumers)

  /**
   * `box.order_group.paid`: one statement per merchant child, built from database facts (the payload is only the
   * group id). Idempotent: UNIQUE(order_id, business_id) + ON CONFLICT DO NOTHING. Refunds that already succeeded
   * (reordered delivery) are applied right away. Returns the number of new statements.
   */
  async recordBoxStatements(orderGroupId: string): Promise<number> {
    return this.db.transaction(async () => {
      const g = await this.db.maybeOne(`SELECT * FROM order_groups WHERE id = $1`, [orderGroupId]);
      if (!g) throw new Error(`Order group ${orderGroupId} not found`);
      const v = await this.db.one(`SELECT id, campaign_id, version, terms_hash FROM campaign_versions WHERE id = $1`, [g.campaign_version_id]);
      const children = await this.db.query(`SELECT id, business_id, terms_snapshot FROM orders WHERE order_group_id = $1 ORDER BY business_id, id`, [g.id]);
      if (!children.length) throw new Error(`Order group ${orderGroupId} has no child orders`);
      const funding = await this.db.query(
        `SELECT f.campaign_funding_id, f.amount_minor, cf.funder_name, cf.commitment_reference, cf.is_simulated
           FROM box_reservation_funding f JOIN campaign_funding cf ON cf.id = f.campaign_funding_id
          WHERE f.checkout_id = $1 ORDER BY f.campaign_funding_id`,
        [g.checkout_id],
      );
      const contributions = funding.map((f) => ({
        campaignFundingId: f.campaign_funding_id as string,
        funderName: String(f.funder_name).slice(0, 300),
        commitmentReference: String(f.commitment_reference).slice(0, 200),
        amountMinor: Number(f.amount_minor),
        isSimulated: f.is_simulated !== false,
      }));
      const contributed = contributions.reduce((s, c) => s + c.amountMinor, 0);
      const groupIssues =
        contributed === Number(g.subsidy_minor) ? [] : [{ code: 'FUNDING_MISMATCH' as const, expectedMinor: Number(g.subsidy_minor), actualMinor: contributed }];

      const statements = [];
      for (const child of children) {
        const rows = await this.db.query(
          `SELECT ol.id, ol.checkout_line_id, ol.quantity, ol.paid_minor, ol.merchant_payout_minor, cl.campaign_product_id,
                  cp.payout_per_unit_minor, cp.business_id AS terms_business_id,
                  p.id AS participation_id, p.campaign_version_id AS terms_version_id, p.terms_hash AS participation_terms_hash, p.accepted_at,
                  (p.status IN ('ACCEPTED','WITHDRAWN') AND p.accepted_at IS NOT NULL AND p.terms_hash IS NOT NULL) AS accepted
             FROM order_lines ol
             JOIN checkout_lines cl ON cl.id = ol.checkout_line_id
             LEFT JOIN campaign_products cp ON cp.id = cl.campaign_product_id
             LEFT JOIN campaign_participations p ON p.id = cp.participation_id
            WHERE ol.order_id = $1 ORDER BY ol.created_at, ol.id`,
          [child.id],
        );
        const boxTerms = (child.terms_snapshot?.campaign ?? null) as BoxChildTermsSnapshot | null;
        const frozen = new Map((boxTerms?.lines ?? []).map((l) => [l.checkoutLineId, l]));
        const toReconcile: LineToReconcile[] = rows.map((r) => ({
          orderLineId: r.id,
          quantity: r.quantity,
          paidMinor: Number(r.paid_minor),
          frozenPayoutMinor: r.merchant_payout_minor === null ? null : Number(r.merchant_payout_minor),
          snapshotPayoutPerUnitMinor: frozen.get(r.checkout_line_id)?.payoutPerUnitMinor ?? null,
          terms:
            r.payout_per_unit_minor === null || r.payout_per_unit_minor === undefined
              ? null
              : {
                  campaignVersionId: r.terms_version_id,
                  businessId: r.terms_business_id,
                  payoutPerUnitMinor: Number(r.payout_per_unit_minor),
                  accepted: r.accepted === true,
                },
        }));
        const rec = reconcilePayoutLines({ businessId: child.business_id, campaignVersionId: g.campaign_version_id, lines: toReconcile });
        const issues = [...rec.issues];
        if (!boxTerms || boxTerms.campaignVersionId !== g.campaign_version_id || boxTerms.orderGroupId !== g.id) {
          issues.push({ code: 'OTHER_CAMPAIGN_VERSION' });
        }
        const accepted = rows.find((r) => r.participation_id);
        statements.push({
          child,
          payable: rec.payableMinor,
          issues,
          acceptance: accepted
            ? {
                participationId: accepted.participation_id as string,
                termsHash: (accepted.participation_terms_hash as string | null) ?? null,
                acceptedAt: accepted.accepted_at ? new Date(accepted.accepted_at).toISOString() : null,
              }
            : null,
          lines: rec.lines.map((l, i) => ({ ...l, campaignProductId: (rows[i].campaign_product_id as string | null) ?? null })),
        });
      }

      const payoutTotal = statements.reduce((s, x) => s + x.payable, 0);
      const shortfall = fundingShortfallMinor({
        payablesMinor: payoutTotal,
        merchandiseMinor: Number(g.merchandise_minor),
        refundedMerchandiseMinor: 0,
        subsidyMinor: Number(g.subsidy_minor),
      });
      let created = 0;
      for (const st of statements) {
        const snapshot: SettlementTermsSnapshot = {
          schema: SETTLEMENT_TERMS_SCHEMA,
          isSimulated: true,
          campaign: { campaignId: v.campaign_id, campaignVersionId: v.id, version: v.version, termsHash: v.terms_hash ?? null },
          acceptance: st.acceptance,
          orderGroup: {
            id: g.id,
            reference: g.reference,
            merchandiseMinor: Number(g.merchandise_minor),
            deliveryMinor: Number(g.delivery_minor),
            feeMinor: Number(g.fee_minor),
            subsidyMinor: Number(g.subsidy_minor),
            sponsorContributions: contributions,
            payoutTotalMinor: payoutTotal,
            fundingShortfallAtPaymentMinor: shortfall,
          },
          lines: st.lines,
          payoutMinor: st.payable,
          feeMinor: PLATFORM_FEE_MINOR,
          feePolicy: FEE_POLICY,
          refundPolicy: REFUND_POLICY,
          reconciliation: { issues: [...st.issues, ...groupIssues] },
        };
        const row = await this.db.maybeOne(
          `INSERT INTO settlement_allocations(order_id, business_id, region_id, order_group_id, campaign_version_id, amount_minor, fee_minor,
                                             status, is_simulated, terms_snapshot)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',true,$8)
           ON CONFLICT (order_id, business_id) DO NOTHING RETURNING id`,
          [st.child.id, st.child.business_id, g.region_id, g.id, g.campaign_version_id, st.payable - PLATFORM_FEE_MINOR, PLATFORM_FEE_MINOR, JSON.stringify(snapshot)],
        );
        if (row) created += 1;
        if (snapshot.reconciliation.issues.length) {
          this.logger.warn(`order ${st.child.id}: settlement held, ${snapshot.reconciliation.issues.length} reconciliation issue(s)`);
        }
      }
      if (created) {
        // Out-of-order delivery: refunds confirmed before this event are posted now (idempotent per refund line).
        await this.lockGroup(g.id);
        for (const st of statements) await this.postRefundReversals(st.child.id);
        await this.refreshGroup(g.id);
      }
      return created;
    });
  }

  /**
   * `refund.succeeded`: posts the payout reversal of every confirmed refund line of the child order not posted yet
   * ({@link planRefundReversals}), then refreshes the statuses of the whole box (the funding check is box-wide).
   * Allocations of the box are locked in id order first, so concurrent consumers cannot deadlock or double-post.
   */
  async applyRefunds(orderId: string): Promise<number> {
    return this.db.transaction(async () => {
      const sa = await this.db.maybeOne<{ order_group_id: string }>(`SELECT order_group_id FROM settlement_allocations WHERE order_id = $1`, [orderId]);
      if (!sa) return 0; // Not a box child, or its statement is not recorded yet (it applies existing refunds itself).
      await this.lockGroup(sa.order_group_id);
      const posted = await this.postRefundReversals(orderId);
      await this.refreshGroup(sa.order_group_id);
      return posted;
    });
  }

  /** `order.completed` / `order.cancelled`: records the recomputed status of the child's box. */
  async refreshForOrder(orderId: string): Promise<void> {
    await this.db.transaction(async () => {
      const sa = await this.db.maybeOne<{ order_group_id: string }>(`SELECT order_group_id FROM settlement_allocations WHERE order_id = $1`, [orderId]);
      if (!sa) return;
      await this.lockGroup(sa.order_group_id);
      await this.refreshGroup(sa.order_group_id);
    });
  }

  // ============================================================================================ reads

  /**
   * listMerchantSettlements — finance.read on the business; its own statements only. A branch-limited member sees only
   * the statements of child orders sold at the branches it covers, as in listMerchantOrders.
   */
  async listForBusiness(actor: Actor, businessId: string, query: SettlementListQuery): Promise<{ items: SettlementDto[]; nextCursor: string | null }> {
    const access = await this.access.requireBusiness(actor, businessId, 'finance.read');
    return this.page('sa.business_id', access.businessId, query, access.allBranches ? null : access.branchIds);
  }

  /** listRegionSettlements — region.campaigns.finance; statements of boxes sold in the region. */
  async listForRegion(actor: Actor, regionId: string, query: SettlementListQuery): Promise<{ items: SettlementDto[]; nextCursor: string | null }> {
    const access = await this.access.requireRegion(actor, regionId, 'region.campaigns.finance');
    return this.page('sa.region_id', access.regionId, query);
  }

  // ============================================================================================ simulated release

  /** Simulated release is available only in local/test/demo environments with demo features on. */
  get releaseEnabled(): boolean {
    return this.config.demoEnabled && !this.config.isProductionLike;
  }

  /**
   * simulateSettlementRelease — region.campaigns.finance + demo environment; runs inside the @Idempotent transaction.
   * Locks the child order (share: blocks a concurrent refund request) then the allocation, and records the release of
   * the current net payable only when the live status is ELIGIBLE. No transfer of any kind is initiated.
   */
  async simulateRelease(actor: Actor, regionId: string, settlementId: string): Promise<SettlementDto> {
    const access = await this.access.requireRegion(actor, regionId, 'region.campaigns.finance');
    if (!this.releaseEnabled) throw Errors.featureDisabled('Simulated settlement release');
    if (!isUuid(settlementId)) throw Errors.notFound('Settlement not found');
    return this.db.transaction(async () => {
      const peek = await this.db.maybeOne<{ order_id: string; business_id: string }>(
        `SELECT order_id, business_id FROM settlement_allocations WHERE id = $1 AND region_id = $2`,
        [settlementId, access.regionId],
      );
      if (!peek) throw Errors.notFound('Settlement not found');
      if ((await this.access.affiliatedBusinessIds(access.userId)).includes(peek.business_id)) {
        throw Errors.forbidden('You are affiliated with this business; another administrator must release its settlement', 'CONFLICT_OF_INTEREST');
      }
      await this.db.query(`SELECT id FROM orders WHERE id = $1 FOR SHARE`, [peek.order_id]);
      await this.db.one(`SELECT id FROM settlement_allocations WHERE id = $1 FOR UPDATE`, [settlementId]);
      // A refund can be SUCCEEDED before its refund.succeeded consumer has posted the reversal (outbox lag). Post any
      // outstanding reversal of this child now (idempotent per refund line; the allocation lock serializes it with
      // the consumer), so the frozen release amount never includes merchandise that was already refunded.
      await this.postRefundReversals(peek.order_id);
      const [row] = await this.db.query<FactsRow>(FACTS_SQL('sa.id = $1'), [settlementId]);
      const { status, holds } = this.statusOf(row);
      this.assertReleasable(status, holds);
      const net = Number(row.amount_minor) + Number(row.adjustment_minor);
      await this.db.exec(
        `UPDATE settlement_allocations SET status = 'SIMULATED_PAID', released_minor = $2, released_at = now(), released_by = $3, updated_at = now()
          WHERE id = $1 AND released_at IS NULL`,
        [settlementId, net, access.userId],
      );
      await this.audit.record({
        action: 'settlement.simulated_release',
        resourceType: 'settlement_allocation',
        resourceId: settlementId,
        actorUserId: access.userId,
        businessId: peek.business_id,
        regionId: access.regionId,
        detail: { orderId: peek.order_id, orderGroupId: row.order_group_id, releasedMinor: net, isSimulated: true, transfer: 'NONE' },
      });
      await this.outbox.publish({
        type: 'settlement.simulated_release',
        aggregateType: 'settlement_allocation',
        aggregateId: settlementId,
        payload: {
          settlementId,
          orderId: peek.order_id,
          orderGroupId: row.order_group_id,
          businessId: peek.business_id,
          regionId: access.regionId,
          releasedMinor: net,
          isSimulated: true,
        },
      });
      return this.toDto({ ...row, released_minor: net }, 'SIMULATED_PAID');
    });
  }

  // ============================================================================================ internals

  private assertReleasable(status: SettlementStatus, holds: SettlementHold[]): void {
    if (status === 'ELIGIBLE') return;
    if (status === 'HELD') {
      throw Errors.conflict('SETTLEMENT_HELD', 'This settlement is on hold and cannot be released', holds.map((code) => ({ code })));
    }
    if (status === 'SIMULATED_PAID') throw Errors.conflict('SETTLEMENT_ALREADY_RELEASED', 'This settlement was already released (simulated)');
    throw Errors.conflict('SETTLEMENT_NOT_ELIGIBLE', 'This settlement is not eligible for release', [
      { status, code: status === 'REVERSED' ? 'NOTHING_PAYABLE' : 'FULFILLMENT_NOT_COMPLETED' },
    ]);
  }

  /** Locks every allocation of a box in id order (the single lock order of all settlement writers). */
  private async lockGroup(orderGroupId: string): Promise<void> {
    await this.db.query(`SELECT id FROM settlement_allocations WHERE order_group_id = $1 ORDER BY id FOR UPDATE`, [orderGroupId]);
  }

  /**
   * Posts the not-yet-posted refund-line reversals of one child order. Caller holds the box lock or, for a release,
   * this child's allocation lock: only this allocation's adjustments are written, and every other writer
   * (applyRefunds, recordBoxStatements) takes the box lock, which includes this allocation.
   */
  private async postRefundReversals(orderId: string): Promise<number> {
    const sa = await this.db.maybeOne(`SELECT id, released_at, terms_snapshot FROM settlement_allocations WHERE order_id = $1`, [orderId]);
    if (!sa) return 0;
    const snapshot = sa.terms_snapshot as SettlementTermsSnapshot;
    const facts = await this.db.query(
      `SELECT rl.id, rl.refund_id, rl.order_line_id, rl.kind, rl.quantity, rl.amount_minor
         FROM refund_lines rl JOIN refunds r ON r.id = rl.refund_id
        WHERE r.order_id = $1 AND r.status = 'SUCCEEDED'
        ORDER BY r.confirmed_at, r.id, rl.id`,
      [orderId],
    );
    if (!facts.length) return 0;
    const refundLines: RefundLineFact[] = facts.map((f) => ({
      refundLineId: f.id,
      refundId: f.refund_id,
      orderLineId: f.order_line_id ?? null,
      kind: f.kind,
      quantity: f.quantity ?? null,
      amountMinor: Number(f.amount_minor),
    }));
    const postedRows = await this.db.query<{ source_key: string; delta_minor: number }>(
      `SELECT source_key, delta_minor FROM settlement_adjustments WHERE settlement_allocation_id = $1 AND source_key LIKE 'refund-line:%'`,
      [sa.id],
    );
    const posted = new Map(postedRows.map((p) => [p.source_key.slice('refund-line:'.length), -Number(p.delta_minor)]));
    const plan = planRefundReversals(snapshot.lines, refundLines, posted);
    const afterRelease = sa.released_at ? ' after the simulated release (recovery due, simulated)' : '';
    let count = 0;
    for (const p of plan) {
      const units = refundLines.find((r) => r.refundLineId === p.refundLineId)?.quantity ?? null;
      const why =
        p.basis === 'UNITS'
          ? `Refund of ${units} unit(s): agreed payout per unit reversed`
          : p.basis === 'PRO_RATA'
            ? 'Buyer compensation: same share of the line payout reversed'
            : 'Line fully refunded: remaining line payout reversed';
      const inserted = await this.db.maybeOne(
        `INSERT INTO settlement_adjustments(settlement_allocation_id, refund_id, delta_minor, reason, source_key)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (source_key) DO NOTHING RETURNING id`,
        [sa.id, p.refundId, -p.reversalMinor, `${why}${afterRelease} [${REFUND_POLICY}]`, `refund-line:${p.refundLineId}`],
      );
      if (inserted) count += 1;
    }
    return count;
  }

  /** Records the live status of every allocation of a box. Caller holds the box lock. */
  private async refreshGroup(orderGroupId: string): Promise<void> {
    const rows = await this.db.query<FactsRow>(FACTS_SQL('sa.order_group_id = $1', 'ORDER BY sa.id'), [orderGroupId]);
    for (const row of rows) {
      const { status } = this.statusOf(row);
      if (status !== row.recorded_status) {
        await this.db.exec(`UPDATE settlement_allocations SET status = $2, updated_at = now() WHERE id = $1`, [row.id, status]);
      }
    }
  }

  private statusOf(row: FactsRow): { status: SettlementStatus; holds: SettlementHold[] } {
    return settlementStatus({
      netMinor: Number(row.amount_minor) + Number(row.adjustment_minor),
      released: row.released_minor !== null && row.released_minor !== undefined,
      orderStatus: row.order_status,
      financialStatus: row.financial_status,
      openRefunds: Number(row.open_refunds),
      fundingShortfallMinor: fundingShortfallMinor({
        payablesMinor: Number(row.group_payables_minor),
        merchandiseMinor: Number(row.merchandise_minor),
        refundedMerchandiseMinor: Number(row.group_refunded_merchandise_minor),
        subsidyMinor: Number(row.subsidy_minor),
      }),
      termsIssues: row.terms_snapshot?.reconciliation?.issues?.length ?? 1,
    });
  }

  private toDto(row: FactsRow, status: SettlementStatus = this.statusOf(row).status): SettlementDto {
    return {
      id: row.id,
      businessId: row.business_id,
      orderId: row.order_id,
      amountMinor: Number(row.amount_minor),
      adjustmentMinor: Number(row.adjustment_minor),
      status,
      isSimulated: true,
      businessName: row.business_name_ar ? { en: row.business_name_en, ar: row.business_name_ar } : { en: row.business_name_en },
      orderReference: row.order_reference,
      orderGroupReference: row.order_group_reference,
    };
  }

  /** One page of statements in the scope; `branchIds` (null = every branch) limits them to child orders of those branches. */
  private async page(column: 'sa.business_id' | 'sa.region_id', scopeId: string, query: SettlementListQuery, branchIds: string[] | null = null) {
    const c = readCursor(query.cursor);
    const rows = await this.db.query<FactsRow>(
      FACTS_SQL(
        `${column} = $1 AND ($2::timestamptz IS NULL OR (sa.created_at, sa.id) < ($2::timestamptz, $3::uuid))
         AND ($5::uuid[] IS NULL OR o.branch_id = ANY($5::uuid[]))`,
        'ORDER BY sa.created_at DESC, sa.id DESC LIMIT $4',
      ),
      [scopeId, c?.at ?? null, c?.id ?? null, query.limit + 1, branchIds],
    );
    const page = pageOf(rows, query.limit);
    return { items: page.rows.map((r) => this.toDto(r)), nextCursor: page.nextCursor };
  }
}
