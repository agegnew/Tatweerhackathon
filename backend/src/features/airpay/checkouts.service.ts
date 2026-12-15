import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { assertVersion } from '../../core/http/etag';
import { PaymentProvider } from '../../core/integrations/payments/payment-provider';
import { JobRegistry } from '../../core/jobs/job-registry';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, actorScope, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { DemoWalletService } from '../demo-wallet/demo-wallet.service';
import { InventoryService } from '../inventory/inventory.service';
import { AccessService, BusinessAccess, isUuid } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { BusinessPermission } from '../memberships/permissions';
import { OrdersService } from '../orders/orders.service';
import { StampStatus } from '../orders/orders.types';
import { MoneySummary, PaymentMethod, RemoteFulfillmentSnapshot, SaleLineSnapshot } from '../orders/sale-snapshot';
import {
  baseCheckoutDto,
  branchDisplayNameOf,
  CheckoutDto,
  CheckoutLinkDto,
  CheckoutSnapshot,
  CheckoutStatus,
  LoyaltyStatus,
  OpenedCheckoutDto,
  snapshotOf,
} from './checkout.types';
import { CheckoutSourceHooks } from './checkout-source-hooks';
import { CheckoutPricingRules, Quote, QuoteEngine, QuoteLineInput } from './pricing';

export const CHECKOUT_EXPIRY_JOB = 'airpay.expire-checkouts';
export const CHECKOUT_LINK_PURPOSE = 'checkout-link';

export interface CheckoutInput {
  branchId: string;
  lines: QuoteLineInput[];
  offerId?: string;
  rewardGrantId?: string;
}

/** Online order intent (BE-025): a payer-bound ONLINE checkout opened directly from the customer's cart. */
export interface OnlineCheckoutInput {
  businessId: string;
  branchId: string;
  lines: QuoteLineInput[];
  offerId?: string;
  rewardGrantId?: string;
  /** Server-computed delivery charge of the chosen fulfillment. */
  deliveryMinor: number;
  fulfillment: RemoteFulfillmentSnapshot;
  /** A quote the customer already reviewed; any difference with the fresh quote requires re-acceptance. */
  acceptedQuoteId?: string;
}

/** FULL: the bound payer. PREVIEW: a link holder who is not the payer. MERCHANT: branch-scoped staff (adds `payer`). */
type View = 'FULL' | 'PREVIEW' | 'MERCHANT';

const CHECKOUT_STATUSES: readonly CheckoutStatus[] = ['DRAFT', 'OPEN', 'PAYMENT_PENDING', 'PAID', 'CANCELLED', 'EXPIRED'];
/** Sources a business lists (a Liwa Box checkout has no single business). */
const LISTABLE_SOURCES = ['IN_STORE', 'ONLINE'] as const;

/** Comma-separated enum filter (`?status=OPEN,PAYMENT_PENDING`); null when absent; 400 on an unknown value. */
function csvFilter<T extends string>(raw: string | undefined, allowed: readonly T[], field: string): T[] | null {
  if (raw === undefined) return null;
  const values = [...new Set(raw.split(',').map((v) => v.trim().toUpperCase()).filter(Boolean))];
  if (!values.length || values.some((v) => !allowed.includes(v as T))) {
    throw Errors.validation(`Unknown ${field} filter`, [{ field, allowed }]);
  }
  return values as T[];
}

/**
 * AirPay checkout composition, QR links and payer binding (BE-010, BE-011; 06-AIRPAY §2-3). Owns `checkouts`,
 * `checkout_lines`, `checkout_links` and `quotes`.
 *
 * - DRAFT sales are composed by branch-scoped staff; every price comes from the server quote engine and the draft is
 *   versioned (If-Match). Opening re-quotes (a changed catalog price is reported, never silently accepted), rejects a
 *   zero total, reserves stock (10-minute hold), freezes the snapshot and issues an opaque QR secret of which only
 *   the keyed hash is stored (5-minute link, never beyond the hold).
 * - A claim binds exactly one payer (user or guest session) under a row lock; reloads by the bound payer are
 *   harmless and other claimants get CHECKOUT_ALREADY_CLAIMED.
 * - State transitions follow 06-AIRPAY §3. Payment-driven transitions are exported primitives used by the payments
 *   finalization transaction, which locks the checkout row first (stable lock order: checkout → attempt → stock).
 *
 * Documented read-only cross-feature read (guide §3 rule 2): the checkout projection reads the id of the latest
 * `payment_attempts` row of the checkout (owned by payments) to expose `paymentAttemptId`; it never writes it.
 */
@Injectable()
export class CheckoutsService implements OnModuleInit {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
    private readonly access: AccessService,
    private readonly quotes: QuoteEngine,
    private readonly inventory: InventoryService,
    private readonly orders: OrdersService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly jobs: JobRegistry,
    private readonly limiter: RateLimiter,
    private readonly provider: PaymentProvider,
    private readonly rules: CheckoutPricingRules,
    private readonly wallet: DemoWalletService,
    private readonly sources: CheckoutSourceHooks,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: CHECKOUT_EXPIRY_JOB, intervalMs: 30_000, run: async () => void (await this.expireDueCheckouts()) });
  }

  /**
   * Methods a payer can actually use: merchant-confirmed cash/terminal, the configured provider's methods and, in
   * local/test/demo environments only, the simulated demo wallet (BE-033; signed-in payers only).
   */
  allowedMethods(): PaymentMethod[] {
    return ['CASH', 'EXTERNAL_CARD', ...this.provider.supportedMethods, ...(this.wallet.available ? (['DEMO_WALLET'] as const) : [])];
  }

  /**
   * Methods allowed for one checkout. Remote (ONLINE) orders and Liwa Boxes (BOX, BE-031) are paid only through the
   * verified provider path: there is no merchant at a counter to confirm cash/terminal receipt (06-AIRPAY §4, UF-010),
   * and the demo wallet has no campaign collection account for a multi-merchant box (D-006).
   */
  allowedMethodsFor(c: Row): PaymentMethod[] {
    return c.source === 'ONLINE' || c.source === 'BOX' ? [...this.provider.supportedMethods] : this.allowedMethods();
  }

  // =========================================================================================== merchant commands

  /** createCheckout (checkout.create, branch scope): server-priced DRAFT sale. */
  async create(actor: Actor, businessId: string, input: CheckoutInput): Promise<CheckoutDto> {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'checkout.create', { branchId: input.branchId });
    this.access.requireOperational(access);
    const branch = await this.requireSellableBranch(access.businessId, input.branchId);
    const quote = await this.quote(access.businessId, input);
    const row = await this.db.transaction(async () => {
      const business = await this.businessIdentity(access.businessId);
      const snapshot = this.draftSnapshot(business, branch, quote, input);
      const c = await this.db.one(
        `INSERT INTO checkouts(region_id, business_id, branch_id, source, created_by, status, total_minor, snapshot)
         VALUES ($1,$2,$3,'IN_STORE',$4,'DRAFT',$5,$6) RETURNING *`,
        [access.regionId, access.businessId, input.branchId, userId, quote.money.totalMinor, JSON.stringify(snapshot)],
      );
      await this.insertLines(c.id, access.businessId, input.branchId, quote.lines);
      return c;
    });
    return this.toDto(row, actor, 'MERCHANT');
  }

  /** editCheckout: DRAFT only, If-Match; replaces branch/lines and re-quotes. */
  async edit(actor: Actor, businessId: string, checkoutId: string, expectedVersion: number, input: CheckoutInput): Promise<CheckoutDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'checkout.create');
    const row = await this.db.transaction(async () => {
      const c = await this.lockForMerchant(access, checkoutId);
      assertVersion(expectedVersion, c.version);
      if (c.status !== 'DRAFT') throw stateConflict(c.status, 'Only a DRAFT sale can be edited; cancel and create a new sale');
      await this.access.requireBranchInScope(access, input.branchId);
      this.access.requireOperational(access);
      const branch = await this.requireSellableBranch(access.businessId, input.branchId);
      const quote = await this.quote(access.businessId, input);
      const business = await this.businessIdentity(access.businessId);
      await this.db.exec(`DELETE FROM checkout_lines WHERE checkout_id = $1`, [c.id]);
      await this.insertLines(c.id, access.businessId, input.branchId, quote.lines);
      return this.db.one(
        `UPDATE checkouts SET branch_id = $2, total_minor = $3, snapshot = $4, version = version + 1, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [c.id, input.branchId, quote.money.totalMinor, JSON.stringify(this.draftSnapshot(business, branch, quote, input))],
      );
    });
    return this.toDto(row, actor, 'MERCHANT');
  }

  /** getMerchantCheckout (checkout.read, branch scope). */
  async getForMerchant(actor: Actor, businessId: string, checkoutId: string): Promise<CheckoutDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'checkout.read');
    if (!isUuid(checkoutId)) throw Errors.notFound('Checkout not found');
    await this.expireIfDue(checkoutId);
    const c = await this.db.maybeOne(`SELECT * FROM checkouts WHERE id = $1 AND business_id = $2`, [checkoutId, access.businessId]);
    if (!c) throw Errors.notFound('Checkout not found');
    if (!this.access.coversBranch(access, c.branch_id)) throw Errors.forbidden('Your membership does not cover this branch');
    return this.toDto(c, actor, 'MERCHANT');
  }

  /**
   * openCheckout: DRAFT → OPEN. Re-quotes against the current catalog (409 PRICE_CHANGED instead of silently using a
   * different price), rejects zero totals (422 ZERO_TOTAL_USE_REDEMPTION, nothing reserved), reserves stock for
   * INVENTORY_HOLD_SECONDS, freezes the snapshot and issues the QR link.
   */
  async open(actor: Actor, businessId: string, checkoutId: string, expectedVersion: number): Promise<OpenedCheckoutDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'checkout.create');
    const result = await this.db.transaction(async () => {
      const c = await this.lockForMerchant(access, checkoutId);
      assertVersion(expectedVersion, c.version);
      if (c.status !== 'DRAFT') throw stateConflict(c.status, 'This sale is no longer a draft');
      this.access.requireOperational(access);
      const branch = await this.requireSellableBranch(access.businessId, c.branch_id);
      const draft = snapshotOf(c);
      const lines = await this.linesOf(c.id);
      const quote = await this.quote(access.businessId, {
        branchId: c.branch_id,
        lines: lines.map((l) => ({ variantId: l.variant_id, quantity: l.quantity })),
        offerId: draft.request?.offerId ?? undefined,
        rewardGrantId: draft.request?.rewardGrantId ?? undefined,
      });
      const changed = quote.lines
        .map((q, i) => ({ q, l: lines[i] }))
        .filter(({ q, l }) => q.unitPriceMinor !== l.unit_price_minor || q.discountMinor !== l.discount_minor || q.paidAllocationMinor !== l.paid_allocation_minor)
        .map(({ q, l }) => ({ variantId: q.variantId, quotedUnitPriceMinor: l.unit_price_minor, currentUnitPriceMinor: q.unitPriceMinor }));
      if (changed.length) {
        throw Errors.conflict('PRICE_CHANGED', 'Prices changed since this draft was priced; review the updated quote and save the draft again', changed);
      }
      if (quote.money.totalMinor <= 0) {
        throw Errors.unprocessable(
          'ZERO_TOTAL_USE_REDEMPTION',
          'A zero-total sale cannot use checkout payment; free products and experiences use reward redemption',
        );
      }
      const now = Date.now();
      const holdExpiresAt = new Date(now + this.config.env.INVENTORY_HOLD_SECONDS * 1000);
      await this.inventory.holdForCheckout({
        businessId: access.businessId,
        checkoutId: c.id,
        expiresAt: holdExpiresAt,
        lines: lines.map((l) => ({ checkoutLineId: l.id, branchId: c.branch_id, variantId: l.variant_id, quantity: l.quantity })),
      });
      // Promotion caps are reserved atomically with the stock hold (BR-016); the payer is unknown until a claim.
      await this.rules.reserve({
        checkoutId: c.id,
        businessId: access.businessId,
        channel: 'IN_STORE',
        payer: null,
        appliedOffers: quote.pricing.appliedOffers,
        expiresAt: holdExpiresAt,
      });
      for (let i = 0; i < lines.length; i++) {
        await this.db.exec(`UPDATE checkout_lines SET snapshot = $2, updated_at = now() WHERE id = $1`, [lines[i].id, JSON.stringify(quote.lines[i])]);
      }
      const business = await this.businessIdentity(access.businessId);
      const quoteRow = await this.db.one<{ id: string }>(
        `INSERT INTO quotes(region_id, business_id, subtotal_minor, discount_minor, delivery_minor, fee_minor, tax_included_minor, total_minor, snapshot, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [
          c.region_id,
          access.businessId,
          quote.money.subtotalMinor,
          quote.money.discountMinor,
          quote.money.deliveryMinor,
          quote.money.feeMinor,
          quote.money.taxIncludedMinor,
          quote.money.totalMinor,
          JSON.stringify({ lines: quote.lines, pricing: quote.pricing, taxPolicy: quote.taxPolicy, checkoutId: c.id }),
          holdExpiresAt,
        ],
      );
      const snapshot: CheckoutSnapshot = {
        ...this.draftSnapshot(business, branch, quote, { offerId: draft.request?.offerId ?? undefined, rewardGrantId: draft.request?.rewardGrantId ?? undefined }),
        openedVersion: c.version + 1,
        holdExpiresAt: holdExpiresAt.toISOString(),
        quoteId: quoteRow.id,
      };
      const opened = await this.db.one(
        `UPDATE checkouts SET status = 'OPEN', total_minor = $2, snapshot = $3, quote_id = $4, reservation_expires_at = $5,
                              opened_at = now(), version = version + 1, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [c.id, quote.money.totalMinor, JSON.stringify(snapshot), quoteRow.id, holdExpiresAt],
      );
      const link = await this.issueLink(opened.id, new Date(Math.min(now + this.config.env.CHECKOUT_QR_TTL_SECONDS * 1000, holdExpiresAt.getTime())));
      await this.outbox.publish({
        type: 'checkout.opened',
        aggregateType: 'checkout',
        aggregateId: opened.id,
        aggregateVersion: opened.version,
        payload: { checkoutId: opened.id, businessId: opened.business_id, branchId: opened.branch_id },
      });
      return { opened, link };
    });
    return { checkout: await this.toDto(result.opened, actor, 'MERCHANT'), checkoutUrl: result.link.url, qrExpiresAt: result.link.expiresAt.toISOString() };
  }

  /**
   * refreshCheckoutLink: only for an OPEN, unclaimed checkout whose hold is still valid. Revokes the previous link and
   * issues a new one that never outlives the existing reservation (no silent price/stock promise extension).
   */
  async refreshLink(actor: Actor, businessId: string, checkoutId: string): Promise<OpenedCheckoutDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'checkout.create');
    const result = await this.db.transaction(async () => {
      const c = await this.lockForMerchant(access, checkoutId);
      if (c.status === 'PAYMENT_PENDING') throw Errors.conflict('PAYMENT_ALREADY_PENDING', 'A payment is in progress for this checkout');
      if (c.status === 'EXPIRED' || (c.status === 'OPEN' && this.reservationExpired(c))) {
        throw Errors.gone('CHECKOUT_EXPIRED', 'The stock reservation of this checkout expired; create a new sale');
      }
      if (c.status !== 'OPEN') throw stateConflict(c.status, 'Only an open checkout can get a new link');
      if (c.payer_user_id || c.payer_guest_session_id) {
        throw Errors.conflict('CHECKOUT_ALREADY_CLAIMED', 'A payer already claimed this checkout; the payer keeps access through the checkout status');
      }
      await this.db.exec(`UPDATE checkout_links SET revoked_at = now(), updated_at = now() WHERE checkout_id = $1 AND revoked_at IS NULL`, [c.id]);
      const expiresAt = new Date(Math.min(Date.now() + this.config.env.CHECKOUT_QR_TTL_SECONDS * 1000, new Date(c.reservation_expires_at).getTime()));
      return { c, link: await this.issueLink(c.id, expiresAt) };
    });
    return { checkout: await this.toDto(result.c, actor, 'MERCHANT'), checkoutUrl: result.link.url, qrExpiresAt: result.link.expiresAt.toISOString() };
  }

  // =========================================================================================== online order intents

  /**
   * Online order intent (BE-025, prepareOnlineOrder): opens a payer-bound ONLINE checkout straight from the
   * customer's single-merchant cart — no merchant draft and no QR link. The same server quote engine prices it
   * (channel ONLINE, payer-aware offers) plus the server-computed delivery charge; a zero merchandise/payable total is
   * rejected (ZERO_TOTAL_USE_REDEMPTION, nothing reserved). Stock is held through the normal reservation path, offer
   * capacity is reserved atomically and the terms are frozen (checkout snapshot + a `quotes` row owned by the payer).
   * When `acceptedQuoteId` names an earlier quote of the same payer and business, any difference in lines or money is
   * 409 QUOTE_CHANGED (explicit re-acceptance). Paying still requires the checkout version (acceptedVersion), and
   * only provider methods are allowed. Runs inside the caller's (idempotency) transaction.
   */
  async openOnline(actor: Actor, input: OnlineCheckoutInput): Promise<{ checkout: CheckoutDto; quoteId: string }> {
    if (!this.db.inTransaction()) throw new Error('openOnline must run inside a transaction');
    const payer = { userId: actor.user?.id ?? null, guestSessionId: actor.user ? null : (actor.guestSession?.id ?? null) };
    if (!payer.userId && !payer.guestSessionId) throw Errors.sessionRequired();
    const methods = this.allowedMethodsFor({ source: 'ONLINE' });
    if (!methods.length) throw Errors.unprocessable('PAYMENT_UNAVAILABLE', 'Online payment is not available for this merchant; buy in store instead');
    const biz = isUuid(input.businessId) ? await this.db.maybeOne(`SELECT id, region_id, status FROM businesses WHERE id = $1`, [input.businessId]) : null;
    if (!biz) throw Errors.notFound('Business not found');
    if (biz.status !== 'VERIFIED') throw Errors.unprocessable('BUSINESS_NOT_OPERATIONAL', 'This merchant cannot take orders right now');
    const branch = await this.requireSellableBranch(biz.id, input.branchId);
    const quote = await this.quotes.quote({
      businessId: biz.id,
      branchId: branch.id,
      channel: 'ONLINE',
      lines: input.lines,
      offerId: input.offerId,
      rewardGrantId: input.rewardGrantId,
      payer,
      deliveryMinor: input.deliveryMinor,
    });
    if (quote.money.subtotalMinor - quote.money.discountMinor <= 0 || quote.money.totalMinor <= 0) {
      throw Errors.unprocessable('ZERO_TOTAL_USE_REDEMPTION', 'A zero-value order cannot use checkout payment; free products and experiences use reward redemption');
    }
    if (input.acceptedQuoteId) await this.assertSameQuote(input.acceptedQuoteId, biz.id, payer, quote);

    const checkoutId = randomUUID();
    const holdExpiresAt = new Date(Date.now() + this.config.env.INVENTORY_HOLD_SECONDS * 1000);
    const quoteRow = await this.db.one<{ id: string }>(
      `INSERT INTO quotes(region_id, business_id, user_id, guest_session_id, subtotal_minor, discount_minor, delivery_minor, fee_minor,
                          tax_included_minor, total_minor, snapshot, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [
        biz.region_id,
        biz.id,
        payer.userId,
        payer.guestSessionId,
        quote.money.subtotalMinor,
        quote.money.discountMinor,
        quote.money.deliveryMinor,
        quote.money.feeMinor,
        quote.money.taxIncludedMinor,
        quote.money.totalMinor,
        JSON.stringify({ lines: quote.lines, pricing: quote.pricing, taxPolicy: quote.taxPolicy, checkoutId, channel: 'ONLINE', fulfillmentMode: input.fulfillment.mode }),
        holdExpiresAt,
      ],
    );
    const snapshot: CheckoutSnapshot = {
      ...this.draftSnapshot(await this.businessIdentity(biz.id), branch, quote, { offerId: input.offerId, rewardGrantId: input.rewardGrantId }),
      allowedMethods: methods,
      openedVersion: 1,
      holdExpiresAt: holdExpiresAt.toISOString(),
      quoteId: quoteRow.id,
      fulfillment: input.fulfillment,
    };
    const opened = await this.db.one(
      `INSERT INTO checkouts(id, region_id, business_id, branch_id, quote_id, source, payer_user_id, payer_guest_session_id, status,
                             total_minor, snapshot, reservation_expires_at, opened_at)
       VALUES ($1,$2,$3,$4,$5,'ONLINE',$6,$7,'OPEN',$8,$9,$10, now()) RETURNING *`,
      [checkoutId, biz.region_id, biz.id, branch.id, quoteRow.id, payer.userId, payer.guestSessionId, quote.money.totalMinor, JSON.stringify(snapshot), holdExpiresAt],
    );
    await this.insertLines(checkoutId, biz.id, branch.id, quote.lines);
    const lines = await this.linesOf(checkoutId);
    await this.inventory.holdForCheckout({
      businessId: biz.id,
      checkoutId,
      expiresAt: holdExpiresAt,
      lines: lines.map((l) => ({ checkoutLineId: l.id, branchId: branch.id, variantId: l.variant_id, quantity: l.quantity })),
    });
    await this.rules.reserve({ checkoutId, businessId: biz.id, channel: 'ONLINE', payer, appliedOffers: quote.pricing.appliedOffers, expiresAt: holdExpiresAt });
    await this.outbox.publish({
      type: 'checkout.opened',
      aggregateType: 'checkout',
      aggregateId: checkoutId,
      aggregateVersion: opened.version,
      payload: { checkoutId, businessId: biz.id, branchId: branch.id },
    });
    return { checkout: await this.toDto(opened, actor), quoteId: quoteRow.id };
  }

  // =========================================================================================== payer side

  /** resolveCheckoutLink: non-financial preview; the bound payer may reload even after the link expired. */
  async resolveLink(actor: Actor, token: string): Promise<CheckoutLinkDto> {
    this.limiter.consume('checkout-link-resolve', actor.ip ?? 'unknown', 120, 60);
    const link = await this.findLink(token);
    if (!link) throw Errors.notFound('Checkout link not found');
    await this.expireIfDue(link.checkout_id);
    const c = await this.db.one(`SELECT * FROM checkouts WHERE id = $1`, [link.checkout_id]);
    const bound = this.isBoundPayer(actor, c);
    if (!bound) {
      const linkDead = link.revoked_at || new Date(link.expires_at).getTime() <= Date.now();
      if (linkDead || c.status === 'EXPIRED' || c.status === 'CANCELLED' || c.status === 'DRAFT') {
        throw Errors.gone('QR_EXPIRED', 'This checkout code has expired; ask the merchant for a new code');
      }
    }
    const claimed = !!(c.payer_user_id || c.payer_guest_session_id);
    const snap = snapshotOf(c);
    const locale = actor.user?.locale ?? 'en';
    return {
      checkout: await this.toDto(c, actor, bound ? 'FULL' : 'PREVIEW'),
      tokenExpiresAt: new Date(link.expires_at).toISOString(),
      claimState: bound ? 'CLAIMED_BY_YOU' : claimed ? 'CLAIMED_BY_OTHER' : 'UNCLAIMED',
      businessDisplayName: ((locale === 'ar' && snap.business?.nameAr) || snap.business?.nameEn || 'Merchant').slice(0, 300),
      branchDisplayName: branchDisplayNameOf(snap),
    };
  }

  /**
   * claimCheckout: binds the caller (user, else guest session) as the one payer after explicit merchant/total
   * confirmation of an accepted version. Concurrent claims serialize on the checkout row lock: exactly one wins.
   */
  async claim(actor: Actor, token: string, acceptedVersion: number): Promise<CheckoutDto> {
    const scope = actorScope(actor);
    if (!scope) throw Errors.sessionRequired();
    this.limiter.consume('checkout-claim', scope, 30, 60);
    const link = await this.findLink(token);
    if (!link) throw Errors.notFound('Checkout link not found');
    const row = await this.db.transaction(async () => {
      const c = await this.db.one(`SELECT * FROM checkouts WHERE id = $1 FOR UPDATE`, [link.checkout_id]);
      if (this.isBoundPayer(actor, c)) return c;
      if (c.payer_user_id || c.payer_guest_session_id) {
        throw Errors.conflict('CHECKOUT_ALREADY_CLAIMED', 'This checkout is already being paid by another customer');
      }
      const linkDead = link.revoked_at || new Date(link.expires_at).getTime() <= Date.now();
      if (linkDead || c.status === 'EXPIRED' || c.status === 'CANCELLED' || (c.status === 'OPEN' && this.reservationExpired(c))) {
        throw Errors.gone('QR_EXPIRED', 'This checkout code has expired; ask the merchant for a new code');
      }
      if (c.status !== 'OPEN') throw stateConflict(c.status, 'This checkout can no longer be claimed');
      this.assertAcceptedVersion(c, acceptedVersion);
      const bound = await this.db.one(
        `UPDATE checkouts SET payer_user_id = $2, payer_guest_session_id = $3, version = version + 1, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [c.id, actor.user?.id ?? null, actor.user ? null : actor.guestSession!.id],
      );
      // Payer-bound promotion limits (per-customer caps) are enforced once the payer is known.
      await this.rules.bindPayer({ checkoutId: c.id, payer: { userId: bound.payer_user_id ?? null, guestSessionId: bound.payer_guest_session_id ?? null } });
      await this.db.exec(`UPDATE checkout_links SET claimed_by_session_id = $2, claimed_at = now(), updated_at = now() WHERE id = $1`, [
        link.id,
        actor.userSession?.id ?? actor.guestSession!.id,
      ]);
      return bound;
    });
    return this.toDto(row, actor);
  }

  /** getPayerCheckout: the bound payer only (another device of the same user included). */
  async getForPayer(actor: Actor, checkoutId: string): Promise<CheckoutDto> {
    if (!isUuid(checkoutId)) throw Errors.notFound('Checkout not found');
    await this.expireIfDue(checkoutId);
    const c = await this.findForPayer(actor, checkoutId);
    return this.toDto(c, actor);
  }

  // =========================================================================================== exported primitives

  isBoundPayer(actor: Actor, c: Row): boolean {
    if (actor.user && c.payer_user_id === actor.user.id) return true;
    return !!(actor.guestSession && c.payer_guest_session_id && c.payer_guest_session_id === actor.guestSession.id);
  }

  /** Checkout bound to the caller (unlocked read) or 404. */
  async findForPayer(actor: Actor, checkoutId: string): Promise<Row> {
    if (!isUuid(checkoutId) || (!actor.user && !actor.guestSession)) throw Errors.notFound('Checkout not found');
    const c = await this.db.maybeOne(
      `SELECT * FROM checkouts WHERE id = $1 AND (payer_user_id = $2::uuid OR payer_guest_session_id = $3::uuid)`,
      [checkoutId, actor.user?.id ?? null, actor.guestSession?.id ?? null],
    );
    if (!c) throw Errors.notFound('Checkout not found');
    return c;
  }

  /** Merchant access to an existing checkout row with a permission and branch scope (null when not authorized). */
  async merchantAccess(actor: Actor, c: Row, permission: BusinessPermission): Promise<BusinessAccess | null> {
    if (!actor.user || !c.business_id) return null;
    const access = await this.access.businessPermission(actor, c.business_id, permission);
    return access && this.access.coversBranch(access, c.branch_id) ? access : null;
  }

  /** Locks the checkout row (first lock of every sale-loop transaction). */
  async lockCheckout(checkoutId: string): Promise<Row | null> {
    if (!this.db.inTransaction()) throw new Error('lockCheckout must run inside a transaction');
    if (!isUuid(checkoutId)) return null;
    return this.db.maybeOne(`SELECT * FROM checkouts WHERE id = $1 FOR UPDATE`, [checkoutId]);
  }

  /** Terms are frozen at open: any version from the opening version to the current one names the same terms. */
  assertAcceptedVersion(c: Row, acceptedVersion: number): void {
    const opened = snapshotOf(c).openedVersion ?? c.version;
    if (acceptedVersion < opened || acceptedVersion > c.version) throw Errors.versionConflict(c.version);
  }

  reservationExpired(c: Row): boolean {
    return !c.reservation_expires_at || new Date(c.reservation_expires_at).getTime() <= Date.now();
  }

  /** Latest instant a pending payment may keep the stock hold (opened_at + PAYMENT_HOLD_MAX_SECONDS). */
  pendingHoldBound(c: Row): Date {
    return new Date(new Date(c.opened_at).getTime() + this.config.env.PAYMENT_HOLD_MAX_SECONDS * 1000);
  }

  /** OPEN → PAYMENT_PENDING with the bounded server-managed hold extension (BR: 30 minutes total). */
  async markPaymentPending(c: Row): Promise<Row> {
    if (c.status !== 'OPEN') throw stateConflict(c.status, 'Only an open checkout can start a payment');
    const bound = this.pendingHoldBound(c);
    await this.inventory.extendHolds(c.id, bound);
    return this.db.one(
      `UPDATE checkouts SET status = 'PAYMENT_PENDING', reservation_expires_at = GREATEST(reservation_expires_at, $2),
                            version = version + 1, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [c.id, bound],
    );
  }

  /**
   * PAYMENT_PENDING → OPEN after an authoritative failure/cancellation. The original 10-minute promise is restored
   * (never extended); if it already passed, the checkout continues OPEN → EXPIRED in the same transaction.
   */
  async returnToOpen(c: Row): Promise<Row> {
    if (c.status !== 'PAYMENT_PENDING') return c;
    const original = snapshotOf(c).holdExpiresAt ? new Date(snapshotOf(c).holdExpiresAt!) : new Date(c.reservation_expires_at);
    const reopened = await this.db.one(
      `UPDATE checkouts SET status = 'OPEN', reservation_expires_at = $2, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
      [c.id, original],
    );
    return this.reservationExpired(reopened) ? this.expireLocked(reopened) : reopened;
  }

  /** PAYMENT_PENDING/OPEN → PAID inside the finalization transaction. */
  async markPaid(c: Row): Promise<Row> {
    if (c.status !== 'PAYMENT_PENDING' && c.status !== 'OPEN') throw stateConflict(c.status, 'This checkout cannot be paid');
    return this.db.one(`UPDATE checkouts SET status = 'PAID', paid_at = now(), version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`, [c.id]);
  }

  /** OPEN → EXPIRED: releases holds (EXPIRED), revokes links and publishes checkout.expired. Caller holds the row lock. */
  async expireLocked(c: Row): Promise<Row> {
    if (c.status !== 'OPEN') return c;
    await this.sources.handlerFor(c)?.release(c, 'EXPIRED');
    await this.inventory.releaseForCheckout(c.id, 'EXPIRED');
    await this.db.exec(`UPDATE checkout_links SET revoked_at = now(), updated_at = now() WHERE checkout_id = $1 AND revoked_at IS NULL`, [c.id]);
    const expired = await this.db.one(`UPDATE checkouts SET status = 'EXPIRED', version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`, [
      c.id,
    ]);
    await this.outbox.publish({
      type: 'checkout.expired',
      aggregateType: 'checkout',
      aggregateId: c.id,
      aggregateVersion: expired.version,
      payload: { checkoutId: c.id, businessId: c.business_id, branchId: c.branch_id },
    });
    return expired;
  }

  /**
   * DRAFT/OPEN (or PAYMENT_PENDING whose attempt the caller has definitively cancelled) → CANCELLED: releases holds,
   * revokes links, publishes checkout.cancelled and audits merchant cancellations. Caller holds the row lock.
   */
  async cancelLocked(c: Row, by: { role: 'PAYER' | 'MERCHANT'; actorUserId: string | null; reason: string }): Promise<Row> {
    if (!['DRAFT', 'OPEN', 'PAYMENT_PENDING'].includes(c.status)) throw stateConflict(c.status, 'This checkout can no longer be cancelled');
    await this.sources.handlerFor(c)?.release(c, 'CANCELLED');
    await this.inventory.releaseForCheckout(c.id, 'RELEASED');
    await this.db.exec(`UPDATE checkout_links SET revoked_at = now(), updated_at = now() WHERE checkout_id = $1 AND revoked_at IS NULL`, [c.id]);
    const cancelled = await this.db.one(
      `UPDATE checkouts SET status = 'CANCELLED', version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
      [c.id],
    );
    await this.outbox.publish({
      type: 'checkout.cancelled',
      aggregateType: 'checkout',
      aggregateId: c.id,
      aggregateVersion: cancelled.version,
      payload: { checkoutId: c.id, businessId: c.business_id, branchId: c.branch_id },
    });
    if (by.role === 'MERCHANT') {
      await this.audit.record({
        action: 'checkout.cancelled',
        resourceType: 'checkout',
        resourceId: c.id,
        actorUserId: by.actorUserId,
        businessId: c.business_id,
        regionId: c.region_id,
        reason: by.reason,
        detail: { from: c.status },
      });
    }
    return cancelled;
  }

  /** Checkout lines in their original order. */
  async linesOf(checkoutId: string): Promise<Row[]> {
    return this.db.query(`SELECT * FROM checkout_lines WHERE checkout_id = $1 ORDER BY created_at, id`, [checkoutId]);
  }

  /** Frozen sale lines for order creation. */
  async saleLinesOf(checkoutId: string) {
    return (await this.linesOf(checkoutId)).map((l) => ({
      checkoutLineId: l.id as string,
      variantId: l.variant_id as string,
      quantity: l.quantity as number,
      paidAllocationMinor: l.paid_allocation_minor as number,
      taxIncludedMinor: l.tax_included_minor as number,
      snapshot: l.snapshot as SaleLineSnapshot,
    }));
  }

  /** Lazily persists expiry of an OPEN checkout past its hold (call before reading). */
  async expireIfDue(checkoutId: string): Promise<void> {
    const due = await this.db.maybeOne(
      `SELECT id FROM checkouts WHERE id = $1 AND status = 'OPEN' AND reservation_expires_at <= now()`,
      [checkoutId],
    );
    if (!due) return;
    // Joins an ambient transaction if any (never opens a second pooled connection while one is held).
    await this.db.transaction(async () => {
      const c = await this.db.maybeOne(`SELECT * FROM checkouts WHERE id = $1 FOR UPDATE`, [checkoutId]);
      if (c && c.status === 'OPEN' && this.reservationExpired(c)) await this.expireLocked(c);
    });
  }

  /** Job: OPEN checkouts past their hold → EXPIRED (holds released, checkout.expired published). */
  async expireDueCheckouts(limit = 100): Promise<number> {
    const due = await this.db.query<{ id: string }>(
      `SELECT id FROM checkouts WHERE status = 'OPEN' AND reservation_expires_at <= now() ORDER BY reservation_expires_at LIMIT $1`,
      [limit],
    );
    let n = 0;
    for (const { id } of due) {
      n += await this.db.transaction(async () => {
        const c = await this.db.maybeOne(`SELECT * FROM checkouts WHERE id = $1 FOR UPDATE`, [id]);
        if (!c || c.status !== 'OPEN' || !this.reservationExpired(c)) return 0;
        await this.expireLocked(c);
        return 1;
      });
    }
    return n;
  }

  /**
   * OpenAPI Checkout projection. PREVIEW (link holder who is not the payer) omits payment/order/loyalty facts;
   * MERCHANT (branch-scoped staff) adds whether a payer is bound (B1) — never who the payer is.
   */
  async toDto(c: Row, actor: Actor | null, view: View = 'FULL'): Promise<CheckoutDto> {
    return (await this.toDtos([c], actor, view))[0];
  }

  /** Batched {@link toDto}: a constant number of reads for any number of checkout rows (merchant lists). */
  async toDtos(rows: Row[], actor: Actor | null, view: View = 'FULL'): Promise<CheckoutDto[]> {
    if (!rows.length) return [];
    const locale = actor?.user?.locale ?? 'en';
    const ids = rows.map((c) => c.id as string);
    const lines = await this.db.query(`SELECT * FROM checkout_lines WHERE checkout_id = ANY($1::uuid[]) ORDER BY created_at, id`, [ids]);
    const dtos = rows.map((c) =>
      baseCheckoutDto(
        c,
        lines.filter((l) => l.checkout_id === c.id),
        locale,
        this.allowedMethods(),
      ),
    );
    if (view === 'PREVIEW') return dtos;
    const attempts = new Map(
      (
        await this.db.query<{ checkout_id: string; id: string }>(
          `SELECT DISTINCT ON (checkout_id) checkout_id, id FROM payment_attempts WHERE checkout_id = ANY($1::uuid[])
            ORDER BY checkout_id, applied_to_checkout DESC, created_at DESC, id DESC`,
          [ids],
        )
      ).map((a) => [a.checkout_id, a.id]),
    );
    const orders = await this.orders.ordersForCheckouts(ids);
    const stamps = await this.orders.stampStatuses([...orders.values()].flat().map((o) => o.id));
    const claimedAt =
      view === 'MERCHANT'
        ? new Map(
            (
              await this.db.query<{ checkout_id: string; claimed_at: Date }>(
                `SELECT checkout_id, max(claimed_at) AS claimed_at FROM checkout_links
                  WHERE checkout_id = ANY($1::uuid[]) AND claimed_at IS NOT NULL GROUP BY checkout_id`,
                [ids],
              )
            ).map((r) => [r.checkout_id, r.claimed_at]),
          )
        : null;
    rows.forEach((c, i) => {
      const dto = dtos[i];
      const attemptId = attempts.get(c.id);
      if (attemptId) dto.paymentAttemptId = attemptId;
      const orderIds = (orders.get(c.id) ?? []).map((o) => o.id);
      if (orderIds.length) dto.orderIds = orderIds;
      dto.loyaltyStatus = this.loyaltyStatus(c.status, orderIds, stamps);
      if (claimedAt) {
        const bound = !!(c.payer_user_id || c.payer_guest_session_id);
        // A QR claim records when the customer scanned; an online/box checkout is payer-bound from its creation.
        const at = claimedAt.get(c.id) ?? (bound ? (c.opened_at ?? c.created_at) : null);
        dto.payer = { bound, boundAt: bound && at ? new Date(at).toISOString() : null };
      }
    });
    return dtos;
  }

  // =========================================================================================== merchant list

  /**
   * listBusinessCheckouts (checkout.read, branch scope; B2): the business's recent checkouts, newest first, so a sale
   * can be resumed on another device. Members limited to some branches see only those. OPEN checkouts past their
   * hold are expired first, so OPEN always means "still payable". `source` defaults to IN_STORE (counter sales).
   */
  async listForBusiness(
    actor: Actor,
    businessId: string,
    query: { status?: string; branchId?: string; source?: string; cursor?: string; limit: number },
  ): Promise<{ items: CheckoutDto[]; nextCursor: string | null }> {
    const access = await this.access.requireBusiness(actor, businessId, 'checkout.read', { branchId: query.branchId });
    const statuses = csvFilter(query.status, CHECKOUT_STATUSES, 'status');
    const sources = csvFilter(query.source, LISTABLE_SOURCES, 'source') ?? ['IN_STORE'];
    const branches = query.branchId ? [query.branchId] : access.allBranches || access.role === 'OWNER' ? null : access.branchIds;
    const due = await this.db.query<{ id: string }>(
      `SELECT id FROM checkouts WHERE business_id = $1 AND status = 'OPEN' AND reservation_expires_at <= now()
        ORDER BY reservation_expires_at LIMIT 100`,
      [access.businessId],
    );
    for (const d of due) await this.expireIfDue(d.id);
    const cur = readCursor(query.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT c.*, ${cursorAtSql('c.created_at')} AS cursor_at FROM checkouts c
        WHERE c.business_id = $1 AND ($2::uuid[] IS NULL OR c.branch_id = ANY($2::uuid[]))
          AND ($3::text[] IS NULL OR c.status = ANY($3::text[])) AND c.source = ANY($4::text[])
          AND ($5::timestamptz IS NULL OR (c.created_at, c.id) < ($5::timestamptz, $6::uuid))
        ORDER BY c.created_at DESC, c.id DESC LIMIT $7`,
      [access.businessId, branches, statuses, sources, cur?.at ?? null, cur?.id ?? null, query.limit + 1],
    );
    const page = pageOf(rows, query.limit);
    return { items: await this.toDtos(page.rows, actor, 'MERCHANT'), nextCursor: page.nextCursor };
  }

  // =========================================================================================== internals

  private loyaltyStatus(status: CheckoutStatus, orderIds: string[], stamps: Map<string, StampStatus>): LoyaltyStatus {
    if (status === 'CANCELLED' || status === 'EXPIRED') return 'INELIGIBLE';
    if (status !== 'PAID' || !orderIds.length) return 'PENDING_PAYMENT';
    const s = stamps.get(orderIds[0]) ?? 'PENDING_SYNC';
    return s === 'REVERSED' ? 'INELIGIBLE' : s;
  }

  private async lockForMerchant(access: BusinessAccess, checkoutId: string): Promise<Row> {
    if (!isUuid(checkoutId)) throw Errors.notFound('Checkout not found');
    const c = await this.db.maybeOne(`SELECT * FROM checkouts WHERE id = $1 AND business_id = $2 FOR UPDATE`, [checkoutId, access.businessId]);
    if (!c) throw Errors.notFound('Checkout not found');
    if (!this.access.coversBranch(access, c.branch_id)) throw Errors.forbidden('Your membership does not cover this branch');
    return c;
  }

  private quote(businessId: string, input: CheckoutInput): Promise<Quote> {
    return this.quotes.quote({
      businessId,
      branchId: input.branchId,
      channel: 'IN_STORE',
      lines: input.lines,
      offerId: input.offerId,
      rewardGrantId: input.rewardGrantId,
    });
  }

  /**
   * A quote the payer accepted earlier (same business, same user/guest session) must match the fresh quote exactly:
   * any changed price, discount, delivery/fee, tax or line is 409 QUOTE_CHANGED with both figures (BR-005, UF-010).
   */
  private async assertSameQuote(quoteId: string, businessId: string, payer: { userId: string | null; guestSessionId: string | null }, fresh: Quote): Promise<void> {
    const q = isUuid(quoteId)
      ? await this.db.maybeOne(
          `SELECT * FROM quotes WHERE id = $1 AND business_id = $2 AND (user_id = $3::uuid OR guest_session_id = $4::uuid)`,
          [quoteId, businessId, payer.userId, payer.guestSessionId],
        )
      : null;
    if (!q) throw Errors.notFound('Quote not found');
    const accepted: MoneySummary = {
      currency: 'AED',
      subtotalMinor: q.subtotal_minor,
      discountMinor: q.discount_minor,
      deliveryMinor: q.delivery_minor,
      feeMinor: q.fee_minor,
      taxIncludedMinor: q.tax_included_minor,
      totalMinor: q.total_minor,
    };
    const money = (Object.keys(accepted) as Array<keyof MoneySummary>).filter((k) => accepted[k] !== fresh.money[k]);
    const key = (l: Pick<SaleLineSnapshot, 'variantId' | 'quantity' | 'unitPriceMinor' | 'discountMinor'>) =>
      `${l.variantId}:${l.quantity}:${l.unitPriceMinor}:${l.discountMinor}`;
    const prior = ((q.snapshot?.lines ?? []) as SaleLineSnapshot[]).map(key).sort();
    const now = fresh.lines.map(key).sort();
    const linesChanged = prior.length !== now.length || prior.some((k, i) => k !== now[i]);
    if (money.length || linesChanged) {
      throw Errors.conflict('QUOTE_CHANGED', 'The price, discount or delivery charge changed since you reviewed it; review the new total and confirm again', [
        { field: 'acceptedQuoteId', changed: [...money, ...(linesChanged ? ['lines'] : [])], accepted, current: fresh.money },
      ]);
    }
  }

  /** Branch must be ACTIVE and inside its validity window (temporary stalls, BR-010). */
  private async requireSellableBranch(businessId: string, branchId: string): Promise<{ id: string; name: string; timezone: string }> {
    const b = await this.db.maybeOne(
      `SELECT id, name, timezone, status, valid_from, valid_until FROM branches WHERE id = $1 AND business_id = $2`,
      [branchId, businessId],
    );
    if (!b) throw Errors.notFound('Branch not found');
    const now = Date.now();
    const valid =
      b.status === 'ACTIVE' &&
      (!b.valid_from || new Date(b.valid_from).getTime() <= now) &&
      (!b.valid_until || new Date(b.valid_until).getTime() > now);
    if (!valid) throw Errors.unprocessable('BRANCH_UNAVAILABLE', 'This branch is not currently open for sales');
    return { id: b.id, name: b.name, timezone: b.timezone };
  }

  private async businessIdentity(businessId: string): Promise<CheckoutSnapshot['business']> {
    const b = await this.db.one(`SELECT id, name_en, name_ar, region_id FROM businesses WHERE id = $1`, [businessId]);
    return { id: b.id, nameEn: b.name_en, nameAr: b.name_ar ?? null, regionId: b.region_id };
  }

  private draftSnapshot(
    business: CheckoutSnapshot['business'],
    branch: { id: string; name: string; timezone: string },
    quote: Quote,
    input: { offerId?: string; rewardGrantId?: string },
  ): CheckoutSnapshot {
    return {
      schemaVersion: 1,
      business,
      branch,
      money: quote.money,
      pricing: quote.pricing,
      taxPolicy: quote.taxPolicy,
      allowedMethods: this.allowedMethods(),
      request: { offerId: input.offerId ?? null, rewardGrantId: input.rewardGrantId ?? null },
    };
  }

  /** Lines keep their input order (clock_timestamp increases within one transaction). */
  private async insertLines(checkoutId: string, businessId: string, branchId: string, lines: SaleLineSnapshot[]): Promise<void> {
    for (const l of lines) {
      await this.db.exec(
        `INSERT INTO checkout_lines(checkout_id, business_id, branch_id, variant_id, quantity, unit_price_minor, discount_minor,
                                    paid_allocation_minor, tax_included_minor, snapshot, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, clock_timestamp())`,
        [checkoutId, businessId, branchId, l.variantId, l.quantity, l.unitPriceMinor, l.discountMinor, l.paidAllocationMinor, l.taxIncludedMinor, JSON.stringify(l)],
      );
    }
  }

  private async issueLink(checkoutId: string, expiresAt: Date): Promise<{ url: string; expiresAt: Date }> {
    const token = this.crypto.randomToken();
    await this.db.exec(`INSERT INTO checkout_links(checkout_id, token_hash, expires_at) VALUES ($1,$2,$3)`, [
      checkoutId,
      this.crypto.hashToken(token, CHECKOUT_LINK_PURPOSE),
      expiresAt,
    ]);
    // The secret travels in the URL fragment: browsers never send fragments in requests or Referer headers.
    return { url: `${this.config.env.PUBLIC_APP_BASE_URL.replace(/\/+$/, '')}/pay#${token}`, expiresAt };
  }

  private async findLink(token: string): Promise<Row | null> {
    if (!token || token.length > 512) return null;
    return this.db.maybeOne(`SELECT * FROM checkout_links WHERE token_hash = $1`, [this.crypto.hashToken(token, CHECKOUT_LINK_PURPOSE)]);
  }
}

export function stateConflict(status: string, message: string) {
  return Errors.conflict('CHECKOUT_STATE_CONFLICT', message, [{ status }]);
}
