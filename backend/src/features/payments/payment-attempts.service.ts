import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { PaymentProvider, ProviderMethod } from '../../core/integrations/payments/payment-provider';
import { Actor, actorScope, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { CheckoutDto, checkoutPayeeKey, snapshotOf } from '../airpay/checkout.types';
import { CheckoutsService } from '../airpay/checkouts.service';
import { DemoWalletService } from '../demo-wallet/demo-wallet.service';
import { DEMO_WALLET_PROVIDER } from '../demo-wallet/demo-wallet.types';
import { AccessService, isUuid } from '../memberships/access.service';
import { ReceiptClaimProofDto } from '../orders/orders.types';
import { ReceiptClaimsService } from '../orders/receipt-claims.service';
import { Assurance, PaymentMethod } from '../orders/sale-snapshot';
import { AttemptStatus, isManualAttempt, MANUAL_METHODS, MANUAL_PROVIDER, PaymentAttemptDto, toPaymentAttemptDto } from './payment.types';
import { ProviderCallIdempotency } from './provider-call-idempotency';
import { ReconciliationService } from './reconciliation.service';
import { SaleFinalizationService } from './sale-finalization.service';

export interface PaymentInput {
  method: PaymentMethod;
  acceptedVersion: number;
  returnPath?: string;
}

export interface ManualPaymentInput {
  method: 'CASH' | 'EXTERNAL_CARD';
  paymentAttemptId?: string;
  tenderedMinor?: number;
  terminalReference?: string;
  handoverConfirmed: true;
  acceptedVersion: number;
}

export interface ManualSaleResultDto {
  checkout: CheckoutDto;
  receiptClaim?: ReceiptClaimProofDto;
}

const OP_CREATE_ATTEMPT = 'createPaymentAttempt';

/**
 * Payment attempts (BE-012): payer method selection, provider hand-off, authorized manual confirmation and checkout
 * cancellation around unresolved payments. Owns `payment_attempts`.
 *
 * Invariants: one active (CREATED/PENDING) attempt per checkout (partial unique index); the attempt amount is the
 * frozen checkout total; an unresolved electronic attempt blocks cash/terminal confirmation and cancellation; success
 * comes only from a verified provider event/inspection or an authorized staff confirmation — never from the browser.
 *
 * Exported for refunds (BE-020): `appliedAttemptFor(checkoutId)`, `lockAttempt(id)`, `setRefundStatus(id, status)`.
 */
@Injectable()
export class PaymentAttemptsService {
  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly access: AccessService,
    private readonly checkouts: CheckoutsService,
    private readonly finalization: SaleFinalizationService,
    private readonly reconciliation: ReconciliationService,
    private readonly receiptClaims: ReceiptClaimsService,
    private readonly provider: PaymentProvider,
    private readonly idempotency: ProviderCallIdempotency,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
    private readonly wallet: DemoWalletService,
  ) {}

  // ================================================================================================ payer

  /**
   * createPaymentAttempt (bound payer, Idempotency-Key). Manual methods create a CREATED attempt awaiting merchant
   * confirmation. Provider methods persist the attempt (OPEN → PAYMENT_PENDING, hold extended to the 30-minute bound)
   * BEFORE the provider call, call the provider outside any transaction with a stable idempotency key, then record
   * the provider reference. A lost response or provider outage is retried with the same key and resumes the same
   * attempt (never a second charge).
   */
  async create(actor: Actor, checkoutId: string, rawKey: string | undefined, input: PaymentInput, path: string): Promise<{ status: number; body: unknown; replayed: boolean }> {
    const scope = actorScope(actor);
    if (!scope) throw Errors.sessionRequired();
    const key = this.idempotency.requireKey(rawKey);
    if (!isUuid(checkoutId)) throw Errors.notFound('Checkout not found');
    this.limiter.consume('payment-attempt', scope, 30, 60);
    if (input.method === 'DEMO_WALLET') return this.payWithDemoWallet(actor, scope, checkoutId, key, input, path);
    const hash = this.idempotency.requestHash('POST', path, input);
    const providerKey = this.crypto.sha256Hex(`payment-attempt|${scope}|${checkoutId}|${key}`);

    const phase1 = await this.db.transaction(async () => {
      const replay = await this.idempotency.claim(scope, OP_CREATE_ATTEMPT, key, hash);
      if (replay) return { replay };
      const c = await this.checkouts.lockCheckout(checkoutId);
      if (!c || !this.checkouts.isBoundPayer(actor, c)) throw Errors.notFound('Checkout not found');

      const resumed = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE provider_idempotency_key = $1 FOR UPDATE`, [providerKey]);
      if (resumed) {
        if (isManualAttempt(resumed) || resumed.status !== 'CREATED' || resumed.provider_reference) {
          const body = { data: await this.toDto(resumed) };
          await this.idempotency.complete(scope, OP_CREATE_ATTEMPT, key, 201, body);
          return { done: body };
        }
        return { callProvider: { attempt: resumed, checkout: c } };
      }

      if (!this.checkouts.allowedMethodsFor(c).includes(input.method)) {
        throw Errors.unprocessable('METHOD_UNAVAILABLE', 'This payment method is not available for this checkout');
      }
      this.assertPayable(c);
      this.checkouts.assertAcceptedVersion(c, input.acceptedVersion);

      const manual = MANUAL_METHODS.includes(input.method);
      const active = await this.db.maybeOne(
        `SELECT * FROM payment_attempts WHERE checkout_id = $1 AND status IN ('CREATED','PENDING') FOR UPDATE`,
        [c.id],
      );
      let checkout = c;
      if (active) {
        if (!isManualAttempt(active)) {
          throw Errors.conflict('PAYMENT_ALREADY_PENDING', 'A card payment is still being processed for this checkout; wait for its result');
        }
        if (manual && active.method === input.method) {
          const body = { data: await this.toDto(active) };
          await this.idempotency.complete(scope, OP_CREATE_ATTEMPT, key, 201, body);
          return { done: body };
        }
        // Switching away from an unconfirmed cash/terminal selection: no money moved, cancel it explicitly.
        await this.db.exec(`UPDATE payment_attempts SET status = 'CANCELLED', updated_at = now() WHERE id = $1`, [active.id]);
      } else {
        checkout = await this.checkouts.markPaymentPending(c);
      }

      const assurance: Assurance = manual ? 'MERCHANT_CONFIRMED' : this.provider.isSimulated ? 'SIMULATED' : 'PROVIDER_VERIFIED';
      const attempt = await this.db.one(
        `INSERT INTO payment_attempts(checkout_id, method, provider, provider_idempotency_key, status, assurance, amount_minor, currency, is_simulated)
         VALUES ($1,$2,$3,$4,'CREATED',$5,$6,'AED',$7) RETURNING *`,
        [checkout.id, input.method, manual ? MANUAL_PROVIDER : this.provider.name, providerKey, assurance, checkout.total_minor, !manual && this.provider.isSimulated],
      );
      if (manual) {
        const body = { data: await this.toDto(attempt) };
        await this.idempotency.complete(scope, OP_CREATE_ATTEMPT, key, 201, body);
        return { done: body };
      }
      return { callProvider: { attempt, checkout } };
    });

    if ('replay' in phase1 && phase1.replay) return { status: phase1.replay.status, body: phase1.replay.body, replayed: true };
    if ('done' in phase1 && phase1.done) return { status: 201, body: phase1.done, replayed: false };
    const { attempt, checkout } = (phase1 as { callProvider: { attempt: Row; checkout: Row } }).callProvider;

    let result;
    try {
      result = await this.provider.createPayment({
        attemptId: attempt.id,
        idempotencyKey: attempt.provider_idempotency_key,
        amountMinor: attempt.amount_minor,
        currency: 'AED',
        method: attempt.method as ProviderMethod,
        merchantAccount: this.provider.merchantAccountFor(checkoutPayeeKey(checkout)),
        returnPath: input.returnPath,
      });
    } catch {
      // The attempt stays CREATED with its durable key: retrying with the same Idempotency-Key resumes it, and the
      // pending-timeout job routes a never-resolved attempt to reconciliation (never assumed failed).
      throw Errors.unavailable('PROVIDER_UNAVAILABLE', 'The payment provider is temporarily unavailable; retry with the same Idempotency-Key');
    }

    return this.db.transaction(async () => {
      await this.checkouts.lockCheckout(checkout.id);
      const updated = await this.db.one(
        `UPDATE payment_attempts SET provider_reference = COALESCE(provider_reference, $2),
                status = CASE WHEN status = 'CREATED' THEN 'PENDING' ELSE status END, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [attempt.id, result.providerReference],
      );
      const body = { data: await this.toDto(updated, result.hostedPaymentUrl) };
      await this.idempotency.complete(scope, OP_CREATE_ATTEMPT, key, 201, body);
      return { status: 201, body, replayed: false };
    });
  }

  /**
   * createPaymentAttempt with method DEMO_WALLET (BE-033; local/test/demo only, signed-in bound payer). There is no
   * external provider, so the whole payment is ONE transaction: claim the Idempotency-Key, lock the checkout, create
   * the attempt (assurance SIMULATED), debit the payer's wallet to the merchant's wallet under the wallet account
   * locks, then apply the success through the same finalization commit as every other payment (stock consumed,
   * checkout PAID, order + receipt snapshot, payment.succeeded / order.* events; the purchase stamp follows order
   * completion as usual). Any rejection — insufficient balance, expired or already-paid checkout — rolls everything
   * back: no attempt, no transfer. A replay (same key) returns the same attempt; a second submission with another key
   * finds the checkout PAID (409), so the wallet is never debited twice.
   */
  private async payWithDemoWallet(
    actor: Actor,
    scope: string,
    checkoutId: string,
    key: string,
    input: PaymentInput,
    path: string,
  ): Promise<{ status: number; body: unknown; replayed: boolean }> {
    if (!this.wallet.available) throw Errors.featureDisabled('The demo wallet');
    const hash = this.idempotency.requestHash('POST', path, input);
    const providerKey = this.crypto.sha256Hex(`payment-attempt|${scope}|${checkoutId}|${key}`);
    const out = await this.db.transaction(async () => {
      const replay = await this.idempotency.claim(scope, OP_CREATE_ATTEMPT, key, hash);
      if (replay) return { replay };
      const c = await this.checkouts.lockCheckout(checkoutId);
      if (!c || !this.checkouts.isBoundPayer(actor, c)) throw Errors.notFound('Checkout not found');
      const resumed = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE provider_idempotency_key = $1 FOR UPDATE`, [providerKey]);
      if (resumed) {
        const body = { data: await this.toDto(resumed) };
        await this.idempotency.complete(scope, OP_CREATE_ATTEMPT, key, 201, body);
        return { done: body };
      }
      if (!this.checkouts.allowedMethodsFor(c).includes('DEMO_WALLET')) {
        throw Errors.unprocessable('METHOD_UNAVAILABLE', 'This payment method is not available for this checkout');
      }
      if (!actor.user || c.payer_user_id !== actor.user.id) {
        throw Errors.unprocessable('METHOD_UNAVAILABLE', 'The demo wallet needs a signed-in customer bound to this checkout');
      }
      this.assertPayable(c);
      this.checkouts.assertAcceptedVersion(c, input.acceptedVersion);
      const active = await this.db.maybeOne(
        `SELECT * FROM payment_attempts WHERE checkout_id = $1 AND status IN ('CREATED','PENDING') FOR UPDATE`,
        [c.id],
      );
      if (active && !isManualAttempt(active)) {
        throw Errors.conflict('PAYMENT_ALREADY_PENDING', 'A card payment is still being processed for this checkout; wait for its result');
      }
      // Switching away from an unconfirmed cash/terminal selection: no money moved, cancel it explicitly.
      if (active) await this.db.exec(`UPDATE payment_attempts SET status = 'CANCELLED', updated_at = now() WHERE id = $1`, [active.id]);

      const attempt = await this.db.one(
        `INSERT INTO payment_attempts(checkout_id, method, provider, provider_idempotency_key, status, assurance, amount_minor, currency, is_simulated)
         VALUES ($1,'DEMO_WALLET',$2,$3,'CREATED','SIMULATED',$4,'AED',true) RETURNING *`,
        [c.id, DEMO_WALLET_PROVIDER, providerKey, c.total_minor],
      );
      const merchantName = snapshotOf(c).business?.nameEn ?? 'merchant';
      const transfer = await this.wallet.payMerchant({
        payerUserId: actor.user.id,
        businessId: c.business_id,
        paymentAttemptId: attempt.id,
        amountMinor: attempt.amount_minor,
        reason: `Payment to ${merchantName} (simulated demo funds)`,
      });
      const result = await this.finalization.applySuccessfulAttempt({
        checkoutId: c.id,
        attemptId: attempt.id,
        provider: { providerReference: transfer.id },
      });
      if (result.outcome !== 'APPLIED') {
        // Never keep a wallet debit that did not pay the sale: roll the whole payment back.
        throw Errors.conflict('CHECKOUT_STATE_CONFLICT', 'This checkout can no longer be paid', [{ status: result.checkout.status }]);
      }
      await this.audit.record({
        action: 'payment.demo_wallet_paid',
        resourceType: 'payment_attempt',
        resourceId: attempt.id,
        actorUserId: actor.user.id,
        businessId: c.business_id,
        regionId: c.region_id,
        detail: {
          checkoutId: c.id,
          amountMinor: attempt.amount_minor,
          walletTransferId: transfer.id,
          assurance: 'SIMULATED',
          orderIds: result.orders.map((o) => o.orderId),
        },
      });
      const body = { data: await this.toDto(result.attempt) };
      await this.idempotency.complete(scope, OP_CREATE_ATTEMPT, key, 201, body);
      return { done: body };
    });
    if ('replay' in out && out.replay) return { status: out.replay.status, body: out.replay.body, replayed: true };
    return { status: 201, body: (out as { done: unknown }).done, replayed: false };
  }

  /** getPaymentAttempt: the bound payer or branch-scoped staff with checkout.read. */
  async get(actor: Actor, attemptId: string): Promise<PaymentAttemptDto> {
    if (!isUuid(attemptId)) throw Errors.notFound('Payment attempt not found');
    const a = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE id = $1`, [attemptId]);
    if (!a) throw Errors.notFound('Payment attempt not found');
    const c = await this.db.one(`SELECT * FROM checkouts WHERE id = $1`, [a.checkout_id]);
    if (!this.checkouts.isBoundPayer(actor, c) && !(await this.checkouts.merchantAccess(actor, c, 'checkout.read'))) {
      throw Errors.notFound('Payment attempt not found');
    }
    return this.toDto(a);
  }

  // ================================================================================================ merchant

  /**
   * confirmManualPayment (payments.confirm_manual, branch scope, Idempotency-Key — runs in the interceptor's single
   * transaction). Records cash/external-terminal receipt with MERCHANT_CONFIRMED evidence (actor, tender, terminal
   * reference), applies it through the finalization commit and, because handover is confirmed in the same command,
   * creates the order COMPLETED. Blocked while an electronic attempt is unresolved. Returns a one-time receipt claim
   * proof when no verified customer is bound yet.
   */
  async confirmManual(actor: Actor, businessId: string, checkoutId: string, input: ManualPaymentInput): Promise<ManualSaleResultDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'payments.confirm_manual');
    this.access.requireOperational(access);
    if (!isUuid(checkoutId)) throw Errors.notFound('Checkout not found');
    return this.db.transaction(async () => {
      const c = await this.checkouts.lockCheckout(checkoutId);
      if (!c || c.business_id !== access.businessId) throw Errors.notFound('Checkout not found');
      if (!this.access.coversBranch(access, c.branch_id)) throw Errors.forbidden('Your membership does not cover this branch');
      this.assertPayable(c);
      this.checkouts.assertAcceptedVersion(c, input.acceptedVersion);
      if (!this.checkouts.allowedMethodsFor(c).includes(input.method)) {
        // Remote (ONLINE) orders are paid only through the verified provider path.
        throw Errors.unprocessable('METHOD_UNAVAILABLE', 'This payment method is not available for this checkout');
      }
      if (input.method === 'EXTERNAL_CARD' && !input.terminalReference?.trim()) {
        throw Errors.unprocessable('TERMINAL_REFERENCE_REQUIRED', 'Record the terminal reference shown on the card terminal receipt');
      }
      if (input.method === 'CASH' && (input.tenderedMinor === undefined || input.tenderedMinor < c.total_minor)) {
        throw Errors.unprocessable('TENDER_INSUFFICIENT', 'The cash tendered must cover the total', [{ totalMinor: c.total_minor }]);
      }

      const active = await this.db.maybeOne(
        `SELECT * FROM payment_attempts WHERE checkout_id = $1 AND status IN ('CREATED','PENDING') FOR UPDATE`,
        [c.id],
      );
      if (active && !isManualAttempt(active)) {
        throw Errors.conflict('PAYMENT_UNRESOLVED', 'An electronic payment for this checkout is still unresolved; reconcile it before taking cash or terminal payment');
      }
      if (input.paymentAttemptId && input.paymentAttemptId !== active?.id) {
        throw Errors.conflict('PAYMENT_ATTEMPT_MISMATCH', 'The payment attempt is no longer the active attempt of this checkout');
      }
      let attemptId = active?.id as string | undefined;
      if (!attemptId) {
        const created = await this.db.one<{ id: string }>(
          `INSERT INTO payment_attempts(checkout_id, method, provider, provider_idempotency_key, status, assurance, amount_minor, currency)
           VALUES ($1,$2,$3,$4,'CREATED','MERCHANT_CONFIRMED',$5,'AED') RETURNING id`,
          [c.id, input.method, MANUAL_PROVIDER, `manual:${c.id}:${this.crypto.randomToken(16)}`, c.total_minor],
        );
        attemptId = created.id;
      }
      const terminalReference = input.method === 'EXTERNAL_CARD' ? input.terminalReference!.trim() : null;
      const tenderedMinor = input.method === 'CASH' ? input.tenderedMinor! : null;
      const result = await this.finalization.applySuccessfulAttempt({
        checkoutId: c.id,
        attemptId,
        manual: { method: input.method, confirmedBy: userId, terminalReference, tenderedMinor },
        handover: { actorUserId: userId, evidence: { method: input.method, terminalReference, tenderedMinor } },
      });
      if (result.outcome !== 'APPLIED') throw Errors.conflict('CHECKOUT_ALREADY_PAID', 'This checkout is already paid');
      await this.audit.record({
        action: 'payment.manual_confirmed',
        resourceType: 'payment_attempt',
        resourceId: attemptId,
        actorUserId: userId,
        businessId: c.business_id,
        regionId: c.region_id,
        detail: {
          checkoutId: c.id,
          method: input.method,
          amountMinor: c.total_minor,
          tenderedMinor,
          terminalReference,
          orderIds: result.orders.map((o) => o.orderId),
        },
      });
      const out: ManualSaleResultDto = { checkout: await this.checkouts.toDto(result.checkout, actor, 'MERCHANT') };
      if (!result.checkout.payer_user_id) out.receiptClaim = await this.receiptClaims.issueForCheckout(c.id);
      return out;
    });
  }

  /**
   * issuePayerReceiptClaim (B3; bound guest payer, Idempotency-Key, sensitive replay — runs in the interceptor's
   * transaction). A guest who paid by card, wallet or any other method can save the purchase to a passport from the
   * same session: this issues the same one-time claim proof that confirmManual hands to an unbound sale (any earlier
   * proof of the checkout is revoked), so the customer app opens `/claim#<token>`, signs in and claims. Only the
   * session bound as payer may ask (anyone else: 404); the checkout must be PAID with every order still unclaimed.
   * The secret is never logged or audited.
   */
  async issuePayerReceiptClaim(actor: Actor, checkoutId: string): Promise<ReceiptClaimProofDto> {
    const scope = actorScope(actor);
    if (!scope) throw Errors.sessionRequired();
    if (!isUuid(checkoutId)) throw Errors.notFound('Checkout not found');
    this.limiter.consume('payer-receipt-claim', scope, 20, 300);
    return this.db.transaction(async () => {
      const c = await this.checkouts.lockCheckout(checkoutId);
      const guestPayer = !!(c && !c.payer_user_id && actor.guestSession && c.payer_guest_session_id === actor.guestSession.id);
      if (!c || !this.checkouts.isBoundPayer(actor, c)) throw Errors.notFound('Checkout not found');
      if (!guestPayer) throw Errors.conflict('RECEIPT_ALREADY_CLAIMED', 'This purchase is already attached to your account');
      if (c.status !== 'PAID') {
        throw Errors.conflict('CHECKOUT_STATE_CONFLICT', 'A purchase can be saved once it is paid', [{ status: c.status }]);
      }
      const proof = await this.receiptClaims.issueForCheckout(c.id);
      const applied = await this.db.maybeOne<{ method: string }>(`SELECT method FROM payment_attempts WHERE checkout_id = $1 AND applied_to_checkout`, [c.id]);
      await this.audit.record({
        action: 'receipt.claim_issued_to_payer',
        resourceType: 'checkout',
        resourceId: c.id,
        actorUserId: null,
        businessId: c.business_id,
        regionId: c.region_id,
        detail: { orderIds: proof.orderIds, expiresAt: proof.claimExpiresAt, method: applied?.method ?? null, source: c.source },
      });
      return proof;
    });
  }

  // ================================================================================================ cancellation

  /**
   * cancelCheckout (bound payer or branch-scoped staff with checkout.create). DRAFT/OPEN are cancelled directly; a
   * PAYMENT_PENDING checkout is cancellable only when its active attempt is an unconfirmed manual selection (no money
   * moved). An unresolved provider attempt must be resolved first (409 PAYMENT_UNRESOLVED).
   */
  async cancelCheckout(actor: Actor, checkoutId: string, reason: string): Promise<CheckoutDto> {
    if (!isUuid(checkoutId)) throw Errors.notFound('Checkout not found');
    let asPayer = false;
    const row = await this.db.transaction(async () => {
      const c = await this.checkouts.lockCheckout(checkoutId);
      if (!c) throw Errors.notFound('Checkout not found');
      const payer = this.checkouts.isBoundPayer(actor, c);
      asPayer = payer;
      const merchant = payer ? null : await this.checkouts.merchantAccess(actor, c, 'checkout.create');
      if (!payer && !merchant) throw Errors.notFound('Checkout not found');
      if (c.status === 'CANCELLED') return c;
      if (c.status === 'PAID') throw Errors.conflict('CHECKOUT_ALREADY_PAID', 'A paid checkout cannot be cancelled; use the refund workflow');
      if (c.status === 'EXPIRED') throw Errors.conflict('CHECKOUT_STATE_CONFLICT', 'This checkout already expired', [{ status: c.status }]);
      if (c.status === 'PAYMENT_PENDING') {
        const active = await this.db.maybeOne(
          `SELECT * FROM payment_attempts WHERE checkout_id = $1 AND status IN ('CREATED','PENDING') FOR UPDATE`,
          [c.id],
        );
        if (active && !isManualAttempt(active)) {
          throw Errors.conflict('PAYMENT_UNRESOLVED', 'A card payment is still being processed; wait for its result before cancelling');
        }
        if (active) await this.db.exec(`UPDATE payment_attempts SET status = 'CANCELLED', updated_at = now() WHERE id = $1`, [active.id]);
      }
      return this.checkouts.cancelLocked(c, { role: payer ? 'PAYER' : 'MERCHANT', actorUserId: actor.user?.id ?? null, reason });
    });
    return this.checkouts.toDto(row, actor, asPayer ? 'FULL' : 'MERCHANT');
  }

  // ================================================================================================ hooks

  async toDto(a: Row, hostedPaymentUrl?: string | null): Promise<PaymentAttemptDto> {
    const url = hostedPaymentUrl ?? (a.provider_reference && !isManualAttempt(a) && a.provider === this.provider.name ? this.provider.hostedPaymentUrlFor(a.provider_reference) : null);
    return toPaymentAttemptDto(a, { hostedPaymentUrl: url, openCase: await this.reconciliation.hasOpenCase(a.id) });
  }

  /** The attempt applied to a paid checkout (refund source), or null. */
  async appliedAttemptFor(checkoutId: string): Promise<Row | null> {
    if (!isUuid(checkoutId)) return null;
    return this.db.maybeOne(`SELECT * FROM payment_attempts WHERE checkout_id = $1 AND applied_to_checkout`, [checkoutId]);
  }

  /** Locks an attempt row. Lock order: checkout first when both are needed. */
  async lockAttempt(attemptId: string): Promise<Row | null> {
    if (!this.db.inTransaction()) throw new Error('lockAttempt must run inside a transaction');
    if (!isUuid(attemptId)) return null;
    return this.db.maybeOne(`SELECT * FROM payment_attempts WHERE id = $1 FOR UPDATE`, [attemptId]);
  }

  /** Refund-driven status of a captured attempt (BE-020). Never moves money state backwards to unpaid. */
  async setRefundStatus(attemptId: string, status: Extract<AttemptStatus, 'SUCCEEDED' | 'REFUND_PENDING' | 'PARTIALLY_REFUNDED' | 'REFUNDED'>): Promise<void> {
    await this.db.exec(
      `UPDATE payment_attempts SET status = $2, updated_at = now() WHERE id = $1 AND status IN ('SUCCEEDED','REFUND_PENDING','PARTIALLY_REFUNDED','REFUNDED')`,
      [attemptId, status],
    );
  }

  /** Payable now: OPEN with a valid reservation, or PAYMENT_PENDING within the bounded hold. */
  private assertPayable(c: Row): void {
    if (c.status === 'PAID') throw Errors.conflict('CHECKOUT_ALREADY_PAID', 'This checkout is already paid');
    if (c.status === 'EXPIRED' || ((c.status === 'OPEN' || c.status === 'PAYMENT_PENDING') && this.checkouts.reservationExpired(c))) {
      throw Errors.gone('CHECKOUT_EXPIRED', 'The stock reservation of this checkout expired; create a new sale');
    }
    if (c.status !== 'OPEN' && c.status !== 'PAYMENT_PENDING') {
      throw Errors.conflict('CHECKOUT_STATE_CONFLICT', 'This checkout cannot be paid', [{ status: c.status }]);
    }
  }
}
