import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { AccessService, isUuid } from '../memberships/access.service';
import { OrdersService } from './orders.service';
import { OrderDto, OrderTermsSnapshot, ReceiptClaimProofDto } from './orders.types';

export const RECEIPT_CLAIM_PURPOSE = 'receipt-claim';

/**
 * Guest receipt claims (BE-011, 06-AIRPAY §7, BR-030, 14-SECURITY §4). Owns `receipt_claims`.
 *
 * A claim proof is a separate one-time, expiring, high-entropy secret (only its keyed hash is stored) issued for an
 * unclaimed paid checkout. Consuming it requires a verified login AND the secret; an order id alone never grants
 * ownership. Claiming attaches every order of the checkout to the user exactly once (row locks serialize races),
 * repeats by the same owner are idempotent, and a different account gets a non-disclosing conflict. Each
 * attachment publishes `order.claimed` so the passport re-evaluates the purchase. Claiming is not marketing consent.
 */
@Injectable()
export class ReceiptClaimsService {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
    private readonly access: AccessService,
    private readonly orders: OrdersService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * Issues (or re-issues) the claim proof of an unclaimed paid checkout inside the caller's transaction, revoking any
   * outstanding proof atomically. Returns the raw secret once (in claimUrl) — callers must not log it.
   */
  async issueForCheckout(checkoutId: string): Promise<ReceiptClaimProofDto> {
    if (!this.db.inTransaction()) throw new Error('issueForCheckout must run inside a transaction');
    const orders = await this.db.query(
      `SELECT id, reference, customer_user_id FROM orders WHERE checkout_id = $1 ORDER BY id FOR UPDATE`,
      [checkoutId],
    );
    if (!orders.length) throw Errors.notFound('No paid order exists for this checkout');
    if (orders.some((o) => o.customer_user_id)) {
      throw Errors.conflict('RECEIPT_ALREADY_CLAIMED', 'This purchase is already attached to an account');
    }
    await this.db.exec(
      `UPDATE receipt_claims SET revoked_at = now(), updated_at = now() WHERE checkout_id = $1 AND revoked_at IS NULL AND claimed_at IS NULL`,
      [checkoutId],
    );
    const token = this.crypto.randomToken();
    const expiresAt = new Date(Date.now() + this.config.env.RECEIPT_CLAIM_TTL_DAYS * 86_400_000);
    await this.db.exec(`INSERT INTO receipt_claims(checkout_id, token_hash, expires_at) VALUES ($1,$2,$3)`, [
      checkoutId,
      this.crypto.hashToken(token, RECEIPT_CLAIM_PURPOSE),
      expiresAt,
    ]);
    return {
      claimUrl: `${this.config.env.PUBLIC_APP_BASE_URL.replace(/\/+$/, '')}/claim#${token}`,
      claimExpiresAt: expiresAt.toISOString(),
      orderIds: orders.map((o) => o.id),
      receiptReference: orders[0].reference,
    };
  }

  /**
   * issueReceiptClaim (receipts.issue_claim + recent auth, original sale branch). Allowed only while every order of
   * the checkout is unclaimed and within the cashier recovery window (RECEIPT_CLAIM_TTL_DAYS after payment); older
   * purchases go through evidence-backed support. The actor and reason are audited; the secret never is.
   */
  async issueForMerchant(actor: Actor, businessId: string, checkoutId: string, reason: string): Promise<ReceiptClaimProofDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'receipts.issue_claim');
    if (!isUuid(checkoutId)) throw Errors.notFound('Checkout not found');
    return this.db.transaction(async () => {
      const orders = await this.db.query(
        `SELECT id, branch_id, created_at FROM orders WHERE checkout_id = $1 AND business_id = $2 ORDER BY id`,
        [checkoutId, access.businessId],
      );
      if (!orders.length) throw Errors.notFound('No paid order exists for this checkout');
      if (!orders.every((o) => this.access.coversBranch(access, o.branch_id))) {
        throw Errors.forbidden('Your membership does not cover the branch of this sale');
      }
      const windowEnds = new Date(orders[0].created_at).getTime() + this.config.env.RECEIPT_CLAIM_TTL_DAYS * 86_400_000;
      if (Date.now() > windowEnds) {
        throw Errors.unprocessable('RECOVERY_WINDOW_ELAPSED', 'The cashier recovery window has passed; use the support recovery path');
      }
      const proof = await this.issueForCheckout(checkoutId);
      await this.audit.record({
        action: 'receipt.claim_issued',
        resourceType: 'checkout',
        resourceId: checkoutId,
        businessId: access.businessId,
        regionId: access.regionId,
        reason,
        detail: { orderIds: proof.orderIds, expiresAt: proof.claimExpiresAt },
      });
      return proof;
    });
  }

  /** previewReceiptClaim: merchant names, receipt reference and expiry only. Never consumes the proof. */
  async preview(token: string, ip?: string) {
    this.limiter.consume('receipt-claim-preview', ip ?? 'unknown', 60, 60);
    const claim = await this.findClaim(token);
    if (!claim) throw Errors.notFound('Receipt claim not found');
    if (claim.claimed_at) throw Errors.conflict('RECEIPT_ALREADY_CLAIMED', 'This receipt was already saved to an account');
    if (claim.revoked_at || new Date(claim.expires_at).getTime() <= Date.now()) {
      throw Errors.gone('CLAIM_EXPIRED', 'This receipt claim has expired or was replaced');
    }
    const orders = await this.db.query(
      `SELECT o.id, o.reference, o.terms_snapshot, b.name_en FROM orders o JOIN businesses b ON b.id = o.business_id
        WHERE o.checkout_id = $1 ORDER BY o.id`,
      [claim.checkout_id],
    );
    if (!orders.length) throw Errors.notFound('Receipt claim not found');
    return {
      businessNames: orders.map((o) => ((o.terms_snapshot as Partial<OrderTermsSnapshot>)?.seller?.nameEn ?? o.name_en).slice(0, 300)),
      receiptReference: orders[0].reference,
      orderId: orders[0].id,
      claimExpiresAt: new Date(claim.expires_at).toISOString(),
    };
  }

  /**
   * claimReceipt: verified user + one-time secret bound to this order's checkout. Wrong/foreign secrets are
   * indistinguishable from a missing order (404); a different owner gets 409 RECEIPT_ALREADY_CLAIMED.
   */
  async claim(actor: Actor, orderId: string, token: string): Promise<OrderDto> {
    const userId = requireUserId(actor);
    this.limiter.consume('receipt-claim', userId, 20, 300);
    if (!isUuid(orderId)) throw Errors.notFound('Order not found');
    const tokenHash = this.crypto.hashToken(token, RECEIPT_CLAIM_PURPOSE);
    const row = await this.db.transaction(async () => {
      const order = await this.orders.lockOrder(orderId);
      if (!order) throw Errors.notFound('Order not found');
      const claim = await this.db.maybeOne(`SELECT * FROM receipt_claims WHERE token_hash = $1 AND checkout_id = $2 FOR UPDATE`, [
        tokenHash,
        order.checkout_id,
      ]);
      if (!claim) throw Errors.notFound('Order not found');
      if (order.customer_user_id === userId && claim.claimed_by === userId) return order; // idempotent repeat
      if ((order.customer_user_id && order.customer_user_id !== userId) || (claim.claimed_by && claim.claimed_by !== userId)) {
        throw Errors.conflict('RECEIPT_ALREADY_CLAIMED', 'This purchase is already attached to another account; contact support if this is unexpected');
      }
      if (claim.revoked_at || new Date(claim.expires_at).getTime() <= Date.now()) {
        throw Errors.gone('CLAIM_EXPIRED', 'This receipt claim has expired or was replaced');
      }
      const attached = await this.db.query(
        `UPDATE orders o SET customer_user_id = $2, version = o.version + 1, updated_at = now()
           FROM businesses b
          WHERE o.checkout_id = $1 AND o.customer_user_id IS NULL AND b.id = o.business_id
          RETURNING o.*, b.region_id`,
        [order.checkout_id, userId],
      );
      await this.db.exec(`UPDATE receipt_claims SET claimed_by = $2, claimed_at = now(), updated_at = now() WHERE id = $1`, [claim.id, userId]);
      await this.db.exec(
        `UPDATE receipt_claims SET revoked_at = now(), updated_at = now() WHERE checkout_id = $1 AND id <> $2 AND revoked_at IS NULL AND claimed_at IS NULL`,
        [order.checkout_id, claim.id],
      );
      for (const o of attached) {
        await this.outbox.publish({
          type: 'order.claimed',
          aggregateType: 'order',
          aggregateId: o.id,
          aggregateVersion: o.version,
          payload: { orderId: o.id, businessId: o.business_id, regionId: o.region_id, customerUserId: userId, status: o.status },
        });
      }
      return attached.find((o) => o.id === order.id) ?? order;
    });
    return (await this.orders.hydrate([row], { kind: 'CUSTOMER', userId }, actor.user?.locale ?? 'en'))[0];
  }

  private async findClaim(token: string): Promise<Row | null> {
    if (!token || token.length > 512) return null;
    return this.db.maybeOne(`SELECT * FROM receipt_claims WHERE token_hash = $1`, [this.crypto.hashToken(token, RECEIPT_CLAIM_PURPOSE)]);
  }
}
