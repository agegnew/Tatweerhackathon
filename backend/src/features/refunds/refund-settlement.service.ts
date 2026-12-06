import { BeforeApplicationShutdown, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import {
  CreateRefundResult,
  PaymentProvider,
  ProviderOutcome,
  ProviderRefundStatus,
  VerifiedProviderEvent,
} from '../../core/integrations/payments/payment-provider';
import { JobRegistry } from '../../core/jobs/job-registry';
import { OutboxService } from '../../core/messaging/outbox.service';
import { checkoutPayeeKey } from '../airpay/checkout.types';
import { DemoWalletService } from '../demo-wallet/demo-wallet.service';
import { InventoryService } from '../inventory/inventory.service';
import { isUuid } from '../memberships/access.service';
import { OrdersService } from '../orders/orders.service';
import { FinancialStatus } from '../orders/orders.types';
import { PaymentAttemptsService } from '../payments/payment-attempts.service';
import { AttemptStatus, isManualAttempt } from '../payments/payment.types';
import { ProviderRefundEventHandler, ProviderRefundEvents, RefundEventDisposition } from '../payments/provider-refund-events';
import { ReconciliationService } from '../payments/reconciliation.service';
import { OPEN_STATUSES, RefundState, refundStateOf, RefundStatus } from './refund.types';

export const REFUND_PROVIDER_SYNC_JOB = 'refunds.provider-sync';

/** Refund rows locked in the stable order of every refund transaction: order → payment attempt → refund. */
export interface LockedRefund {
  refund: Row;
  /** Locked order (with region_id) for ORDER refunds; null for UNAPPLIED_CAPTURE. */
  order: Row | null;
  attempt: Row;
}

/** guide §4 `refund.succeeded` payload (exact field set). */
export interface RefundSucceededPayload {
  refundId: string;
  orderId: string | null;
  businessId: string;
  regionId: string;
  customerUserId: string | null;
  amountMinor: number;
  remainingEligibleMerchandiseMinor: number;
  fullyRefunded: boolean;
}

export interface SuccessEvidence {
  source: 'MANUAL' | 'PROVIDER_EVENT' | 'PROVIDER_INSPECTION' | 'DEMO_WALLET';
  actorUserId?: string | null;
  providerReference?: string | null;
  providerEventId?: string | null;
  manualReference?: string | null;
  method?: string | null;
  reason?: string | null;
}

export interface FailureEvidence {
  source: 'PROVIDER_SUBMISSION' | 'PROVIDER_EVENT' | 'PROVIDER_INSPECTION';
  outcome: Extract<ProviderOutcome, 'FAILED' | 'CANCELLED'>;
  providerReference?: string | null;
  providerEventId?: string | null;
}

const ATTEMPT_STATUS: Record<RefundState, Extract<AttemptStatus, 'SUCCEEDED' | 'REFUND_PENDING' | 'PARTIALLY_REFUNDED' | 'REFUNDED'>> = {
  NONE: 'SUCCEEDED',
  PENDING: 'REFUND_PENDING',
  PARTIAL: 'PARTIALLY_REFUNDED',
  FULL: 'REFUNDED',
};
const ORDER_STATUS: Record<RefundState, FinancialStatus> = {
  NONE: 'PAID',
  PENDING: 'REFUND_PENDING',
  PARTIAL: 'PARTIALLY_REFUNDED',
  FULL: 'REFUNDED',
};

/** Stable provider idempotency key of a refund: the durable refund identity (12-API §3). */
export function providerRefundKey(refundId: string): string {
  return `liwa-refund:${refundId}`;
}

function aed(minor: number): string {
  return `AED ${(minor / 100).toFixed(2)}`;
}

/**
 * Refund settlement (BE-020): the single place where a refund becomes final, plus the provider side of refunds.
 *
 *  - `markSucceeded` / `markFailed` move an open refund (REQUESTED/PENDING) to its final state exactly once
 *    (conditional UPDATE), recompute the attempt refund status and the order financial status, restock only lines
 *    explicitly declared resaleable (restock policy RESTOCK; source key `refund:<refundLineId>`), publish
 *    `refund.succeeded` once and audit. The checkout stays PAID and the order fulfillment status is never touched.
 *  - Provider refunds are persisted first (capacity reserved), then submitted OUTSIDE any transaction with the stable
 *    key `liwa-refund:<refundId>` (after commit, retried by the `refunds.provider-sync` job on outage). A provider
 *    answer only records the provider reference (→ PENDING) or a refusal (→ FAILED); completion comes only from a
 *    verified refund webhook (`handleRefundEvent`, via payments' ProviderRefundEvents) or an authenticated inspection
 *    (`recheck`, run by the same job). Duplicate and out-of-order provider events are idempotent; success reported
 *    after a recorded failure opens a reconciliation case instead of silently changing money state.
 *
 * Documented read-only cross-feature reads (guide §3 rule 2): `payment_attempts`/`checkouts` (provider reference,
 * merchant destination and payer of an unapplied capture) and `reconciliation_cases` (open cases of an attempt).
 * Writes to those tables go through PaymentAttemptsService, OrdersService, ReconciliationService and InventoryService.
 */
@Injectable()
export class RefundSettlementService implements OnModuleInit, BeforeApplicationShutdown, ProviderRefundEventHandler {
  private readonly logger = new Logger('Refunds');
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    private readonly db: Db,
    private readonly provider: PaymentProvider,
    private readonly orders: OrdersService,
    private readonly attempts: PaymentAttemptsService,
    private readonly reconciliation: ReconciliationService,
    private readonly inventory: InventoryService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly jobs: JobRegistry,
    private readonly refundEvents: ProviderRefundEvents,
    private readonly wallet: DemoWalletService,
  ) {}

  onModuleInit(): void {
    this.refundEvents.register(this);
    this.jobs.register({ name: REFUND_PROVIDER_SYNC_JOB, intervalMs: 60_000, run: async () => void (await this.syncProviderRefunds()) });
  }

  async beforeApplicationShutdown(): Promise<void> {
    await Promise.allSettled([...this.inflight]);
  }

  // ============================================================================================ locking & state

  /** Locks order → payment attempt → refund. Must run inside a transaction. */
  async lockRefund(refundId: string): Promise<LockedRefund | null> {
    if (!this.db.inTransaction()) throw new Error('lockRefund must run inside a transaction');
    if (!isUuid(refundId)) return null;
    const peek = await this.db.maybeOne<{ order_id: string | null; payment_attempt_id: string }>(
      `SELECT order_id, payment_attempt_id FROM refunds WHERE id = $1`,
      [refundId],
    );
    if (!peek) return null;
    const order = peek.order_id ? await this.orders.lockOrder(peek.order_id) : null;
    const attempt = await this.attempts.lockAttempt(peek.payment_attempt_id);
    if (!attempt || (peek.order_id && !order)) return null;
    const refund = await this.db.one(`SELECT * FROM refunds WHERE id = $1 FOR UPDATE`, [refundId]);
    return { refund, order, attempt };
  }

  /**
   * Recomputes the payment attempt refund status and the order financial status from refund facts. The caller holds
   * the attempt (and order) locks and passes the rows as locked, before any other change to them in its transaction.
   * Captured money is never moved back to unpaid: the checkout keeps PAID and fulfillment is not touched.
   */
  async recomputeMoneyState(attempt: Row, order: Row | null): Promise<void> {
    const a = await this.db.one<{ succeeded: number; open: number }>(
      `SELECT COALESCE(sum(amount_minor) FILTER (WHERE status = 'SUCCEEDED'), 0)::bigint AS succeeded,
              COALESCE(sum(amount_minor) FILTER (WHERE status IN ('REQUESTED','PENDING')), 0)::bigint AS open
         FROM refunds WHERE payment_attempt_id = $1`,
      [attempt.id],
    );
    const attemptStatus = ATTEMPT_STATUS[refundStateOf(attempt.amount_minor, a.succeeded, a.open)];
    if (attempt.status !== attemptStatus) await this.attempts.setRefundStatus(attempt.id, attemptStatus);
    if (!order) return;
    const o = await this.db.one<{ succeeded: number; open: number }>(
      `SELECT COALESCE(sum(amount_minor) FILTER (WHERE status = 'SUCCEEDED'), 0)::bigint AS succeeded,
              COALESCE(sum(amount_minor) FILTER (WHERE status IN ('REQUESTED','PENDING')), 0)::bigint AS open
         FROM refunds WHERE order_id = $1`,
      [order.id],
    );
    const financial = ORDER_STATUS[refundStateOf(order.total_minor, o.succeeded, o.open)];
    if (order.financial_status !== 'DISPUTED' && order.financial_status !== financial) await this.orders.setFinancialStatus(order.id, financial);
  }

  // ============================================================================================ final transitions

  /** Open refund → SUCCEEDED, exactly once (returns null when it was already final). Caller holds `lockRefund`. */
  async markSucceeded(ctx: LockedRefund, evidence: SuccessEvidence): Promise<Row | null> {
    const updated = await this.db.maybeOne(
      `UPDATE refunds SET status = 'SUCCEEDED', confirmed_at = now(), provider_reference = COALESCE(provider_reference, $2),
              manual_return_reference = COALESCE($3, manual_return_reference),
              manual_return_confirmed_by = COALESCE($4, manual_return_confirmed_by), updated_at = now()
        WHERE id = $1 AND status IN ('REQUESTED','PENDING') RETURNING *`,
      [
        ctx.refund.id,
        evidence.providerReference ?? null,
        evidence.manualReference ?? null,
        evidence.source === 'MANUAL' ? (evidence.actorUserId ?? null) : null,
      ],
    );
    if (!updated) return null;
    await this.recomputeMoneyState(ctx.attempt, ctx.order);
    const restocked = ctx.order && updated.restock_policy === 'RESTOCK' ? await this.restockLines(updated, ctx.order, null, evidence.actorUserId ?? null) : [];
    const payload = await this.succeededPayload(updated, ctx);
    await this.outbox.publish({ type: 'refund.succeeded', aggregateType: 'refund', aggregateId: updated.id, aggregateVersion: 1, payload: { ...payload } });
    await this.audit.record({
      action: evidence.source === 'MANUAL' ? 'refund.manual_return_confirmed' : 'refund.succeeded',
      resourceType: 'refund',
      resourceId: updated.id,
      actorUserId: evidence.actorUserId ?? null,
      businessId: payload.businessId,
      regionId: payload.regionId,
      reason: evidence.reason ?? null,
      detail: {
        scope: updated.refund_scope,
        orderId: updated.order_id,
        paymentAttemptId: ctx.attempt.id,
        amountMinor: updated.amount_minor,
        assurance: evidence.source === 'MANUAL' ? 'MERCHANT_CONFIRMED' : ctx.attempt.assurance,
        method: evidence.method ?? ctx.attempt.method,
        source: evidence.source,
        providerReference: updated.provider_reference ?? null,
        providerEventId: evidence.providerEventId ?? null,
        terminalRefundReference: evidence.manualReference ?? null,
        restockPolicy: updated.restock_policy,
        restockedRefundLineIds: restocked,
        fullyRefunded: payload.fullyRefunded,
      },
    });
    if (updated.refund_scope === 'UNAPPLIED_CAPTURE') await this.updateUnappliedCases(ctx.attempt, updated, 'SUCCEEDED');
    return updated;
  }

  /**
   * Demo wallet refunds (BE-033) complete in the request transaction: the wallet ledger itself is the authoritative
   * money record, so there is no provider round trip. Reverses the attempt's forward transfer (MERCHANT → USER,
   * one reversal per refund, never more than the payment in total) and then marks the refund SUCCEEDED exactly once
   * through `markSucceeded` (money state, restock policy, `refund.succeeded`, audit). Re-locks order → attempt →
   * refund so the recomputation sees fresh rows. Returns null when the refund does not exist.
   */
  async settleDemoWalletRefund(refundId: string, actorUserId: string | null): Promise<Row | null> {
    const ctx = await this.lockRefund(refundId);
    if (!ctx) return null;
    if (!this.wallet.isWalletAttempt(ctx.attempt)) throw new Error('settleDemoWalletRefund: not a demo wallet payment');
    if (!OPEN_STATUSES.includes(ctx.refund.status)) return ctx.refund;
    const transfer = await this.wallet.refundToPayer({
      refundId: ctx.refund.id,
      paymentAttemptId: ctx.attempt.id,
      amountMinor: ctx.refund.amount_minor,
      reason: `Refund${ctx.order?.reference ? ` of order ${ctx.order.reference}` : ''} (simulated demo funds)`,
    });
    return (
      (await this.markSucceeded(ctx, { source: 'DEMO_WALLET', actorUserId, providerReference: transfer.id, method: 'DEMO_WALLET' })) ?? ctx.refund
    );
  }

  /** Open refund → FAILED/CANCELLED (capacity released), exactly once. Caller holds `lockRefund`. */
  async markFailed(ctx: LockedRefund, evidence: FailureEvidence): Promise<Row | null> {
    const status: RefundStatus = evidence.outcome === 'CANCELLED' ? 'CANCELLED' : 'FAILED';
    const updated = await this.db.maybeOne(
      `UPDATE refunds SET status = $2, provider_reference = COALESCE(provider_reference, $3), updated_at = now()
        WHERE id = $1 AND status IN ('REQUESTED','PENDING') RETURNING *`,
      [ctx.refund.id, status, evidence.providerReference ?? null],
    );
    if (!updated) return null;
    await this.recomputeMoneyState(ctx.attempt, ctx.order);
    const scope = ctx.order ?? (await this.checkoutOf(ctx.attempt.checkout_id));
    await this.audit.record({
      action: 'refund.failed',
      resourceType: 'refund',
      resourceId: updated.id,
      businessId: scope.business_id ?? null,
      regionId: scope.region_id ?? null,
      detail: {
        scope: updated.refund_scope,
        orderId: updated.order_id,
        paymentAttemptId: ctx.attempt.id,
        amountMinor: updated.amount_minor,
        status,
        source: evidence.source,
        providerReference: updated.provider_reference ?? null,
        providerEventId: evidence.providerEventId ?? null,
      },
    });
    if (updated.refund_scope === 'UNAPPLIED_CAPTURE') await this.updateUnappliedCases(ctx.attempt, updated, 'FAILED');
    return updated;
  }

  /**
   * Restocks MERCHANDISE refund lines with a quantity (all of them, or only `onlyLineIds`) at the order's branch,
   * one RETURN movement per refund line under source key `refund:<refundLineId>` (idempotent). Returns the line ids.
   */
  async restockLines(refund: Row, order: Row, onlyLineIds: string[] | null, actorUserId: string | null): Promise<string[]> {
    const lines = await this.db.query(
      `SELECT id, order_line_id, quantity FROM refund_lines
        WHERE refund_id = $1 AND kind = 'MERCHANDISE' AND quantity IS NOT NULL ORDER BY id`,
      [refund.id],
    );
    const record = await this.orders.getOrderRecord(order.id);
    const variantOf = new Map((record?.lines ?? []).map((l) => [l.id as string, l.variant_id as string]));
    const done: string[] = [];
    for (const l of lines) {
      if (onlyLineIds && !onlyLineIds.includes(l.id)) continue;
      const variantId = variantOf.get(l.order_line_id);
      if (!variantId) continue;
      await this.inventory.restock({
        businessId: order.business_id,
        branchId: order.branch_id,
        variantId,
        quantity: l.quantity,
        sourceKey: `refund:${l.id}`,
        reason: `Resaleable return (refund ${refund.id})`,
        actorUserId,
      });
      done.push(l.id);
    }
    return done;
  }

  private async succeededPayload(r: Row, ctx: LockedRefund): Promise<RefundSucceededPayload> {
    if (ctx.order) {
      const o = ctx.order;
      const sums = await this.db.one<{ refunded: number; merchandise: number }>(
        `SELECT COALESCE((SELECT sum(amount_minor) FROM refunds WHERE order_id = $1 AND status = 'SUCCEEDED'), 0)::bigint AS refunded,
                COALESCE((SELECT sum(rl.amount_minor) FROM refund_lines rl JOIN refunds rf ON rf.id = rl.refund_id
                           WHERE rf.order_id = $1 AND rf.status = 'SUCCEEDED' AND rl.kind = 'MERCHANDISE'), 0)::bigint AS merchandise`,
        [o.id],
      );
      return {
        refundId: r.id,
        orderId: o.id,
        businessId: o.business_id,
        regionId: o.region_id,
        customerUserId: o.customer_user_id ?? null,
        amountMinor: r.amount_minor,
        remainingEligibleMerchandiseMinor: Math.max(0, o.merchandise_minor - sums.merchandise),
        fullyRefunded: sums.refunded >= o.total_minor,
      };
    }
    const c = await this.checkoutOf(ctx.attempt.checkout_id);
    const sums = await this.db.one<{ refunded: number }>(
      `SELECT COALESCE(sum(amount_minor), 0)::bigint AS refunded FROM refunds WHERE payment_attempt_id = $1 AND status = 'SUCCEEDED'`,
      [ctx.attempt.id],
    );
    return {
      refundId: r.id,
      orderId: null,
      businessId: c.business_id,
      regionId: c.region_id,
      customerUserId: c.payer_user_id ?? null,
      amountMinor: r.amount_minor,
      remainingEligibleMerchandiseMinor: 0,
      fullyRefunded: sums.refunded >= ctx.attempt.amount_minor,
    };
  }

  /** Unapplied-capture refunds keep their reconciliation cases truthful: resolved only once the capture is returned. */
  private async updateUnappliedCases(attempt: Row, refund: Row, outcome: 'SUCCEEDED' | 'FAILED'): Promise<void> {
    const cases = await this.db.query<{ id: string }>(
      `SELECT id FROM reconciliation_cases WHERE payment_attempt_id = $1 AND status <> 'RESOLVED' ORDER BY id`,
      [attempt.id],
    );
    if (!cases.length) return;
    const s = await this.db.one<{ succeeded: number; open: number }>(
      `SELECT COALESCE(sum(amount_minor) FILTER (WHERE status = 'SUCCEEDED'), 0)::bigint AS succeeded,
              COALESCE(sum(amount_minor) FILTER (WHERE status IN ('REQUESTED','PENDING')), 0)::bigint AS open
         FROM refunds WHERE payment_attempt_id = $1`,
      [attempt.id],
    );
    const remaining = Math.max(0, attempt.amount_minor - s.succeeded);
    for (const c of cases) {
      if (outcome === 'SUCCEEDED' && remaining === 0) {
        await this.reconciliation.setStatus(
          c.id,
          'RESOLVED',
          `Captured ${aed(attempt.amount_minor)} returned to the original payment method (refund ${refund.id}); no order was created`,
          { refundId: refund.id, refundedMinor: s.succeeded },
        );
      } else if (outcome === 'SUCCEEDED') {
        await this.reconciliation.setStatus(
          c.id,
          'INVESTIGATING',
          `Refund ${refund.id} returned ${aed(refund.amount_minor)}; ${aed(remaining)} of the capture is still held`,
          { refundId: refund.id, refundedMinor: s.succeeded, pendingRefundMinor: s.open },
        );
      } else {
        await this.reconciliation.setStatus(
          c.id,
          'INVESTIGATING',
          `Refund ${refund.id} did not complete at the provider; ${aed(remaining)} of the capture is still held`,
          { refundId: refund.id, failedRefundMinor: refund.amount_minor },
        );
      }
    }
  }

  private async checkoutOf(checkoutId: string): Promise<Row> {
    return this.db.one(`SELECT id, business_id, branch_id, region_id, campaign_version_id, payer_user_id, payer_guest_session_id FROM checkouts WHERE id = $1`, [checkoutId]);
  }

  // ============================================================================================ provider side

  /**
   * Submits a persisted REQUESTED provider refund after the request committed. Fire-and-forget: the database
   * connection of the request is released before the provider call; a failure leaves the refund REQUESTED for the
   * `refunds.provider-sync` job, which retries with the same provider idempotency key.
   */
  scheduleSubmission(refundId: string): void {
    const p: Promise<void> = this.db
      .detached(() => this.submitToProvider(refundId))
      .catch((err) => this.logger.warn(`refund ${refundId}: provider submission deferred (${(err as Error).message})`))
      .finally(() => this.inflight.delete(p));
    this.inflight.add(p);
  }

  /** Calls the provider for a REQUESTED refund (outside any transaction) and records its acknowledgement. */
  async submitToProvider(refundId: string): Promise<void> {
    if (this.db.inTransaction()) throw new Error('Provider refund calls must run outside database transactions');
    const r = await this.db.maybeOne(
      `SELECT r.id, r.status, r.amount_minor, r.provider_reference, pa.provider, pa.provider_reference AS payment_reference, c.business_id, c.campaign_version_id
         FROM refunds r JOIN payment_attempts pa ON pa.id = r.payment_attempt_id JOIN checkouts c ON c.id = pa.checkout_id
        WHERE r.id = $1`,
      [refundId],
    );
    if (!r || r.status !== 'REQUESTED' || r.provider_reference || r.provider !== this.provider.name || !r.payment_reference) return;
    let result: CreateRefundResult;
    try {
      result = await this.provider.createRefund({
        refundId: r.id,
        idempotencyKey: providerRefundKey(r.id),
        paymentReference: r.payment_reference,
        amountMinor: r.amount_minor,
        currency: 'AED',
        merchantAccount: this.provider.merchantAccountFor(checkoutPayeeKey(r)),
      });
    } catch (err) {
      this.logger.warn(`refund ${refundId}: provider unavailable, will retry (${(err as Error).message})`);
      return;
    }
    await this.db.transaction(async () => {
      const ctx = await this.lockRefund(refundId);
      if (!ctx) return;
      if (ctx.refund.status !== 'REQUESTED') {
        // A verified event got here first; keep the reference for later events/inspection.
        await this.db.exec(`UPDATE refunds SET provider_reference = $2, updated_at = now() WHERE id = $1 AND provider_reference IS NULL`, [
          refundId,
          result.refundReference,
        ]);
        return;
      }
      if (result.outcome === 'FAILED' || result.outcome === 'CANCELLED') {
        await this.markFailed(ctx, { source: 'PROVIDER_SUBMISSION', outcome: result.outcome, providerReference: result.refundReference });
        return;
      }
      // Accepted (even if reported SUCCEEDED synchronously): final only on a verified event or inspection.
      await this.db.exec(`UPDATE refunds SET status = 'PENDING', provider_reference = $2, updated_at = now() WHERE id = $1`, [
        refundId,
        result.refundReference,
      ]);
    });
  }

  /**
   * Authenticated provider inspection of an open provider refund (the recheck path). Applies only a definitive
   * outcome that matches the refund (amount, currency, original payment); anything else leaves it open.
   */
  async recheck(refundId: string): Promise<Row | null> {
    const r = await this.db.maybeOne(
      `SELECT r.*, pa.provider FROM refunds r JOIN payment_attempts pa ON pa.id = r.payment_attempt_id WHERE r.id = $1`,
      [refundId],
    );
    if (!r || !OPEN_STATUSES.includes(r.status) || !r.provider_reference || r.provider !== this.provider.name) return r;
    let status: ProviderRefundStatus;
    try {
      status = await this.provider.inspectRefund(r.provider_reference);
    } catch {
      return r;
    }
    if (status.outcome === 'PENDING') return r;
    const outcome = status.outcome;
    return this.db.transaction(async () => {
      const ctx = await this.lockRefund(refundId);
      if (!ctx) return null;
      if (!OPEN_STATUSES.includes(ctx.refund.status)) return ctx.refund;
      const mismatch =
        (status.amountMinor !== undefined && status.amountMinor !== ctx.refund.amount_minor) ||
        (status.currency !== undefined && status.currency !== ctx.attempt.currency) ||
        (status.paymentReference !== undefined && status.paymentReference !== ctx.attempt.provider_reference);
      if (mismatch) {
        await this.audit.record({
          action: 'refund.provider_status_mismatch',
          resourceType: 'refund',
          resourceId: ctx.refund.id,
          businessId: ctx.order?.business_id ?? null,
          detail: { reportedAmountMinor: status.amountMinor ?? null, expectedAmountMinor: ctx.refund.amount_minor, outcome: status.outcome },
        });
        return ctx.refund;
      }
      if (outcome === 'SUCCEEDED') {
        return (await this.markSucceeded(ctx, { source: 'PROVIDER_INSPECTION', providerReference: status.refundReference })) ?? ctx.refund;
      }
      return (await this.markFailed(ctx, { source: 'PROVIDER_INSPECTION', outcome, providerReference: status.refundReference })) ?? ctx.refund;
    });
  }

  /** Job `refunds.provider-sync`: submit REQUESTED provider refunds (outage retry) and recheck PENDING ones. */
  async syncProviderRefunds(limit = 50): Promise<number> {
    await Promise.allSettled([...this.inflight]);
    const due = await this.db.query<{ id: string; status: RefundStatus; provider_reference: string | null }>(
      `SELECT r.id, r.status, r.provider_reference FROM refunds r JOIN payment_attempts pa ON pa.id = r.payment_attempt_id
        WHERE r.status IN ('REQUESTED','PENDING') AND pa.provider = $1
        ORDER BY r.updated_at, r.id LIMIT $2`,
      [this.provider.name, limit],
    );
    let handled = 0;
    for (const r of due) {
      try {
        if (!r.provider_reference) {
          if (r.status === 'REQUESTED') await this.submitToProvider(r.id);
        } else {
          await this.recheck(r.id);
        }
        handled += 1;
      } catch (err) {
        this.logger.warn(`refund ${r.id}: provider sync failed (${(err as Error).message})`);
      }
    }
    return handled;
  }

  /**
   * Verified provider refund event (inside the webhook ingestion transaction, after signature/event-id dedupe).
   * Unknown refunds and events whose amount, currency, original payment or destination do not match are quarantined.
   */
  async handleRefundEvent(event: VerifiedProviderEvent): Promise<RefundEventDisposition> {
    const meta = event.refund;
    if (!meta) return 'QUARANTINED';
    let found = await this.db.maybeOne<{ id: string }>(
      `SELECT r.id FROM refunds r JOIN payment_attempts pa ON pa.id = r.payment_attempt_id
        WHERE pa.provider = $1 AND r.provider_reference = $2 ORDER BY r.created_at, r.id LIMIT 1`,
      [this.provider.name, event.providerReference],
    );
    if (!found && meta.refundId && isUuid(meta.refundId)) {
      found = await this.db.maybeOne<{ id: string }>(
        `SELECT r.id FROM refunds r JOIN payment_attempts pa ON pa.id = r.payment_attempt_id
          WHERE r.id = $1 AND pa.provider = $2 AND r.provider_reference IS NULL`,
        [meta.refundId, this.provider.name],
      );
    }
    if (!found) return 'QUARANTINED';
    const ctx = await this.lockRefund(found.id);
    if (!ctx || isManualAttempt(ctx.attempt)) return 'QUARANTINED';
    const { refund, attempt } = ctx;
    const checkout = await this.checkoutOf(attempt.checkout_id);
    const businessId = ctx.order?.business_id ?? checkout.business_id;
    // The destination is the payment's (checkout's) payee, also for a Liwa Box child order refund (BE-031).
    const payeeAccount = this.provider.merchantAccountFor(checkoutPayeeKey(checkout));
    const mismatch =
      event.amountMinor !== refund.amount_minor ||
      event.currency !== attempt.currency ||
      meta.paymentReference !== attempt.provider_reference ||
      event.merchantAccount !== payeeAccount ||
      (!!refund.provider_reference && refund.provider_reference !== event.providerReference);
    if (mismatch) {
      await this.audit.record({
        action: 'refund.provider_event_quarantined',
        resourceType: 'refund',
        resourceId: refund.id,
        businessId,
        detail: {
          providerEventId: event.eventId,
          outcome: event.outcome,
          reportedAmountMinor: event.amountMinor,
          expectedAmountMinor: refund.amount_minor,
          destinationMatches: event.merchantAccount === payeeAccount,
        },
      });
      return 'QUARANTINED';
    }
    const open = OPEN_STATUSES.includes(refund.status);
    if (event.outcome === 'SUCCEEDED') {
      if (open) {
        await this.markSucceeded(ctx, { source: 'PROVIDER_EVENT', providerReference: event.providerReference, providerEventId: event.eventId });
      } else if (refund.status === 'FAILED' || refund.status === 'CANCELLED') {
        // Contradiction: the provider now reports money returned after an authoritative failure. Never re-reserve
        // capacity silently; route it to an operator with the evidence.
        await this.reconciliation.openCase({
          checkoutId: attempt.checkout_id,
          attemptId: attempt.id,
          kind: 'CONTRADICTORY_PROVIDER_EVENTS',
          evidence: {
            refundId: refund.id,
            refundStatus: refund.status,
            reportedOutcome: event.outcome,
            providerEventId: event.eventId,
            refundReference: event.providerReference,
            amountMinor: event.amountMinor,
          },
        });
      }
    } else if (event.outcome === 'FAILED' || event.outcome === 'CANCELLED') {
      // Failure after a recorded success is ignored (money truth already recorded).
      if (open) await this.markFailed(ctx, { source: 'PROVIDER_EVENT', outcome: event.outcome, providerReference: event.providerReference, providerEventId: event.eventId });
    } else if (refund.status === 'REQUESTED') {
      await this.db.exec(
        `UPDATE refunds SET status = 'PENDING', provider_reference = COALESCE(provider_reference, $2), updated_at = now() WHERE id = $1`,
        [refund.id, event.providerReference],
      );
    }
    return 'PROCESSED';
  }
}
