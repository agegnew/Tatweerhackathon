import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { snapshotOf } from '../airpay/checkout.types';
import { CheckoutSourceHooks } from '../airpay/checkout-source-hooks';
import { CheckoutsService } from '../airpay/checkouts.service';
import { TAX_POLICY } from '../airpay/pricing';
import { InventoryService } from '../inventory/inventory.service';
import { CreatedOrder, OrdersService } from '../orders/orders.service';
import { ReconciliationKind, ReconciliationService } from './reconciliation.service';

export interface ApplyAttemptInput {
  checkoutId: string;
  attemptId: string;
  /** Verified provider facts (webhook/inspection). The caller already matched amount/currency/destination. */
  provider?: { providerReference: string; eventId?: string } | null;
  /** Authorized cash / external-terminal confirmation. */
  manual?: { method: 'CASH' | 'EXTERNAL_CARD'; confirmedBy: string; terminalReference: string | null; tenderedMinor: number | null } | null;
  /** In-person handover confirmed in the same command: the order is created COMPLETED. */
  handover?: { actorUserId: string; evidence: Record<string, unknown> } | null;
}

export type ApplyResult =
  | { outcome: 'APPLIED'; checkout: Row; attempt: Row; orders: CreatedOrder[] }
  | { outcome: 'ALREADY_APPLIED'; checkout: Row; attempt: Row }
  | { outcome: 'ALREADY_RECORDED'; checkout: Row; attempt: Row }
  | { outcome: 'RECONCILIATION'; checkout: Row; attempt: Row; kind: ReconciliationKind; caseId: string };

/**
 * The single payment-success commit (06-AIRPAY §5, BE-012). Runs inside the caller's transaction with a stable lock
 * order — checkout row → payment attempt → inventory reservations/balances → order rows — so concurrent
 * confirmations, duplicate webhooks and jobs serialize on the checkout row and exactly one applies:
 *
 *  1. lock and verify the checkout and attempt (amount = frozen total, attempt still unresolved);
 *  2. consume the held stock (InventoryService.consumeForCheckout);
 *  3. mark the attempt SUCCEEDED + applied_to_checkout (partial unique index: one applied attempt per checkout);
 *  4. checkout → PAID; 5. merchant order + immutable lines/receipt snapshot (OrdersService.createForPaidSale);
 *  6. outbox `payment.succeeded` (+ `order.confirmed` / `order.completed` from orders).
 *
 * A provider success that can no longer be applied (expired/cancelled/already-paid checkout, released stock,
 * contradictory events) is still recorded as SUCCEEDED but NOT applied, creates no order and opens a reconciliation
 * case publishing `payment.reconciliation_required`. Manual confirmations are rejected instead (no money moved yet).
 *
 * A Liwa Box checkout (source BOX, BE-031) goes through the same commit; its registered CheckoutSourceHooks handler
 * locks the campaign commitments before the stock (step 2) and replaces step 5 with one order group and one child
 * order per merchant, converting the box reservations exactly once.
 */
@Injectable()
export class SaleFinalizationService {
  constructor(
    private readonly db: Db,
    private readonly checkouts: CheckoutsService,
    private readonly inventory: InventoryService,
    private readonly orders: OrdersService,
    private readonly reconciliation: ReconciliationService,
    private readonly outbox: OutboxService,
    private readonly sources: CheckoutSourceHooks,
  ) {}

  async applySuccessfulAttempt(input: ApplyAttemptInput): Promise<ApplyResult> {
    if (!this.db.inTransaction()) throw new Error('applySuccessfulAttempt must run inside the finalization transaction');
    let c = await this.checkouts.lockCheckout(input.checkoutId);
    if (!c) throw Errors.notFound('Checkout not found');
    const a = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE id = $1 AND checkout_id = $2 FOR UPDATE`, [input.attemptId, c.id]);
    if (!a) throw Errors.notFound('Payment attempt not found');
    if (a.applied_to_checkout) return { outcome: 'ALREADY_APPLIED', checkout: c, attempt: a };
    const manual = input.manual ?? null;
    const evidence: Record<string, unknown> = {
      checkoutStatus: c.status,
      attemptStatus: a.status,
      amountMinor: a.amount_minor,
      currency: a.currency,
      provider: a.provider,
      providerReference: input.provider?.providerReference ?? a.provider_reference ?? null,
      providerEventId: input.provider?.eventId ?? null,
    };

    let kind: ReconciliationKind | null = null;
    if (a.status === 'FAILED' || a.status === 'CANCELLED') {
      kind = c.status === 'EXPIRED' || c.status === 'CANCELLED' ? 'LATE_PAYMENT' : 'CONTRADICTORY_PROVIDER_EVENTS';
    } else if (a.status !== 'CREATED' && a.status !== 'PENDING') {
      return { outcome: 'ALREADY_RECORDED', checkout: c, attempt: a };
    } else if (a.amount_minor !== c.total_minor || a.currency !== c.currency) {
      kind = 'AMOUNT_MISMATCH';
    } else if (c.status === 'PAID') {
      kind = 'DUPLICATE_CAPTURE';
    } else if (c.status === 'EXPIRED' || c.status === 'CANCELLED' || c.status === 'DRAFT') {
      kind = 'LATE_PAYMENT';
    } else if (c.status === 'OPEN' && this.checkouts.reservationExpired(c)) {
      if (manual) throw Errors.gone('CHECKOUT_EXPIRED', 'The stock reservation of this checkout expired; create a new sale');
      c = await this.checkouts.expireLocked(c);
      kind = 'LATE_PAYMENT';
    }
    if (kind && manual) {
      throw Errors.conflict('CHECKOUT_STATE_CONFLICT', 'This checkout can no longer be paid', [{ status: c.status, reason: kind }]);
    }

    const source = this.sources.handlerFor(c);
    if (!kind) {
      try {
        // Source commitments (campaign capacity/allocations/funding) are locked before stock, as at reservation.
        await source?.lockForSale(c);
        await this.inventory.consumeForCheckout(c.id, manual?.confirmedBy ?? null);
      } catch (err) {
        // consumeForCheckout validates before writing, so the transaction is still usable after this rejection.
        if (manual || !(err instanceof DomainError) || err.code !== 'RESERVATION_RELEASED') throw err;
        kind = 'STOCK_RELEASED';
      }
    }

    if (kind) {
      const recorded = await this.db.one(
        `UPDATE payment_attempts SET status = 'SUCCEEDED', captured_at = COALESCE(captured_at, now()),
                provider_reference = COALESCE(provider_reference, $2), updated_at = now()
          WHERE id = $1 RETURNING *`,
        [a.id, input.provider?.providerReference ?? null],
      );
      const opened = await this.reconciliation.openCase({ checkoutId: c.id, attemptId: a.id, kind, evidence });
      return { outcome: 'RECONCILIATION', checkout: c, attempt: recorded, kind, caseId: opened.id };
    }

    const attempt = await this.db.one(
      `UPDATE payment_attempts SET status = 'SUCCEEDED', applied_to_checkout = true, captured_at = now(),
              confirmed_by = $2, manual_reference = COALESCE($3, manual_reference), method = COALESCE($4, method),
              provider_reference = COALESCE(provider_reference, $5), updated_at = now()
        WHERE id = $1 RETURNING *`,
      [a.id, manual?.confirmedBy ?? null, manual?.terminalReference ?? null, manual?.method ?? null, input.provider?.providerReference ?? null],
    );
    const paid = await this.checkouts.markPaid(c);
    const orders = source ? await source.createOrders({ checkout: c, attempt }) : [await this.createMerchantOrder(c, attempt, input)];
    await this.outbox.publish({
      type: 'payment.succeeded',
      aggregateType: 'payment_attempt',
      aggregateId: attempt.id,
      payload: {
        paymentAttemptId: attempt.id,
        checkoutId: c.id,
        businessId: c.business_id,
        ...(c.campaign_version_id ? { campaignVersionId: c.campaign_version_id } : {}),
        amountMinor: attempt.amount_minor,
        assurance: attempt.assurance,
      },
    });
    return { outcome: 'APPLIED', checkout: paid, attempt, orders };
  }

  /** The single merchant order of a paid IN_STORE / ONLINE checkout. */
  private async createMerchantOrder(c: Row, attempt: Row, input: ApplyAttemptInput): Promise<CreatedOrder> {
    const manual = input.manual ?? null;
    const snap = snapshotOf(c);
    return this.orders.createForPaidSale({
      checkoutId: c.id,
      regionId: c.region_id,
      businessId: c.business_id,
      branchId: c.branch_id,
      channel: c.source === 'ONLINE' ? 'ONLINE' : 'IN_STORE',
      customerUserId: c.payer_user_id ?? null,
      guestSessionId: c.payer_user_id ? null : (c.payer_guest_session_id ?? null),
      payment: {
        attemptId: attempt.id,
        method: attempt.method,
        assurance: attempt.assurance,
        amountMinor: attempt.amount_minor,
        isSimulated: attempt.is_simulated,
        providerReference: manual ? null : attempt.provider_reference,
        terminalReference: manual?.terminalReference ?? null,
        tenderedMinor: manual?.tenderedMinor ?? null,
      },
      lines: await this.checkouts.saleLinesOf(c.id),
      money: snap.money,
      seller: {
        businessId: c.business_id,
        nameEn: snap.business?.nameEn ?? 'Merchant',
        nameAr: snap.business?.nameAr ?? null,
        branchId: c.branch_id,
        branchName: snap.branch?.name ?? '',
      },
      taxLabel: snap.taxPolicy?.label ?? TAX_POLICY.label,
      appliedOffers: snap.pricing?.appliedOffers ?? [],
      handover: input.handover ?? null,
      fulfillment: snap.fulfillment ?? null,
    });
  }

  /**
   * Authoritative provider failure/cancellation of an unresolved attempt: attempt → FAILED/CANCELLED and the checkout
   * returns to OPEN only while its original reservation is still valid (else OPEN → EXPIRED, holds released).
   * Failure reported after success is ignored (money truth wins; see reconciliation for contradictions).
   */
  async applyFailedAttempt(checkoutId: string, attemptId: string, outcome: 'FAILED' | 'CANCELLED'): Promise<{ changed: boolean; checkout: Row | null }> {
    if (!this.db.inTransaction()) throw new Error('applyFailedAttempt must run inside a transaction');
    const c = await this.checkouts.lockCheckout(checkoutId);
    if (!c) return { changed: false, checkout: null };
    const a = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE id = $1 AND checkout_id = $2 FOR UPDATE`, [attemptId, c.id]);
    if (!a || (a.status !== 'CREATED' && a.status !== 'PENDING')) return { changed: false, checkout: c };
    await this.db.exec(`UPDATE payment_attempts SET status = $2, updated_at = now() WHERE id = $1`, [a.id, outcome]);
    const after = c.status === 'PAYMENT_PENDING' ? await this.checkouts.returnToOpen(c) : c;
    return { changed: true, checkout: after };
  }
}
