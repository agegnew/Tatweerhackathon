import { z } from 'zod';
import { canonicalJson, sha256Hex } from '../campaigns/campaign-terms';

/**
 * BE-030 → BE-031 seam: the accepted box quote (`quoteBox` writes it, `prepareBoxOrder` reserves it).
 *
 * For BE-030 (box economics, `features/box-economics/`): `quoteBox` persists every quote it returns as ONE `quotes`
 * row and this snapshot in `quotes.snapshot`:
 *
 *   INSERT INTO quotes(region_id, campaign_version_id, business_id, user_id | guest_session_id,
 *                      subtotal_minor, discount_minor, delivery_minor, fee_minor, tax_included_minor, total_minor,
 *                      snapshot, expires_at)
 *   VALUES (<campaign region>, <published version id>, NULL, <bound payer: user OR guest session>,
 *           money.merchandiseMinor, 0, money.deliveryMinor, money.feeMinor, 0, money.totalMinor,
 *           <BoxQuoteSnapshot JSON>, <now + quote TTL>)
 *
 * The returned BoxQuote.quoteId is that row id; the client sends it back as `acceptedQuoteId`. `prepareBoxOrder`
 * then requires, under `SELECT … FOR UPDATE` of the quote row: same payer, not expired, not already reserved, campaign
 * PUBLISHED inside its window and before its purchase cutoff, `version` = the published version, the request
 * selection hash = `selectionHash`, and a snapshot that parses with {@link BoxQuoteSnapshotSchema} (every sum below is
 * re-checked). It re-validates allocations, per-box caps, physical stock and funding at reservation time; the quote
 * is a price/terms promise, never a reservation.
 *
 * Money is integer AED fils. Rules the snapshot must satisfy (08 §5, §9):
 *  - `lines[].paidAllocationMinor` is the BUYER allocation of the fixed box price: integer, summing exactly to
 *    `money.merchandiseMinor` (largest remainder over reference weights, stable tie-break — {@link allocateBoxMerchandise}).
 *  - `lines[].payoutPerUnitMinor` is the merchant's accepted payout (campaign_products) — NOT the buyer allocation.
 *  - `funding.commitments` = the sponsor subsidy reserved per `campaign_funding` row of the version (sum = subsidyMinor).
 *  - `selectionHash` = {@link boxSelectionHash}(version, fulfillmentMode, lines).
 *  - No separate tax is computed (airpay TAX_POLICY NOT_CONFIGURED): `tax_included_minor` is 0.
 *  - Display unit price/discount of a line (BoxQuote.lines) follow {@link boxLinePricing}.
 */
export const BOX_QUOTE_SCHEMA = 'liwa.box.quote/1';
export const BOX_SELECTION_SCHEMA = 'liwa.box.selection/1';
export const BOX_FULFILLMENT_MODES = ['HUB_PICKUP', 'HUB_DELIVERY', 'SPLIT_SHIPPING'] as const;
export type BoxFulfillmentMode = (typeof BOX_FULFILLMENT_MODES)[number];

const MAX_MINOR = 9_000_000_000_000;
const zMinor = z.number().int().min(0).max(MAX_MINOR);

export const BoxQuoteLineSchema = z.strictObject({
  campaignProductId: z.uuid(),
  businessId: z.uuid(),
  branchId: z.uuid(),
  variantId: z.uuid(),
  quantity: z.number().int().min(1).max(50),
  /** Disclosed reference price per unit (allocation weight). */
  referencePriceMinor: zMinor.min(1),
  /** Merchant's accepted payout per unit (frozen into the child order's terms). */
  payoutPerUnitMinor: zMinor,
  /** Buyer allocation of the box price for this line (refund basis). */
  paidAllocationMinor: zMinor,
});
export type BoxQuoteLine = z.infer<typeof BoxQuoteLineSchema>;

export const BoxQuoteSnapshotSchema = z
  .strictObject({
    schema: z.literal(BOX_QUOTE_SCHEMA),
    campaignId: z.uuid(),
    campaignVersionId: z.uuid(),
    version: z.number().int().min(1).max(1_000_000),
    fulfillmentMode: z.enum(BOX_FULFILLMENT_MODES),
    lines: z.array(BoxQuoteLineSchema).min(1).max(50),
    money: z.strictObject({
      /** The fixed box (goods) price. */
      merchandiseMinor: zMinor,
      deliveryMinor: zMinor,
      feeMinor: zMinor,
      totalMinor: zMinor,
    }),
    funding: z.strictObject({
      subsidyMinor: zMinor,
      commitments: z.array(z.strictObject({ campaignFundingId: z.uuid(), amountMinor: zMinor.min(1) })).max(100),
    }),
    /** Σ payoutPerUnitMinor × quantity. */
    payoutTotalMinor: zMinor,
    selectionHash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .superRefine((q, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
    const ids = q.lines.map((l) => l.campaignProductId);
    if (new Set(ids).size !== ids.length) issue(['lines'], 'Each campaign product appears once');
    const funders = q.funding.commitments.map((f) => f.campaignFundingId);
    if (new Set(funders).size !== funders.length) issue(['funding', 'commitments'], 'Each funding commitment appears once');
    const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
    if (sum(q.lines.map((l) => l.paidAllocationMinor)) !== q.money.merchandiseMinor) {
      issue(['lines'], 'Buyer allocations must sum exactly to the merchandise amount');
    }
    if (q.money.totalMinor !== q.money.merchandiseMinor + q.money.deliveryMinor + q.money.feeMinor) {
      issue(['money', 'totalMinor'], 'total = merchandise + delivery + fee');
    }
    if (sum(q.funding.commitments.map((f) => f.amountMinor)) !== q.funding.subsidyMinor) {
      issue(['funding', 'subsidyMinor'], 'Funding commitments must sum to the subsidy');
    }
    if (sum(q.lines.map((l) => l.payoutPerUnitMinor * l.quantity)) !== q.payoutTotalMinor) {
      issue(['payoutTotalMinor'], 'Payout total must equal the sum of line payouts');
    }
    const hash = boxSelectionHash({ version: q.version, fulfillmentMode: q.fulfillmentMode, items: q.lines });
    if (hash !== q.selectionHash) issue(['selectionHash'], 'Selection hash does not match the quoted lines');
  });
export type BoxQuoteSnapshot = z.infer<typeof BoxQuoteSnapshotSchema>;

/**
 * Canonical hash of a box selection: campaign version, fulfillment mode and the (campaignProductId, quantity) pairs
 * sorted by campaignProductId. The same selection always hashes the same regardless of item order; prices are not
 * part of it (they are checked against the campaign at reservation).
 */
export function boxSelectionHash(input: {
  version: number;
  fulfillmentMode: BoxFulfillmentMode;
  items: ReadonlyArray<{ campaignProductId: string; quantity: number }>;
}): string {
  const items = [...input.items]
    .map((i) => ({ campaignProductId: i.campaignProductId.toLowerCase(), quantity: i.quantity }))
    .sort((a, b) => (a.campaignProductId < b.campaignProductId ? -1 : a.campaignProductId > b.campaignProductId ? 1 : 0));
  return sha256Hex(canonicalJson({ schema: BOX_SELECTION_SCHEMA, version: input.version, fulfillmentMode: input.fulfillmentMode, items }));
}

/**
 * Deterministic buyer allocation of a fixed box price (08 §9, T-040): weights are reference price × quantity; each line
 * gets the floor of its exact share, and the remaining fils go one each to the largest fractional remainders, ties
 * broken by the stable line key (campaignProductId) ascending. The result sums exactly to `merchandiseMinor`.
 * Integer arithmetic only (BigInt), so there is no floating-point drift.
 */
export function allocateBoxMerchandise(
  merchandiseMinor: number,
  lines: ReadonlyArray<{ campaignProductId: string; referencePriceMinor: number; quantity: number }>,
): Map<string, number> {
  const out = new Map<string, number>();
  if (!lines.length) return out;
  const weights = lines.map((l) => BigInt(l.referencePriceMinor) * BigInt(l.quantity));
  const totalWeight = weights.reduce((s, w) => s + w, 0n);
  if (totalWeight <= 0n) throw new Error('Box allocation needs positive reference weights');
  const amount = BigInt(merchandiseMinor);
  const shares = lines.map((l, i) => {
    const exact = amount * weights[i];
    return { key: l.campaignProductId, base: exact / totalWeight, remainder: exact % totalWeight };
  });
  let left = amount - shares.reduce((s, x) => s + x.base, 0n);
  const order = [...shares].sort((a, b) => (a.remainder === b.remainder ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : a.remainder > b.remainder ? -1 : 1));
  for (const s of order) {
    if (left <= 0n) break;
    s.base += 1n;
    left -= 1n;
  }
  for (const s of shares) out.set(s.key, Number(s.base));
  return out;
}

/**
 * Display pricing of one box line (OpenAPI PricedLine): unit price = the disclosed reference price, raised to the
 * per-unit allocation when the buyer allocation exceeds it, so `unit × quantity − discount = paidAllocation` always
 * holds with a non-negative discount.
 */
export function boxLinePricing(line: { referencePriceMinor: number; quantity: number; paidAllocationMinor: number }): {
  unitPriceMinor: number;
  discountMinor: number;
} {
  const unit = Math.max(line.referencePriceMinor, Math.ceil(line.paidAllocationMinor / line.quantity));
  return { unitPriceMinor: unit, discountMinor: unit * line.quantity - line.paidAllocationMinor };
}
