import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { PaymentProvider } from '../../core/integrations/payments/payment-provider';
import { Actor, actorScope, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { DEMO_WALLET_PROVIDER } from '../demo-wallet/demo-wallet.types';
import { AccessService, BusinessAccess, isUuid } from '../memberships/access.service';
import { OrdersService } from '../orders/orders.service';
import { PaymentAttemptsService } from '../payments/payment-attempts.service';
import { AttemptStatus, isManualAttempt } from '../payments/payment.types';
import { ReconciliationService } from '../payments/reconciliation.service';
import { allocateRefund, RefundCapacity, RefundLineRequest } from './refund-allocation';
import { RefundSettlementService } from './refund-settlement.service';
import { OPEN_STATUSES, RefundDto, RestockPolicy, toRefundDto } from './refund.types';

export interface RefundRequestInput {
  lines: RefundLineRequest[];
  reason: string;
  restockPolicy: RestockPolicy;
}

export interface ManualReturnInput {
  returnedMinor: number;
  terminalRefundReference?: string;
  cashReturnedConfirmed?: true;
  reason: string;
}

export interface UnappliedCaptureRefundInput {
  paymentAttemptId: string;
  amountMinor: number;
  reason: string;
  originalMethodOnly: true;
}

export interface ReturnDecision {
  refundLineId: string;
  /** True only when the returned goods were inspected and are fit for resale. */
  resaleable: boolean;
}

/** Captured attempt statuses that still hold money which may be returned. */
const REFUNDABLE_ATTEMPT_STATUSES: readonly AttemptStatus[] = ['SUCCEEDED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED'];

function aed(minor: number): string {
  return `AED ${(minor / 100).toFixed(2)}`;
}

/**
 * Cancellations' money side: refunds and compensation (BE-020, 06-AIRPAY §8, BR-038/BR-039, UF-014). Owns `refunds`
 * and `refund_lines`.
 *
 *  - requestRefund (refunds.request, branch scope): line-allocated, bounded by purchased − refunded − pending per line
 *    and by the received/captured money (all open and completed refunds reserve capacity). Locks the order row, then
 *    the applied payment attempt row (stable order) so concurrent requests serialize; the refund is REQUESTED and
 *    never shown as money returned. A durable source key (order + actor + Idempotency-Key) keeps one refund per intent
 *    even after the idempotency record expires. Provider refunds are submitted after commit (RefundSettlementService);
 *    demo wallet payments (BE-033) are returned to the payer's wallet in the same transaction (SUCCEEDED at once).
 *  - confirmManualRefund (refunds.confirm_manual + recent auth): the only way a cash/terminal refund completes, with
 *    MERCHANT_CONFIRMED evidence (actor, returned amount, terminal reference); never for provider refunds.
 *  - refundUnappliedCapture (region.payments.refund + recent auth, case in region): returns a proven late/unapplied
 *    provider capture to the original method — no order, stock or loyalty effect; resolves the case on completion.
 *  - recordReturnDecision: the later per-line inspection decision of INSPECT refunds (restock only resaleable lines).
 *
 * Restocking never follows from money alone: only lines explicitly declared resaleable (policy RESTOCK at request
 * time, or a later inspection decision) return to stock. The checkout stays PAID; the order fulfillment status is not
 * touched; reviews are retained (reviews read refund facts for their label).
 *
 * Documented read-only cross-feature reads (guide §3 rule 2): `payment_attempts`/`checkouts` to scope unapplied
 * captures and to show a refund to its payer.
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly access: AccessService,
    private readonly orders: OrdersService,
    private readonly attempts: PaymentAttemptsService,
    private readonly reconciliation: ReconciliationService,
    private readonly settlement: RefundSettlementService,
    private readonly provider: PaymentProvider,
    private readonly audit: AuditService,
  ) {}

  // ============================================================================================ merchant order refunds

  /** requestRefund — runs inside the @Idempotent interceptor transaction; returns the REQUESTED refund (202). */
  async requestOrderRefund(actor: Actor, businessId: string, orderId: string, idempotencyKey: string | undefined, input: RefundRequestInput): Promise<RefundDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'refunds.request');
    if (!isUuid(orderId)) throw Errors.notFound('Order not found');
    const sourceKey = `order:${orderId}:${this.intentHash(actor, idempotencyKey)}`;

    return this.db.transaction(async () => {
      const order = await this.orders.lockOrder(orderId);
      if (!order || order.business_id !== access.businessId) throw Errors.notFound('Order not found');
      if (!this.access.coversBranch(access, order.branch_id)) throw Errors.forbidden('Your membership does not cover this branch');
      const existing = await this.db.maybeOne(`SELECT * FROM refunds WHERE source_key = $1`, [sourceKey]);
      if (existing) return toRefundDto(existing);
      if (order.financial_status === 'DISPUTED') throw Errors.conflict('ORDER_DISPUTED', 'A disputed order cannot be refunded until the dispute is resolved');

      const applied = await this.attempts.appliedAttemptFor(order.checkout_id);
      const attempt = applied ? await this.attempts.lockAttempt(applied.id) : null;
      if (!attempt || !REFUNDABLE_ATTEMPT_STATUSES.includes(attempt.status)) {
        throw Errors.conflict('PAYMENT_NOT_REFUNDABLE', 'No captured payment remains to refund for this order', [{ financialStatus: order.financial_status }]);
      }
      const allocation = allocateRefund(await this.capacityFor(order, attempt), input.lines);
      if (input.restockPolicy === 'RESTOCK' && !allocation.lines.some((l) => l.kind === 'MERCHANDISE' && l.quantity)) {
        throw Errors.unprocessable('RESTOCK_REQUIRES_QUANTITY', 'Restocking needs returned merchandise lines with a quantity');
      }

      const refund = await this.db.one(
        `INSERT INTO refunds(order_id, payment_attempt_id, refund_scope, requested_by, amount_minor, status, reason, source_key, restock_policy)
         VALUES ($1,$2,'ORDER',$3,$4,'REQUESTED',$5,$6,$7) RETURNING *`,
        [order.id, attempt.id, userId, allocation.amountMinor, input.reason, sourceKey, input.restockPolicy],
      );
      for (const l of allocation.lines) {
        await this.db.exec(`INSERT INTO refund_lines(refund_id, order_line_id, kind, quantity, amount_minor) VALUES ($1,$2,$3,$4,$5)`, [
          refund.id,
          l.orderLineId,
          l.kind,
          l.quantity,
          l.amountMinor,
        ]);
      }
      await this.settlement.recomputeMoneyState(attempt, order);
      const manual = isManualAttempt(attempt);
      const demoWallet = attempt.provider === DEMO_WALLET_PROVIDER;
      await this.audit.record({
        action: 'refund.requested',
        resourceType: 'refund',
        resourceId: refund.id,
        actorUserId: userId,
        businessId: order.business_id,
        regionId: order.region_id,
        reason: input.reason,
        detail: {
          orderId: order.id,
          paymentAttemptId: attempt.id,
          method: attempt.method,
          channel: manual ? 'MERCHANT_RETURN' : demoWallet ? 'DEMO_WALLET' : 'PROVIDER',
          amountMinor: allocation.amountMinor,
          restockPolicy: input.restockPolicy,
          lines: allocation.lines.map((l) => ({ orderLineId: l.orderLineId, kind: l.kind, quantity: l.quantity, amountMinor: l.amountMinor })),
        },
      });
      // Demo wallet payments are returned at once through the wallet ledger (BE-033), in this transaction.
      if (demoWallet) return toRefundDto((await this.settlement.settleDemoWalletRefund(refund.id, userId)) ?? refund);
      if (!manual) this.db.afterCommit(() => this.settlement.scheduleSubmission(refund.id));
      return toRefundDto(refund);
    });
  }

  /**
   * confirmManualRefund — the merchant records the actual cash return / external-terminal refund of the original
   * method. The returned amount must equal the reserved amount; completion drives the reversal effects only once.
   */
  async confirmManualReturn(actor: Actor, businessId: string, refundId: string, input: ManualReturnInput): Promise<RefundDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'refunds.confirm_manual');
    return this.db.transaction(async () => {
      await this.orderRefundInBusiness(access, refundId);
      const ctx = await this.settlement.lockRefund(refundId);
      if (!ctx) throw Errors.notFound('Refund not found');
      const { refund, attempt } = ctx;
      if (!isManualAttempt(attempt)) {
        throw Errors.conflict('PROVIDER_REFUND', 'This refund goes back through the payment provider and completes only on its confirmation');
      }
      if (refund.status === 'SUCCEEDED') throw Errors.conflict('REFUND_ALREADY_CONFIRMED', 'This refund was already confirmed');
      if (!OPEN_STATUSES.includes(refund.status)) throw Errors.conflict('REFUND_NOT_PENDING', 'This refund is no longer pending', [{ status: refund.status }]);
      if (input.returnedMinor !== refund.amount_minor) {
        throw Errors.unprocessable('RETURNED_AMOUNT_MISMATCH', 'The returned amount must equal the reserved refund amount', [{ amountMinor: refund.amount_minor }]);
      }
      let terminalReference: string | null = null;
      if (attempt.method === 'EXTERNAL_CARD') {
        terminalReference = input.terminalRefundReference?.trim() || null;
        if (!terminalReference) throw Errors.unprocessable('TERMINAL_REFERENCE_REQUIRED', 'Record the refund reference printed by the card terminal');
      } else if (input.cashReturnedConfirmed !== true) {
        throw Errors.unprocessable('CASH_RETURN_UNCONFIRMED', 'Confirm that the cash was handed back to the customer');
      }
      const done = await this.settlement.markSucceeded(ctx, {
        source: 'MANUAL',
        actorUserId: userId,
        manualReference: terminalReference,
        method: attempt.method,
        reason: input.reason || null,
      });
      return toRefundDto(done ?? refund);
    });
  }

  /**
   * Later inspection of an INSPECT refund: restocks only the lines declared resaleable (source key
   * `refund:<refundLineId>`, so a repeated decision never restocks twice). Exported for the inspection workflow;
   * the public contract has no route for it yet.
   */
  async recordReturnDecision(actor: Actor, businessId: string, refundId: string, decisions: ReturnDecision[]): Promise<{ restockedRefundLineIds: string[] }> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'refunds.request');
    if (!decisions.length || decisions.length > 50) throw Errors.validation('Provide between 1 and 50 line decisions');
    return this.db.transaction(async () => {
      await this.orderRefundInBusiness(access, refundId);
      const ctx = await this.settlement.lockRefund(refundId);
      if (!ctx?.order) throw Errors.notFound('Refund not found');
      if (ctx.refund.restock_policy !== 'INSPECT') throw Errors.conflict('RETURN_DECISION_NOT_EXPECTED', 'Only refunds marked for inspection take a later return decision');
      if (ctx.refund.status !== 'SUCCEEDED') throw Errors.conflict('REFUND_NOT_CONFIRMED', 'Record the return decision once the refund is confirmed');
      const returnable = new Set(
        (
          await this.db.query<{ id: string }>(`SELECT id FROM refund_lines WHERE refund_id = $1 AND kind = 'MERCHANDISE' AND quantity IS NOT NULL`, [refundId])
        ).map((l) => l.id),
      );
      const seen = new Set<string>();
      for (const d of decisions) {
        if (!returnable.has(d.refundLineId) || seen.has(d.refundLineId)) {
          throw Errors.unprocessable('INVALID_REFUND_LINE', 'Each decision must name a distinct returned merchandise line of this refund', [{ refundLineId: d.refundLineId }]);
        }
        seen.add(d.refundLineId);
      }
      const resaleable = decisions.filter((d) => d.resaleable).map((d) => d.refundLineId);
      const restocked = resaleable.length ? await this.settlement.restockLines(ctx.refund, ctx.order, resaleable, userId) : [];
      await this.audit.record({
        action: 'refund.return_inspected',
        resourceType: 'refund',
        resourceId: refundId,
        actorUserId: userId,
        businessId: ctx.order.business_id,
        regionId: ctx.order.region_id,
        detail: { decisions: decisions.map((d) => ({ refundLineId: d.refundLineId, resaleable: d.resaleable })), restockedRefundLineIds: restocked },
      });
      return { restockedRefundLineIds: restocked };
    });
  }

  // ============================================================================================ unapplied captures

  /**
   * refundUnappliedCapture — runs inside the @Idempotent interceptor transaction. Only a proven capture that was NOT
   * applied to a checkout (late payment after expiry/cancellation, duplicate capture…) recorded in a case of the
   * admin's region. Capped by captured − refunded − pending; scope UNAPPLIED_CAPTURE, no order.
   */
  async refundUnappliedCapture(actor: Actor, regionId: string, caseId: string, idempotencyKey: string | undefined, input: UnappliedCaptureRefundInput): Promise<RefundDto> {
    const region = await this.access.requireRegion(actor, regionId, 'region.payments.refund');
    const sourceKey = `unapplied:${input.paymentAttemptId}:${this.intentHash(actor, idempotencyKey)}`;
    return this.db.transaction(async () => {
      const seenCase = await this.reconciliation.caseInRegion(region.regionId, caseId);
      if (seenCase.payment_attempt_id !== input.paymentAttemptId) {
        throw Errors.unprocessable('CASE_ATTEMPT_MISMATCH', 'This payment attempt is not the capture recorded in the reconciliation case');
      }
      const existing = await this.db.maybeOne(`SELECT * FROM refunds WHERE source_key = $1`, [sourceKey]);
      if (existing) return toRefundDto(existing);
      // Lock order: payment attempt → case (as the payment recheck does after the checkout).
      const attempt = await this.attempts.lockAttempt(input.paymentAttemptId);
      const kase = await this.reconciliation.caseInRegion(region.regionId, caseId, true);
      if (!attempt) throw Errors.notFound('Payment attempt not found');
      if (kase.status === 'RESOLVED') throw Errors.conflict('CASE_RESOLVED', 'This reconciliation case is already resolved');
      if (attempt.applied_to_checkout) {
        throw Errors.conflict('CAPTURE_APPLIED', 'This payment was applied to an order; refund it through the merchant order refund workflow');
      }
      if (!REFUNDABLE_ATTEMPT_STATUSES.includes(attempt.status) || !attempt.captured_at) {
        throw Errors.conflict('CAPTURE_NOT_PROVEN', 'No captured amount is recorded for this payment attempt', [{ status: attempt.status }]);
      }
      if (isManualAttempt(attempt) || attempt.provider !== this.provider.name || !attempt.provider_reference) {
        throw Errors.unprocessable('ORIGINAL_METHOD_UNAVAILABLE', 'This capture cannot be returned to its original payment method through the provider');
      }
      if (input.amountMinor <= 0) throw Errors.validation('The refund amount must be positive', [{ field: 'amountMinor' }]);
      const used = await this.db.one<{ n: number }>(
        `SELECT COALESCE(sum(amount_minor), 0)::bigint AS n FROM refunds WHERE payment_attempt_id = $1 AND status IN ('REQUESTED','PENDING','SUCCEEDED')`,
        [attempt.id],
      );
      const refundableMinor = Math.max(0, attempt.amount_minor - used.n);
      if (input.amountMinor > refundableMinor) {
        throw Errors.conflict('REFUND_LIMIT_EXCEEDED', 'The refund exceeds the captured amount less completed and pending refunds', [{ refundableMinor }]);
      }
      const refund = await this.db.one(
        `INSERT INTO refunds(order_id, payment_attempt_id, refund_scope, requested_by, amount_minor, status, reason, source_key, restock_policy)
         VALUES (NULL,$1,'UNAPPLIED_CAPTURE',$2,$3,'REQUESTED',$4,$5,'NONE') RETURNING *`,
        [attempt.id, region.userId, input.amountMinor, input.reason, sourceKey],
      );
      await this.settlement.recomputeMoneyState(attempt, null);
      await this.reconciliation.setStatus(
        kase.id,
        'INVESTIGATING',
        `Refund ${refund.id} of ${aed(input.amountMinor)} to the original payment method requested; awaiting provider confirmation`,
        { refundId: refund.id, refundRequestedMinor: input.amountMinor },
      );
      await this.audit.record({
        action: 'refund.unapplied_capture_requested',
        resourceType: 'refund',
        resourceId: refund.id,
        actorUserId: region.userId,
        regionId: region.regionId,
        reason: input.reason,
        detail: { caseId: kase.id, caseKind: kase.kind, paymentAttemptId: attempt.id, amountMinor: input.amountMinor, capturedMinor: attempt.amount_minor },
      });
      this.db.afterCommit(() => this.settlement.scheduleSubmission(refund.id));
      return toRefundDto(refund);
    });
  }

  // ============================================================================================ reads

  /** getRefund — the order owner (or its bound guest session), staff with refunds.read on the branch; for unapplied
   * captures also the payer and region payment support. Anyone else gets 404. */
  async get(actor: Actor, refundId: string): Promise<RefundDto> {
    if (!isUuid(refundId)) throw Errors.notFound('Refund not found');
    const r = await this.db.maybeOne(`SELECT * FROM refunds WHERE id = $1`, [refundId]);
    if (!r) throw Errors.notFound('Refund not found');
    if (r.order_id) {
      const rec = await this.orders.getOrderRecord(r.order_id);
      const o = rec?.order;
      if (o) {
        const owner =
          (actor.user && o.customer_user_id === actor.user.id) ||
          (!o.customer_user_id && actor.guestSession && o.guest_session_id === actor.guestSession.id);
        if (owner || (await this.merchantCanRead(actor, o.business_id, o.branch_id))) return toRefundDto(r);
      }
      throw Errors.notFound('Refund not found');
    }
    const c = await this.db.one(
      `SELECT c.business_id, c.branch_id, c.region_id, c.payer_user_id, c.payer_guest_session_id
         FROM payment_attempts pa JOIN checkouts c ON c.id = pa.checkout_id WHERE pa.id = $1`,
      [r.payment_attempt_id],
    );
    const payer =
      (actor.user && c.payer_user_id === actor.user.id) ||
      (actor.guestSession && c.payer_guest_session_id && c.payer_guest_session_id === actor.guestSession.id);
    if (payer || (c.business_id && (await this.merchantCanRead(actor, c.business_id, c.branch_id)))) return toRefundDto(r);
    if (actor.user) {
      const region = await this.access.loadRegionAccess(actor.user.id, c.region_id);
      if (region && (region.permissions.has('region.payments.support') || region.permissions.has('region.payments.refund'))) return toRefundDto(r);
    }
    throw Errors.notFound('Refund not found');
  }

  /**
   * The refund row when the caller operates it: refunds.request on the order's branch (order refunds) or
   * region.payments.refund in the capture's region (unapplied captures). 404 otherwise. Used by the demo driver.
   */
  async operatedRefund(actor: Actor, refundId: string): Promise<Row> {
    requireUserId(actor);
    if (!isUuid(refundId)) throw Errors.notFound('Refund not found');
    const r = await this.db.maybeOne(`SELECT * FROM refunds WHERE id = $1`, [refundId]);
    if (r?.order_id) {
      const o = (await this.orders.getOrderRecord(r.order_id))?.order;
      const access = o ? await this.access.businessPermission(actor, o.business_id, 'refunds.request') : null;
      if (o && access && this.access.coversBranch(access, o.branch_id)) return r;
    } else if (r) {
      const c = await this.db.one(`SELECT c.region_id FROM payment_attempts pa JOIN checkouts c ON c.id = pa.checkout_id WHERE pa.id = $1`, [r.payment_attempt_id]);
      const region = await this.access.loadRegionAccess(actor.user!.id, c.region_id);
      if (region?.permissions.has('region.payments.refund')) return r;
    }
    throw Errors.notFound('Refund not found');
  }

  // ============================================================================================ internals

  private intentHash(actor: Actor, idempotencyKey: string | undefined): string {
    return this.crypto.sha256Hex(`${actorScope(actor) ?? 'anonymous'}|${idempotencyKey ?? this.crypto.randomToken(16)}`);
  }

  private async merchantCanRead(actor: Actor, businessId: string, branchId: string | null): Promise<boolean> {
    const access = await this.access.businessPermission(actor, businessId, 'refunds.read');
    return !!access && this.access.coversBranch(access, branchId);
  }

  /** The refund belongs to an order of the caller's business (404) on a branch the membership covers (403). */
  private async orderRefundInBusiness(access: BusinessAccess, refundId: string): Promise<Row> {
    if (!isUuid(refundId)) throw Errors.notFound('Refund not found');
    const r = await this.db.maybeOne(`SELECT id, order_id FROM refunds WHERE id = $1`, [refundId]);
    const rec = r?.order_id ? await this.orders.getOrderRecord(r.order_id) : null;
    if (!r || !rec || rec.order.business_id !== access.businessId) throw Errors.notFound('Refund not found');
    if (!this.access.coversBranch(access, rec.order.branch_id)) throw Errors.forbidden('Your membership does not cover this branch');
    return r;
  }

  /** Refund capacity of an order under the order + attempt locks: everything completed or pending counts as used. */
  private async capacityFor(order: Row, attempt: Row): Promise<RefundCapacity> {
    const record = await this.orders.getOrderRecord(order.id);
    if (!record) throw Errors.notFound('Order not found');
    const used = await this.db.query<{ order_line_id: string | null; kind: string; quantity: number; amount: number }>(
      `SELECT rl.order_line_id, rl.kind, COALESCE(sum(rl.quantity), 0)::int AS quantity, COALESCE(sum(rl.amount_minor), 0)::bigint AS amount
         FROM refund_lines rl JOIN refunds r ON r.id = rl.refund_id
        WHERE r.order_id = $1 AND r.status IN ('REQUESTED','PENDING','SUCCEEDED')
        GROUP BY rl.order_line_id, rl.kind`,
      [order.id],
    );
    const totals = await this.db.one<{ order_used: number; attempt_used: number }>(
      `SELECT COALESCE((SELECT sum(amount_minor) FROM refunds WHERE order_id = $1 AND status IN ('REQUESTED','PENDING','SUCCEEDED')), 0)::bigint AS order_used,
              COALESCE((SELECT sum(amount_minor) FROM refunds WHERE payment_attempt_id = $2 AND status IN ('REQUESTED','PENDING','SUCCEEDED')), 0)::bigint AS attempt_used`,
      [order.id, attempt.id],
    );
    const usedOf = (kind: string, lineId: string | null) => used.find((u) => u.kind === kind && u.order_line_id === lineId);
    const received = record.allocation ? Math.min(record.allocation.amount_minor, order.total_minor) : order.total_minor;
    return {
      orderReceivedMinor: received,
      orderUsedMinor: totals.order_used,
      deliveryMinor: order.delivery_minor,
      deliveryUsedMinor: usedOf('DELIVERY', null)?.amount ?? 0,
      feeMinor: order.fee_minor,
      feeUsedMinor: usedOf('FEE', null)?.amount ?? 0,
      attemptCapturedMinor: attempt.amount_minor,
      attemptUsedMinor: totals.attempt_used,
      lines: record.lines.map((l) => ({
        id: l.id,
        variantId: l.variant_id,
        quantity: l.quantity,
        paidMinor: l.paid_minor,
        usedQuantity: usedOf('MERCHANDISE', l.id)?.quantity ?? 0,
        usedMinor: usedOf('MERCHANDISE', l.id)?.amount ?? 0,
      })),
    };
  }
}
