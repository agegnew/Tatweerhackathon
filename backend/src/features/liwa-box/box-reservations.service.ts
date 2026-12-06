import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, actorScope } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { CheckoutSnapshot, snapshotOf } from '../airpay/checkout.types';
import { CheckoutSourceHandler, CheckoutSourceHooks } from '../airpay/checkout-source-hooks';
import { CheckoutsService } from '../airpay/checkouts.service';
import { TAX_POLICY } from '../airpay/pricing';
import { termsFromRow } from '../campaigns/campaign-terms';
import { InventoryService } from '../inventory/inventory.service';
import { isUuid } from '../memberships/access.service';
import { CreatedOrder, OrdersService } from '../orders/orders.service';
import { BoxChildTermsSnapshot } from '../orders/orders.types';
import { MoneySummary, SaleLineSnapshot } from '../orders/sale-snapshot';
import { ProductsService, SellableVariant } from '../products/products.service';
import { BoxFulfillmentMode, BoxQuoteLine, BoxQuoteSnapshot, BoxQuoteSnapshotSchema, boxLinePricing, boxSelectionHash } from './box-quote.contract';
import { BoxOrderInput, BoxOrderIntentDto } from './liwa-box.schemas';

/** Box terms frozen into `checkout_lines.snapshot.box` (and copied into the child order line snapshot). */
export interface BoxLineTerms {
  campaignProductId: string;
  campaignVersionId: string;
  referencePriceMinor: number;
  payoutPerUnitMinor: number;
  payoutMinor: number;
}
type BoxLineSnapshot = SaleLineSnapshot & { box: BoxLineTerms };

/** `order_groups.fulfillment_snapshot`: the declared plan the parent order is fulfilled under (simulated, D-005). */
export interface GroupFulfillmentSnapshot {
  schemaVersion: 1;
  mode: BoxFulfillmentMode;
  operatorName: string;
  customerInstructions: string;
  coverage: string[];
  deliveryMinor: number;
  isSimulated: true;
  campaign: { id: string; versionId: string; version: number; termsHash: string | null; nameEn: string; nameAr: string | null };
  money: MoneySummary;
}

const REF_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function newGroupReference(): string {
  let out = 'LB-';
  for (const b of randomBytes(10)) out += REF_ALPHABET[b % REF_ALPHABET.length];
  return out;
}

const byId = <T>(key: (x: T) => string) => (a: T, b: T) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);

/**
 * Liwa Box reservation and payment decomposition (BE-031, 08 §6–§7). Owns `box_reservations`,
 * `box_reservation_funding` and `order_groups`; writes ONLY the box counters of `campaign_capacity`
 * (reserved_boxes/sold_boxes), `campaign_products` (reserved/sold quantities) and `campaign_funding`
 * (reserved/consumed) — the commitments themselves belong to BE-029. Reads the accepted quote written by BE-030
 * (`box-quote.contract.ts`).
 *
 * prepareBoxOrder (one transaction, stable lock order — quote → campaign (share) → capacity → campaign products by id
 * → funding by id → stock balances by business then balance id): reserves the WHOLE box or nothing. It opens a
 * payer-bound BOX checkout (provider methods only) whose lines carry the buyer allocation, the reference price and
 * the merchant payout snapshot. Release and sale run as CheckoutSourceHooks inside the existing AirPay
 * expiry/cancel path and the payments finalization commit, so each reservation is released or sold exactly once.
 */
@Injectable()
export class BoxReservationsService implements OnModuleInit, CheckoutSourceHandler {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
    private readonly limiter: RateLimiter,
    private readonly outbox: OutboxService,
    private readonly checkouts: CheckoutsService,
    private readonly sources: CheckoutSourceHooks,
    private readonly inventory: InventoryService,
    private readonly products: ProductsService,
    private readonly orders: OrdersService,
  ) {}

  onModuleInit(): void {
    this.sources.register('BOX', this);
  }

  // =========================================================================================== prepareBoxOrder

  /** prepareBoxOrder — runs inside the @Idempotent interceptor transaction (a replay never re-reserves). */
  async prepare(actor: Actor, campaignId: string, input: BoxOrderInput): Promise<BoxOrderIntentDto> {
    const scope = actorScope(actor);
    if (!scope) throw Errors.sessionRequired();
    this.limiter.consume('box-order-prepare', scope, 20, 60);
    if (!isUuid(campaignId)) throw Errors.notFound('Campaign not found');
    const payer = { userId: actor.user?.id ?? null, guestSessionId: actor.user ? null : (actor.guestSession?.id ?? null) };
    const methods = this.checkouts.allowedMethodsFor({ source: 'BOX' });
    if (!methods.length) throw Errors.unprocessable('PAYMENT_UNAVAILABLE', 'Online payment is not available, so a box cannot be reserved right now');

    return this.db.transaction(async () => {
      // 1. The accepted quote (BE-030), locked: one reservation per quote.
      const quote = isUuid(input.acceptedQuoteId)
        ? await this.db.maybeOne(
            `SELECT * FROM quotes WHERE id = $1 AND campaign_version_id IS NOT NULL
                AND (user_id = $2::uuid OR guest_session_id = $3::uuid) FOR UPDATE`,
            [input.acceptedQuoteId, payer.userId, payer.guestSessionId],
          )
        : null;
      if (!quote) throw Errors.notFound('Quote not found');
      const parsed = BoxQuoteSnapshotSchema.safeParse(quote.snapshot);
      if (!parsed.success) throw Errors.unprocessable('QUOTE_INVALID', 'This quote cannot be reserved; request a new box quote');
      const q = parsed.data;
      if (q.campaignId !== campaignId.toLowerCase() || q.campaignVersionId !== quote.campaign_version_id) throw Errors.notFound('Quote not found');
      const used = await this.db.maybeOne<{ checkout_id: string }>(`SELECT checkout_id FROM box_reservations WHERE quote_id = $1`, [quote.id]);
      if (used) {
        throw Errors.conflict('QUOTE_ALREADY_USED', 'This quote is already reserved; continue with its checkout or request a new quote', [
          { checkoutId: used.checkout_id },
        ]);
      }
      if (new Date(quote.expires_at).getTime() <= Date.now()) throw Errors.gone('QUOTE_EXPIRED', 'This box quote expired; request a new quote');

      // 2. The campaign must be serving exactly the quoted version (share lock: no pause/publish mid-reservation).
      const { campaign, version: v } = await this.lockServedVersion(campaignId);
      if (input.campaignVersion !== v.version) throw Errors.versionConflict(v.version);
      if (q.version !== v.version || q.campaignVersionId !== v.id) {
        throw Errors.conflict('QUOTE_STALE', 'The campaign terms changed since this quote; request a new quote', [
          { quotedVersion: q.version, currentVersion: v.version },
        ]);
      }
      const terms = termsFromRow(v);
      const plan = terms.fulfillmentPlan;
      if (!plan || !terms.rules || terms.priceMinor === null) throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'This campaign is not accepting box orders');
      if (input.fulfillmentMode !== plan.mode || q.fulfillmentMode !== plan.mode) {
        throw Errors.unprocessable('FULFILLMENT_UNAVAILABLE', 'This campaign is fulfilled only through its published plan', [
          { field: 'fulfillmentMode', availableModes: [plan.mode] },
        ]);
      }
      const selection = boxSelectionHash({ version: input.campaignVersion, fulfillmentMode: input.fulfillmentMode, items: input.items });
      if (selection !== q.selectionHash) {
        throw Errors.conflict('QUOTE_MISMATCH', 'The selection differs from the accepted quote; request a new quote for this selection');
      }
      this.assertQuoteRow(quote, q, terms.priceMinor, plan.deliveryMinor);
      this.assertBoxRules(q, terms.rules, v);

      // 3. Commitments in stable lock order. Any shortage throws and rolls the whole box back.
      await this.reserveCapacity(v);
      await this.reserveProducts(v.id, q.lines);
      await this.reserveFunding(v.id, q);

      // 4. The payer-bound BOX checkout, its lines and the physical stock holds.
      const checkoutId = randomUUID();
      const holdUntil = Math.min(
        Date.now() + this.config.env.INVENTORY_HOLD_SECONDS * 1000,
        new Date(v.purchase_cutoff_at ?? v.ends_at).getTime(),
      );
      const holdExpiresAt = new Date(holdUntil);
      const lines = await this.lineSnapshots(v.id, q);
      const money: MoneySummary = {
        currency: 'AED',
        subtotalMinor: lines.reduce((s, l) => s + l.unitPriceMinor * l.quantity, 0),
        discountMinor: lines.reduce((s, l) => s + l.discountMinor, 0),
        deliveryMinor: q.money.deliveryMinor,
        feeMinor: q.money.feeMinor,
        taxIncludedMinor: 0,
        totalMinor: q.money.totalMinor,
      };
      const snapshot: Omit<CheckoutSnapshot, 'business' | 'branch'> = {
        schemaVersion: 1,
        money,
        pricing: { rules: 'liwa-box/accepted-quote', version: q.version, appliedOffers: [] },
        taxPolicy: TAX_POLICY,
        allowedMethods: methods,
        request: { offerId: null, rewardGrantId: null },
        openedVersion: 1,
        holdExpiresAt: holdExpiresAt.toISOString(),
        quoteId: quote.id,
        campaign: { id: campaign.id, versionId: v.id, version: v.version, nameEn: campaign.name_en, nameAr: campaign.name_ar ?? null },
      };
      const opened = await this.db.one(
        `INSERT INTO checkouts(id, region_id, business_id, branch_id, campaign_version_id, quote_id, source, payer_user_id,
                               payer_guest_session_id, status, total_minor, snapshot, reservation_expires_at, opened_at)
         VALUES ($1,$2,NULL,NULL,$3,$4,'BOX',$5,$6,'OPEN',$7,$8,$9, now()) RETURNING *`,
        [checkoutId, campaign.region_id, v.id, quote.id, payer.userId, payer.guestSessionId, q.money.totalMinor, JSON.stringify(snapshot), holdExpiresAt],
      );
      const inserted: Array<{ id: string; businessId: string; branchId: string; variantId: string; quantity: number }> = [];
      for (const l of lines) {
        const row = await this.db.one<{ id: string }>(
          `INSERT INTO checkout_lines(checkout_id, business_id, branch_id, variant_id, campaign_product_id, quantity, unit_price_minor,
                                      discount_minor, paid_allocation_minor, tax_included_minor, snapshot, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$10, clock_timestamp()) RETURNING id`,
          [checkoutId, l.businessId, l.branchId, l.variantId, l.box.campaignProductId, l.quantity, l.unitPriceMinor, l.discountMinor, l.paidAllocationMinor, JSON.stringify(l.snapshot)],
        );
        inserted.push({ id: row.id, businessId: l.businessId, branchId: l.branchId, variantId: l.variantId, quantity: l.quantity });
      }
      for (const businessId of [...new Set(inserted.map((l) => l.businessId))].sort()) {
        await this.inventory.holdForCheckout({
          businessId,
          checkoutId,
          expiresAt: holdExpiresAt,
          lines: inserted
            .filter((l) => l.businessId === businessId)
            .map((l) => ({ checkoutLineId: l.id, branchId: l.branchId, variantId: l.variantId, quantity: l.quantity })),
        });
      }

      // 5. The reservation ledger (exactly-once release/sale) with the sealed destination for remote modes.
      const seal = (s: string | undefined) => (s ? this.crypto.encrypt(s) : null);
      await this.db.exec(
        `INSERT INTO box_reservations(checkout_id, campaign_version_id, quote_id, fulfillment_mode, address_encrypted, contact_encrypted, subsidy_minor)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [checkoutId, v.id, quote.id, plan.mode, plan.mode === 'HUB_PICKUP' ? null : seal(input.address), seal(input.contactPhone), q.funding.subsidyMinor],
      );
      for (const f of q.funding.commitments) {
        await this.db.exec(`INSERT INTO box_reservation_funding(checkout_id, campaign_funding_id, amount_minor) VALUES ($1,$2,$3)`, [
          checkoutId,
          f.campaignFundingId,
          f.amountMinor,
        ]);
      }
      await this.outbox.publish({
        type: 'checkout.opened',
        aggregateType: 'checkout',
        aggregateId: checkoutId,
        aggregateVersion: opened.version,
        payload: { checkoutId, businessId: null, branchId: null, campaignId: campaign.id, campaignVersionId: v.id, source: 'BOX' },
      });
      return { checkout: await this.checkouts.toDto(opened, actor), quoteId: quote.id, paymentRequired: true };
    });
  }

  // =========================================================================================== CheckoutSourceHandler

  /**
   * Expiry/cancellation of a BOX checkout (called under the checkout lock, before stock is released): returns the
   * box capacity, the campaign product reservations and the reserved sponsor funding, and destroys the sealed
   * destination. Exactly once: a reservation that is no longer HELD is left untouched.
   */
  async release(c: Row, outcome: 'EXPIRED' | 'CANCELLED'): Promise<void> {
    const r = await this.db.maybeOne(`SELECT * FROM box_reservations WHERE checkout_id = $1 FOR UPDATE`, [c.id]);
    if (!r || r.status !== 'HELD') return;
    await this.moveCommitments(r, 'RELEASE');
    await this.db.exec(
      `UPDATE box_reservations SET status = 'RELEASED', release_reason = $2, released_at = now(), address_encrypted = NULL,
              contact_encrypted = NULL, updated_at = now()
        WHERE checkout_id = $1`,
      [c.id, outcome],
    );
  }

  /** Finalization step before stock is consumed: the reservation must still be HELD; commitments locked in order. */
  async lockForSale(c: Row): Promise<void> {
    const r = await this.db.maybeOne(`SELECT * FROM box_reservations WHERE checkout_id = $1 FOR UPDATE`, [c.id]);
    if (!r || r.status !== 'HELD') throw Errors.conflict('RESERVATION_RELEASED', 'The box reservation was released');
    await this.db.query(`SELECT id FROM campaign_capacity WHERE campaign_version_id = $1 FOR UPDATE`, [r.campaign_version_id]);
    await this.db.query(
      `SELECT id FROM campaign_products WHERE id IN (SELECT campaign_product_id FROM checkout_lines WHERE checkout_id = $1) ORDER BY id FOR UPDATE`,
      [c.id],
    );
    await this.db.query(
      `SELECT id FROM campaign_funding WHERE id IN (SELECT campaign_funding_id FROM box_reservation_funding WHERE checkout_id = $1) ORDER BY id FOR UPDATE`,
      [c.id],
    );
  }

  /**
   * Successful payment of a BOX checkout (inside the finalization commit; checkout PAID, attempt applied, stock
   * consumed): converts the reservation to sold exactly once, creates ONE order group (parent: buyer totals and the
   * declared fulfillment) and ONE child order per merchant (channel BOX, only its lines, its buyer allocation, its
   * agreed payout snapshot), and publishes `box.order_group.paid` for settlement (BE-032). It does not write
   * settlement allocations.
   */
  async createOrders(input: { checkout: Row; attempt: Row }): Promise<CreatedOrder[]> {
    const c = input.checkout;
    const attempt = input.attempt;
    const r = await this.db.maybeOne(`SELECT * FROM box_reservations WHERE checkout_id = $1 FOR UPDATE`, [c.id]);
    if (!r || r.status !== 'HELD') throw new Error(`Box reservation of checkout ${c.id} is not held`);
    const v = await this.db.one(`SELECT * FROM campaign_versions WHERE id = $1`, [r.campaign_version_id]);
    const campaign = await this.db.one(`SELECT id, region_id, name_en, name_ar FROM campaigns WHERE id = $1`, [v.campaign_id]);
    const plan = termsFromRow(v).fulfillmentPlan;
    if (!plan) throw new Error(`Campaign version ${v.id} has no fulfillment plan`);
    const snap = snapshotOf(c);
    const money = snap.money;
    const lines = await this.checkouts.linesOf(c.id);
    const funding = await this.db.query(`SELECT * FROM box_reservation_funding WHERE checkout_id = $1 ORDER BY campaign_funding_id`, [c.id]);

    await this.moveCommitments(r, 'SELL');

    const merchandise = lines.reduce((s, l) => s + Number(l.paid_allocation_minor), 0);
    const fulfillmentSnapshot: GroupFulfillmentSnapshot = {
      schemaVersion: 1,
      mode: r.fulfillment_mode,
      operatorName: plan.operatorName,
      customerInstructions: plan.customerInstructions,
      coverage: plan.coverage,
      deliveryMinor: plan.deliveryMinor,
      isSimulated: true,
      campaign: { id: campaign.id, versionId: v.id, version: v.version, termsHash: v.terms_hash ?? null, nameEn: campaign.name_en, nameAr: campaign.name_ar ?? null },
      money,
    };
    let group: Row | null = null;
    for (let i = 0; i < 5 && !group; i++) {
      group = await this.db.maybeOne(
        `INSERT INTO order_groups(checkout_id, campaign_version_id, campaign_id, region_id, quote_id, payment_attempt_id, customer_user_id,
                                  guest_session_id, merchandise_minor, delivery_minor, fee_minor, subsidy_minor, total_minor,
                                  fulfillment_snapshot, reference)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         ON CONFLICT (reference) DO NOTHING RETURNING *`,
        [
          c.id,
          v.id,
          campaign.id,
          campaign.region_id,
          c.quote_id,
          attempt.id,
          c.payer_user_id ?? null,
          c.payer_user_id ? null : (c.payer_guest_session_id ?? null),
          merchandise,
          money.deliveryMinor,
          money.feeMinor,
          Number(r.subsidy_minor),
          c.total_minor,
          JSON.stringify(fulfillmentSnapshot),
          newGroupReference(),
        ],
      );
    }
    if (!group) throw new Error('Could not allocate a unique order group reference');
    // The parent fulfillment receives the sealed destination; the reservation keeps none (CHECK on box_reservations).
    await this.db.exec(
      `INSERT INTO fulfillments(order_group_id, mode, status, address_encrypted, contact_encrypted, evidence)
       VALUES ($1,$2,'PENDING',$3,$4,$5)`,
      [group.id, r.fulfillment_mode, r.address_encrypted, r.contact_encrypted, JSON.stringify({ isSimulated: true })],
    );
    await this.db.exec(
      `UPDATE box_reservations SET status = 'SOLD', sold_at = now(), order_group_id = $2, address_encrypted = NULL, contact_encrypted = NULL,
              updated_at = now()
        WHERE checkout_id = $1`,
      [c.id, group.id],
    );

    // One child order per merchant, in business-id order.
    const businesses = [...new Set(lines.map((l) => l.business_id as string))].sort();
    const names = new Map(
      (await this.db.query(`SELECT id, name_en, name_ar FROM businesses WHERE id = ANY($1::uuid[])`, [businesses])).map((b) => [b.id as string, b]),
    );
    const branchNames = new Map(
      (await this.db.query(`SELECT id, name FROM branches WHERE id = ANY($1::uuid[])`, [[...new Set(lines.map((l) => l.branch_id as string))]])).map((b) => [
        b.id as string,
        b.name as string,
      ]),
    );
    const b64 = (blob: Buffer | null) => (blob ? Buffer.from(blob).toString('base64') : null);
    const split = r.fulfillment_mode === 'SPLIT_SHIPPING';
    const created: CreatedOrder[] = [];
    const children: Array<Record<string, unknown>> = [];
    for (const businessId of businesses) {
      const own = lines.filter((l) => l.business_id === businessId);
      const boxLines = own.map((l) => ({ row: l, terms: (l.snapshot as BoxLineSnapshot).box }));
      const childMerch = own.reduce((s, l) => s + Number(l.paid_allocation_minor), 0);
      const terms: BoxChildTermsSnapshot = {
        campaignId: campaign.id,
        campaignVersionId: v.id,
        version: v.version,
        termsHash: v.terms_hash ?? null,
        orderGroupId: group.id,
        fulfillmentMode: r.fulfillment_mode,
        payoutTotalMinor: boxLines.reduce((s, l) => s + l.terms.payoutMinor, 0),
        lines: boxLines.map(({ row, terms: t }) => ({
          checkoutLineId: row.id,
          campaignProductId: t.campaignProductId,
          variantId: row.variant_id,
          quantity: row.quantity,
          referencePriceMinor: t.referencePriceMinor,
          payoutPerUnitMinor: t.payoutPerUnitMinor,
          payoutMinor: t.payoutMinor,
          paidAllocationMinor: Number(row.paid_allocation_minor),
        })),
        isSimulated: true,
      };
      const biz = names.get(businessId);
      const branchId = own[0].branch_id as string;
      const order = await this.orders.createForPaidSale({
        checkoutId: c.id,
        regionId: c.region_id,
        businessId,
        branchId,
        channel: 'BOX',
        customerUserId: c.payer_user_id ?? null,
        guestSessionId: c.payer_user_id ? null : (c.payer_guest_session_id ?? null),
        payment: {
          attemptId: attempt.id,
          method: attempt.method,
          assurance: attempt.assurance,
          amountMinor: attempt.amount_minor,
          isSimulated: attempt.is_simulated,
          providerReference: attempt.provider_reference ?? null,
          terminalReference: null,
          tenderedMinor: null,
        },
        lines: boxLines.map(({ row, terms: t }) => ({
          checkoutLineId: row.id,
          variantId: row.variant_id,
          quantity: row.quantity,
          paidAllocationMinor: Number(row.paid_allocation_minor),
          taxIncludedMinor: Number(row.tax_included_minor),
          snapshot: row.snapshot as SaleLineSnapshot,
          merchantPayoutMinor: t.payoutMinor,
        })),
        money: {
          currency: 'AED',
          subtotalMinor: own.reduce((s, l) => s + Number(l.unit_price_minor) * l.quantity, 0),
          discountMinor: own.reduce((s, l) => s + Number(l.discount_minor), 0),
          deliveryMinor: 0,
          feeMinor: 0,
          taxIncludedMinor: 0,
          totalMinor: childMerch,
        },
        seller: {
          businessId,
          nameEn: biz?.name_en ?? 'Merchant',
          nameAr: biz?.name_ar ?? null,
          branchId,
          branchName: branchNames.get(branchId) ?? '',
        },
        taxLabel: snap.taxPolicy?.label ?? TAX_POLICY.label,
        appliedOffers: [],
        handover: null,
        // Split shipping: the merchant ships directly and needs the destination; consolidated modes never get it.
        fulfillment: split ? { mode: 'MERCHANT_DELIVERY', addressCiphertext: b64(r.address_encrypted), contactCiphertext: b64(r.contact_encrypted) } : null,
        box: { orderGroupId: group.id, terms },
      });
      created.push(order);
      children.push({
        orderId: order.orderId,
        businessId,
        branchId,
        merchandiseMinor: childMerch,
        payoutTotalMinor: terms.payoutTotalMinor,
        lines: terms.lines,
      });
    }

    await this.outbox.publish({
      type: 'box.order_group.paid',
      aggregateType: 'order_group',
      aggregateId: group.id,
      payload: {
        orderGroupId: group.id,
        reference: group.reference,
        checkoutId: c.id,
        paymentAttemptId: attempt.id,
        campaignId: campaign.id,
        campaignVersionId: v.id,
        campaignVersion: v.version,
        regionId: campaign.region_id,
        customerUserId: c.payer_user_id ?? null,
        fulfillmentMode: r.fulfillment_mode,
        totalMinor: Number(c.total_minor),
        merchandiseMinor: merchandise,
        deliveryMinor: money.deliveryMinor,
        feeMinor: money.feeMinor,
        subsidyMinor: Number(r.subsidy_minor),
        funding: funding.map((f) => ({ campaignFundingId: f.campaign_funding_id, amountMinor: Number(f.amount_minor) })),
        children,
        assurance: attempt.assurance,
        isSimulated: true,
      },
    });
    return created;
  }

  // =========================================================================================== internals

  /** Campaign (share-locked) and the version it serves; 404 unknown/non-box, 422 when not purchasable now. */
  private async lockServedVersion(campaignId: string): Promise<{ campaign: Row; version: Row }> {
    const campaign = await this.db.maybeOne(`SELECT * FROM campaigns WHERE id = $1 AND kind = 'BOX' FOR SHARE`, [campaignId]);
    if (!campaign) throw Errors.notFound('Campaign not found');
    const v = campaign.published_version_id
      ? await this.db.maybeOne(`SELECT * FROM campaign_versions WHERE id = $1 AND published_at IS NOT NULL`, [campaign.published_version_id])
      : null;
    if (campaign.status !== 'PUBLISHED' || !v) {
      throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'This campaign is not accepting box orders', [{ status: campaign.status }]);
    }
    const now = Date.now();
    if (new Date(v.starts_at).getTime() > now) throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'This campaign has not started yet', [{ reason: 'NOT_STARTED' }]);
    if (new Date(v.ends_at).getTime() <= now) throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'This campaign has ended', [{ reason: 'ENDED' }]);
    if (v.purchase_cutoff_at && new Date(v.purchase_cutoff_at).getTime() <= now) {
      throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'The purchase cutoff of this campaign has passed', [{ reason: 'PURCHASE_CUTOFF' }]);
    }
    return { campaign, version: v };
  }

  /** The quote row's money columns must be exactly the snapshot's (BE-030 seam) and the version's fixed price. */
  private assertQuoteRow(quote: Row, q: BoxQuoteSnapshot, priceMinor: number, deliveryMinor: number): void {
    const consistent =
      Number(quote.subtotal_minor) - Number(quote.discount_minor) === q.money.merchandiseMinor &&
      Number(quote.delivery_minor) === q.money.deliveryMinor &&
      Number(quote.fee_minor) === q.money.feeMinor &&
      Number(quote.total_minor) === q.money.totalMinor &&
      Number(quote.tax_included_minor) === 0;
    if (!consistent) throw Errors.unprocessable('QUOTE_INVALID', 'This quote cannot be reserved; request a new box quote');
    if (q.money.merchandiseMinor !== priceMinor || q.money.deliveryMinor !== deliveryMinor) {
      throw Errors.conflict('QUOTE_STALE', 'The box price changed since this quote; request a new quote');
    }
    if (q.money.merchandiseMinor <= 0 || q.money.totalMinor <= 0) {
      throw Errors.unprocessable('ZERO_TOTAL_USE_REDEMPTION', 'A zero-value box cannot use checkout payment');
    }
  }

  /** Exact item count, per-SKU cap and distinct-shop bounds of the published rules (defense in depth over BE-030). */
  private assertBoxRules(q: BoxQuoteSnapshot, rules: NonNullable<ReturnType<typeof termsFromRow>['rules']>, v: Row): void {
    const count = q.lines.reduce((s, l) => s + l.quantity, 0);
    const shops = new Set(q.lines.map((l) => l.businessId)).size;
    const issues: Array<Record<string, unknown>> = [];
    const itemCount = Number(v.item_count ?? rules.itemCount);
    if (count !== itemCount) issues.push({ field: 'items', code: 'ITEM_COUNT', selected: count, required: itemCount });
    if (shops < rules.minimumDistinctBusinesses || shops > rules.maximumDistinctBusinesses) {
      issues.push({ field: 'items', code: 'DISTINCT_BUSINESSES', selected: shops, minimum: rules.minimumDistinctBusinesses, maximum: rules.maximumDistinctBusinesses });
    }
    for (const l of q.lines) {
      if (l.quantity > rules.maximumPerSku) issues.push({ field: 'items', code: 'MAXIMUM_PER_SKU', campaignProductId: l.campaignProductId, maximum: rules.maximumPerSku });
    }
    if (issues.length) throw Errors.unprocessable('BOX_SELECTION_INVALID', 'This selection does not meet the box rules', issues);
  }

  private async reserveCapacity(v: Row): Promise<void> {
    const maxBoxes = Number(v.max_boxes ?? termsFromRow(v).rules?.maxBoxes ?? 0);
    const row = await this.db.maybeOne(
      `UPDATE campaign_capacity SET reserved_boxes = reserved_boxes + 1, updated_at = now()
        WHERE campaign_version_id = $1 AND reserved_boxes + sold_boxes < $2 RETURNING id`,
      [v.id, maxBoxes],
    );
    if (row) return;
    const exists = await this.db.maybeOne(`SELECT id FROM campaign_capacity WHERE campaign_version_id = $1`, [v.id]);
    if (!exists) throw Errors.unprocessable('CAMPAIGN_UNAVAILABLE', 'This campaign is not accepting box orders');
    throw Errors.conflict('CAMPAIGN_SOLD_OUT', 'All boxes of this campaign are reserved or sold');
  }

  /** Locks the selected campaign products (id order) and reserves each quantity within its allocation. */
  private async reserveProducts(versionId: string, lines: BoxQuoteLine[]): Promise<void> {
    const ids = lines.map((l) => l.campaignProductId).sort();
    const rows = await this.db.query(
      `SELECT cp.*, p.status AS participation_status, p.campaign_version_id
         FROM campaign_products cp JOIN campaign_participations p ON p.id = cp.participation_id
        WHERE cp.id = ANY($1::uuid[]) ORDER BY cp.id FOR UPDATE OF cp`,
      [ids],
    );
    const found = new Map(rows.map((r) => [r.id as string, r]));
    const invalid: Array<Record<string, unknown>> = [];
    const stale: string[] = [];
    const short: Array<Record<string, unknown>> = [];
    for (const l of lines) {
      const p = found.get(l.campaignProductId);
      if (!p || p.campaign_version_id !== versionId) {
        invalid.push({ field: 'items', campaignProductId: l.campaignProductId, code: 'NOT_IN_CAMPAIGN' });
        continue;
      }
      if (!p.active || p.participation_status !== 'ACCEPTED') {
        invalid.push({ field: 'items', campaignProductId: l.campaignProductId, code: 'UNAVAILABLE' });
        continue;
      }
      if (l.quantity > Number(p.max_per_box)) {
        invalid.push({ field: 'items', campaignProductId: l.campaignProductId, code: 'MAX_PER_BOX', maximum: Number(p.max_per_box) });
        continue;
      }
      if (
        p.business_id !== l.businessId ||
        p.branch_id !== l.branchId ||
        p.variant_id !== l.variantId ||
        Number(p.payout_per_unit_minor) !== l.payoutPerUnitMinor ||
        Number(p.reference_price_minor) !== l.referencePriceMinor
      ) {
        stale.push(l.campaignProductId);
        continue;
      }
      const available = Number(p.allocated_quantity) - Number(p.reserved_quantity) - Number(p.sold_quantity);
      if (available < l.quantity) short.push({ campaignProductId: l.campaignProductId, available: Math.max(0, available) });
    }
    if (invalid.length) throw Errors.unprocessable('BOX_SELECTION_INVALID', 'Some selected items are not available in this box', invalid);
    if (stale.length) throw Errors.conflict('QUOTE_STALE', 'The campaign terms changed since this quote; request a new quote', stale.map((id) => ({ campaignProductId: id })));
    if (short.length) throw Errors.conflict('STOCK_CHANGED', 'Some selected items are no longer available for this box', short);
    for (const l of [...lines].sort(byIdOf)) {
      await this.db.exec(`UPDATE campaign_products SET reserved_quantity = reserved_quantity + $2, updated_at = now() WHERE id = $1`, [
        l.campaignProductId,
        l.quantity,
      ]);
    }
  }

  /** Reserves the quoted subsidy on each sponsor commitment (id order), never beyond what was committed. */
  private async reserveFunding(versionId: string, q: BoxQuoteSnapshot): Promise<void> {
    for (const f of [...q.funding.commitments].sort(byId((x: { campaignFundingId: string }) => x.campaignFundingId))) {
      const row = await this.db.maybeOne(
        `UPDATE campaign_funding SET reserved_minor = reserved_minor + $3, updated_at = now()
          WHERE id = $1 AND campaign_version_id = $2 AND reserved_minor + consumed_minor + $3 <= committed_minor RETURNING id`,
        [f.campaignFundingId, versionId, f.amountMinor],
      );
      if (!row) {
        throw Errors.conflict('FUNDING_EXHAUSTED', 'The sponsor funding for this box is no longer available; request a new quote', [
          { campaignFundingId: f.campaignFundingId },
        ]);
      }
    }
  }

  /**
   * Frozen sale lines for the box: catalog identity of each variant (still sellable), the buyer allocation and the
   * merchant payout snapshot. Lines keep the quote order.
   */
  private async lineSnapshots(versionId: string, q: BoxQuoteSnapshot) {
    const variants = new Map<string, SellableVariant>();
    for (const businessId of [...new Set(q.lines.map((l) => l.businessId))]) {
      const ids = q.lines.filter((l) => l.businessId === businessId).map((l) => l.variantId);
      for (const v of await this.products.getSellableVariants(businessId, ids)) variants.set(v.variantId, v);
    }
    const unavailable = q.lines.filter((l) => {
      const v = variants.get(l.variantId);
      return !v || !v.active || v.productStatus !== 'ACTIVE';
    });
    if (unavailable.length) {
      throw Errors.unprocessable(
        'BOX_SELECTION_INVALID',
        'Some selected items are not available in this box',
        unavailable.map((l) => ({ field: 'items', campaignProductId: l.campaignProductId, code: 'NOT_SELLABLE' })),
      );
    }
    return q.lines.map((l) => {
      const v = variants.get(l.variantId)!;
      const pricing = boxLinePricing(l);
      const snapshot: BoxLineSnapshot = {
        schemaVersion: 1,
        variantId: v.variantId,
        productId: v.productId,
        sku: v.sku,
        label: v.label,
        productNameEn: v.productNameEn,
        productNameAr: v.productNameAr,
        unit: v.unit,
        taxCode: v.taxCode,
        variantVersion: v.variantVersion,
        quantity: l.quantity,
        unitPriceMinor: pricing.unitPriceMinor,
        discountMinor: pricing.discountMinor,
        paidAllocationMinor: l.paidAllocationMinor,
        taxIncludedMinor: 0,
        appliedOffer: null,
        box: {
          campaignProductId: l.campaignProductId,
          campaignVersionId: versionId,
          referencePriceMinor: l.referencePriceMinor,
          payoutPerUnitMinor: l.payoutPerUnitMinor,
          payoutMinor: l.payoutPerUnitMinor * l.quantity,
        },
      };
      return { ...l, ...pricing, box: snapshot.box, snapshot };
    });
  }

  /**
   * Moves the box's commitments out of "reserved" exactly once, in the reservation lock order (capacity → products by
   * id → funding by id): RELEASE returns them; SELL converts them to sold/consumed. The caller holds the reservation
   * row lock and changes its status in the same transaction.
   */
  private async moveCommitments(r: Row, how: 'RELEASE' | 'SELL'): Promise<void> {
    const sold = how === 'SELL' ? 1 : 0;
    await this.expectOne(
      `UPDATE campaign_capacity SET reserved_boxes = reserved_boxes - 1, sold_boxes = sold_boxes + $2, updated_at = now()
        WHERE campaign_version_id = $1 AND reserved_boxes >= 1`,
      [r.campaign_version_id, sold],
    );
    const products = await this.db.query<{ campaign_product_id: string; quantity: number }>(
      `SELECT campaign_product_id, sum(quantity)::int AS quantity FROM checkout_lines
        WHERE checkout_id = $1 AND campaign_product_id IS NOT NULL GROUP BY campaign_product_id ORDER BY campaign_product_id`,
      [r.checkout_id],
    );
    for (const p of products) {
      await this.expectOne(
        `UPDATE campaign_products SET reserved_quantity = reserved_quantity - $2, sold_quantity = sold_quantity + $3, updated_at = now()
          WHERE id = $1 AND reserved_quantity >= $2`,
        [p.campaign_product_id, p.quantity, sold * p.quantity],
      );
    }
    const funding = await this.db.query<{ campaign_funding_id: string; amount_minor: number }>(
      `SELECT campaign_funding_id, amount_minor FROM box_reservation_funding WHERE checkout_id = $1 ORDER BY campaign_funding_id`,
      [r.checkout_id],
    );
    for (const f of funding) {
      await this.expectOne(
        `UPDATE campaign_funding SET reserved_minor = reserved_minor - $2, consumed_minor = consumed_minor + $3, updated_at = now()
          WHERE id = $1 AND reserved_minor >= $2`,
        [f.campaign_funding_id, Number(f.amount_minor), sold * Number(f.amount_minor)],
      );
    }
  }

  private async expectOne(sql: string, params: unknown[]): Promise<void> {
    const res = await this.db.exec(sql, params);
    if (res.rowCount !== 1) throw new DomainError(500, 'INTERNAL_ERROR', 'Box reservation counters are inconsistent');
  }
}

const byIdOf = byId((l: BoxQuoteLine) => l.campaignProductId);
