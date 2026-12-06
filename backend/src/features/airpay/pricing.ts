import { Injectable } from '@nestjs/common';
import { Errors } from '../../core/http/errors';
import { AppliedOfferSnapshot, MAX_MINOR, MoneySummary, SaleLineSnapshot } from '../orders/sale-snapshot';
import { ProductsService } from '../products/products.service';

export interface QuoteLineInput {
  variantId: string;
  quantity: number;
}

/** One priced line handed to the pricing rules (list price only; rules return adjustments). */
export interface PricingLine {
  index: number;
  variantId: string;
  productId: string;
  quantity: number;
  unitPriceMinor: number;
  lineSubtotalMinor: number;
}

export interface PricingContext {
  businessId: string;
  branchId: string;
  channel: 'IN_STORE' | 'ONLINE';
  offerId?: string;
  rewardGrantId?: string;
  payer?: { userId: string | null; guestSessionId: string | null };
  lines: PricingLine[];
}

/** Reservation of promotion capacity for an opening checkout (runs inside the open transaction, after stock holds). */
export interface PricingReservation {
  checkoutId: string;
  businessId: string;
  channel: 'IN_STORE' | 'ONLINE';
  /** Known payer (online intents); null when a merchant opens an in-store sale before any claim. */
  payer: { userId: string | null; guestSessionId: string | null } | null;
  appliedOffers: AppliedOfferSnapshot[];
  /** Capacity is held no longer than the stock reservation. */
  expiresAt: Date;
}

export interface PricingAdjustments {
  /** At most one economic promotion per line (BR-015); the engine rejects discounts above the line subtotal. */
  lineDiscounts: Array<{ index: number; discountMinor: number; offer: AppliedOfferSnapshot }>;
  deliveryMinor?: number;
  feeMinor?: number;
}

/**
 * Hook where the offers evaluator (BE-022) and reward redemption plug into checkout quoting. Implementations
 * check eligibility at quote/reservation time and return snapshot-able adjustments; they never read client prices.
 * Throw `Errors.unprocessable('INELIGIBLE', …)` when a requested offer/reward cannot apply. To plug one in, bind
 * `CheckoutPricingRules` to the new implementation in airpay.module.ts (`{ provide: CheckoutPricingRules, useClass }`).
 */
export abstract class CheckoutPricingRules {
  abstract readonly name: string;
  abstract readonly version: number;
  abstract evaluate(ctx: PricingContext): Promise<PricingAdjustments>;

  /**
   * Atomically reserves promotion capacity (caps) for the offers frozen into an opening checkout. Called inside the
   * open transaction after stock is held; throwing rejects the open. Default: nothing to reserve.
   */
  async reserve(_reservation: PricingReservation): Promise<void> {}

  /**
   * Re-checks payer-bound promotion limits when a payer binds to an OPEN checkout (claim), inside the claim
   * transaction; throwing rejects the claim. Default: nothing to check.
   */
  async bindPayer(_binding: { checkoutId: string; payer: { userId: string | null; guestSessionId: string | null } }): Promise<void> {}
}

/** Default rules: list prices, no promotions. Requests naming an offer or reward are rejected honestly. */
@Injectable()
export class NoOffersPricingRules extends CheckoutPricingRules {
  readonly name = 'list-price';
  readonly version = 1;

  async evaluate(ctx: PricingContext): Promise<PricingAdjustments> {
    if (ctx.offerId) {
      throw Errors.unprocessable('INELIGIBLE', 'This offer cannot be applied to the sale', [{ field: 'offerId', reason: 'OFFERS_NOT_AVAILABLE' }]);
    }
    if (ctx.rewardGrantId) {
      throw Errors.unprocessable('INELIGIBLE', 'This reward cannot be applied to the sale', [
        { field: 'rewardGrantId', reason: 'REWARDS_NOT_AVAILABLE' },
      ]);
    }
    return { lineDiscounts: [] };
  }
}

/** Tax treatment is OPEN-LIVE D-007: no merchant tax setting exists, so nothing is inferred or broken out. */
export const TAX_POLICY = { kind: 'NOT_CONFIGURED' as const, label: 'Tax treatment not configured (demo)' };

export interface Quote {
  lines: SaleLineSnapshot[];
  money: MoneySummary;
  pricing: { rules: string; version: number; appliedOffers: AppliedOfferSnapshot[] };
  taxPolicy: typeof TAX_POLICY;
}

/**
 * Server-authoritative quote engine (BE-010, BR-005). Prices come only from the catalog (ProductsService
 * .getSellableVariants), quantities are bounded integers, arithmetic is integer fils with an explicit safe range,
 * and the invariant total = subtotal - discount + delivery + fee holds by construction (11-DATABASE-DESIGN §5).
 */
@Injectable()
export class QuoteEngine {
  constructor(
    private readonly products: ProductsService,
    private readonly rules: CheckoutPricingRules,
  ) {}

  async quote(input: {
    businessId: string;
    branchId: string;
    channel: 'IN_STORE' | 'ONLINE';
    lines: QuoteLineInput[];
    offerId?: string;
    rewardGrantId?: string;
    payer?: { userId: string | null; guestSessionId: string | null };
    /** Server-computed delivery charge of the chosen fulfillment (online orders); never a client value. */
    deliveryMinor?: number;
  }): Promise<Quote> {
    const seen = new Set<string>();
    for (const l of input.lines) {
      if (seen.has(l.variantId)) {
        throw Errors.validation('Each variant may appear only once; combine quantities into one line', [
          { field: 'lines', code: 'duplicate_variant', variantId: l.variantId },
        ]);
      }
      seen.add(l.variantId);
    }
    const variants = new Map((await this.products.getSellableVariants(input.businessId, [...seen])).map((v) => [v.variantId, v]));
    const unavailable = input.lines
      .map((l) => {
        const v = variants.get(l.variantId);
        if (!v) return { variantId: l.variantId, reason: 'NOT_FOUND' };
        if (!v.active || v.productStatus !== 'ACTIVE') return { variantId: l.variantId, reason: 'NOT_SELLABLE' };
        return null;
      })
      .filter((x): x is { variantId: string; reason: string } => !!x);
    if (unavailable.length) throw Errors.unprocessable('VARIANT_UNAVAILABLE', 'Some items cannot be sold right now', unavailable);

    const pricingLines: PricingLine[] = input.lines.map((l, index) => {
      const v = variants.get(l.variantId)!;
      const subtotal = BigInt(v.unitPriceMinor) * BigInt(l.quantity);
      if (subtotal > BigInt(MAX_MINOR)) throw Errors.unprocessable('AMOUNT_OUT_OF_RANGE', 'The sale amount exceeds the supported range');
      return { index, variantId: l.variantId, productId: v.productId, quantity: l.quantity, unitPriceMinor: v.unitPriceMinor, lineSubtotalMinor: Number(subtotal) };
    });
    const adjustments = await this.rules.evaluate({
      businessId: input.businessId,
      branchId: input.branchId,
      channel: input.channel,
      offerId: input.offerId,
      rewardGrantId: input.rewardGrantId,
      payer: input.payer,
      lines: pricingLines,
    });
    const discounts = new Map<number, { discountMinor: number; offer: AppliedOfferSnapshot }>();
    for (const d of adjustments.lineDiscounts) {
      const line = pricingLines[d.index];
      if (!line || discounts.has(d.index) || !Number.isSafeInteger(d.discountMinor) || d.discountMinor < 0 || d.discountMinor > line.lineSubtotalMinor) {
        throw new Error(`Pricing rules ${this.rules.name} returned an invalid line discount`);
      }
      discounts.set(d.index, d);
    }
    const delivery = (adjustments.deliveryMinor ?? 0) + (input.deliveryMinor ?? 0);
    const fee = adjustments.feeMinor ?? 0;
    if (![delivery, fee].every((x) => Number.isSafeInteger(x) && x >= 0 && x <= MAX_MINOR)) {
      throw new Error(`Pricing rules ${this.rules.name} returned an invalid delivery/fee`);
    }

    const lines: SaleLineSnapshot[] = pricingLines.map((p) => {
      const v = variants.get(p.variantId)!;
      const d = discounts.get(p.index);
      const discount = d?.discountMinor ?? 0;
      return {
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
        quantity: p.quantity,
        unitPriceMinor: p.unitPriceMinor,
        discountMinor: discount,
        paidAllocationMinor: p.lineSubtotalMinor - discount,
        taxIncludedMinor: 0,
        appliedOffer: d?.offer ?? null,
      };
    });
    const subtotal = pricingLines.reduce((s, l) => s + l.lineSubtotalMinor, 0);
    const discount = lines.reduce((s, l) => s + l.discountMinor, 0);
    const total = subtotal - discount + delivery + fee;
    if (subtotal > MAX_MINOR || total > MAX_MINOR) throw Errors.unprocessable('AMOUNT_OUT_OF_RANGE', 'The sale amount exceeds the supported range');
    return {
      lines,
      money: { currency: 'AED', subtotalMinor: subtotal, discountMinor: discount, deliveryMinor: delivery, feeMinor: fee, taxIncludedMinor: 0, totalMinor: total },
      pricing: { rules: this.rules.name, version: this.rules.version, appliedOffers: [...discounts.values()].map((d) => d.offer) },
      taxPolicy: TAX_POLICY,
    };
  }
}
