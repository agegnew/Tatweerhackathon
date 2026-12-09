/**
 * Liwa Box economics (BE-030, 08 §5–§6, BR-035/BR-036). Pure functions only: no I/O, integer fils, deterministic.
 *
 * ONE definition of an "allowed basket" is shared by the quote validator, the worst-case solver and the tests:
 * a list of (campaignProductId, quantity ≥ 1), each eligible product listed once, where
 *   1. quantity ≤ perBoxCap = min(merchant maxPerBox, rules.maximumPerSku, allocatedQuantity);
 *   2. per variant (SKU), the units over all its campaign products (one per branch) ≤ rules.maximumPerSku;
 *   3. the selected UNITS total exactly rules.itemCount (units, not distinct names, 08 §3);
 *   4. the number of distinct businesses is within [minimumDistinctBusinesses, maximumDistinctBusinesses].
 * Remaining allocation, stock, box capacity and remaining funding are volatile: the quote checks them separately.
 *
 * Cost of one box: payouts (Σ accepted payout per unit × quantity) + the configured per-box upper bounds of the cost
 * policy (packaging, delivery, provider fee, other costs incl. any configured tax, reserve). Only the payout depends
 * on the basket, so the worst basket is the maximum-payout allowed basket, which {@link worstCaseBasket} computes
 * EXACTLY (never a heuristic that could underestimate it).
 */

export interface EconomicsRules {
  itemCount: number;
  minimumDistinctBusinesses: number;
  maximumDistinctBusinesses: number;
  maximumPerSku: number;
}

export interface BoxCatalogProduct {
  campaignProductId: string;
  businessId: string;
  variantId: string;
  /** Contractual merchant payout per unit (fils). */
  payoutPerUnitMinor: number;
  /** The merchant's accepted per-box cap. */
  maxPerBox: number;
  allocatedQuantity: number;
}

export interface BasketItem {
  campaignProductId: string;
  quantity: number;
}

export type SelectionIssue =
  | { code: 'QUANTITY'; campaignProductId: string }
  | { code: 'DUPLICATE_ITEM'; campaignProductId: string }
  | { code: 'NOT_IN_CAMPAIGN'; campaignProductId: string }
  | { code: 'MAX_PER_BOX'; campaignProductId: string; maximum: number }
  | { code: 'MAXIMUM_PER_SKU'; variantId: string; selected: number; maximum: number }
  | { code: 'ITEM_COUNT'; selected: number; required: number }
  | { code: 'DISTINCT_BUSINESSES'; selected: number; minimum: number; maximum: number };

export interface CostPolicyBounds {
  packagingUpperBoundMinor: number;
  deliveryUpperBoundMinor: number;
  providerFeeUpperBoundMinor: number;
  otherCostUpperBoundMinor: number;
  reserveMinor: number;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function assertMinor(value: number, what: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${what} must be a non-negative safe integer number of fils`);
  return value;
}

/** Most units of one campaign product a single box can hold. */
export function perBoxCap(p: Pick<BoxCatalogProduct, 'maxPerBox' | 'allocatedQuantity'>, rules: Pick<EconomicsRules, 'maximumPerSku'>): number {
  return Math.max(0, Math.min(p.maxPerBox, rules.maximumPerSku, p.allocatedQuantity));
}

/**
 * Every broken rule of a selection (empty = allowed basket). Unknown/duplicate items are reported once each and
 * still count towards the selected total, so the customer sees precise count guidance.
 */
export function selectionIssues(catalog: readonly BoxCatalogProduct[], rules: EconomicsRules, items: readonly BasketItem[]): SelectionIssue[] {
  const byId = new Map(catalog.map((p) => [p.campaignProductId, p]));
  const issues: SelectionIssue[] = [];
  const seen = new Set<string>();
  const perVariant = new Map<string, { units: number; products: number }>();
  const businesses = new Set<string>();
  let selected = 0;
  for (const item of items) {
    const id = item.campaignProductId;
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      issues.push({ code: 'QUANTITY', campaignProductId: id });
      continue;
    }
    selected += item.quantity;
    if (seen.has(id)) {
      issues.push({ code: 'DUPLICATE_ITEM', campaignProductId: id });
      continue;
    }
    seen.add(id);
    const p = byId.get(id);
    if (!p) {
      issues.push({ code: 'NOT_IN_CAMPAIGN', campaignProductId: id });
      continue;
    }
    const cap = perBoxCap(p, rules);
    if (item.quantity > cap) issues.push({ code: 'MAX_PER_BOX', campaignProductId: id, maximum: cap });
    const v = perVariant.get(p.variantId) ?? { units: 0, products: 0 };
    perVariant.set(p.variantId, { units: v.units + item.quantity, products: v.products + 1 });
    businesses.add(p.businessId);
  }
  // A single product over the SKU cap is already MAX_PER_BOX; this catches one SKU spread over several branches.
  for (const [variantId, v] of [...perVariant].sort((a, b) => cmp(a[0], b[0]))) {
    if (v.products > 1 && v.units > rules.maximumPerSku) issues.push({ code: 'MAXIMUM_PER_SKU', variantId, selected: v.units, maximum: rules.maximumPerSku });
  }
  if (selected !== rules.itemCount) issues.push({ code: 'ITEM_COUNT', selected, required: rules.itemCount });
  if (businesses.size < rules.minimumDistinctBusinesses || businesses.size > rules.maximumDistinctBusinesses) {
    issues.push({ code: 'DISTINCT_BUSINESSES', selected: businesses.size, minimum: rules.minimumDistinctBusinesses, maximum: rules.maximumDistinctBusinesses });
  }
  return issues;
}

/** Σ payout per unit × quantity of a basket (products must be in the catalog). */
export function basketPayoutMinor(catalog: readonly BoxCatalogProduct[], items: readonly BasketItem[]): number {
  const byId = new Map(catalog.map((p) => [p.campaignProductId, p]));
  let total = 0;
  for (const i of items) {
    const p = byId.get(i.campaignProductId);
    if (!p) throw new Error(`Unknown campaign product ${i.campaignProductId}`);
    total += assertMinor(p.payoutPerUnitMinor, 'payoutPerUnitMinor') * i.quantity;
  }
  return assertMinor(total, 'payout total');
}

/**
 * The maximum-payout allowed basket, or null when the rules admit no basket at all. Exact:
 *  1. Inside one business the caps are nested (product cap ⊂ its variant's SKU cap), a laminar matroid, so taking
 *     units greedily by payout (desc, tie by campaignProductId) yields the best k-unit choice for every k at once.
 *  2. Across businesses a knapsack DP over (businesses used, units) where each used business contributes ≥ 1 unit;
 *     the answer is the best state with exactly itemCount units and an allowed number of businesses.
 * Ties resolve deterministically: the fewest businesses, then the first optimum found in business-id order.
 */
export function worstCaseBasket(catalog: readonly BoxCatalogProduct[], rules: EconomicsRules): { payoutMinor: number; items: BasketItem[] } | null {
  const N = rules.itemCount;
  const maxD = Math.min(rules.maximumDistinctBusinesses, N);
  if (N < 1 || rules.minimumDistinctBusinesses > maxD) return null;

  // Per business: the greedy unit sequence (laminar caps) and its prefix sums.
  const groups = new Map<string, BoxCatalogProduct[]>();
  for (const p of catalog) {
    assertMinor(p.payoutPerUnitMinor, 'payoutPerUnitMinor');
    if (perBoxCap(p, rules) < 1) continue;
    groups.set(p.businessId, [...(groups.get(p.businessId) ?? []), p]);
  }
  const businesses = [...groups.keys()].sort(cmp).map((businessId) => {
    const products = groups.get(businessId)!.sort((a, b) => b.payoutPerUnitMinor - a.payoutPerUnitMinor || cmp(a.campaignProductId, b.campaignProductId));
    const units: BoxCatalogProduct[] = [];
    const variantUnits = new Map<string, number>();
    for (const p of products) {
      const take = Math.min(perBoxCap(p, rules), rules.maximumPerSku - (variantUnits.get(p.variantId) ?? 0), N - units.length);
      for (let i = 0; i < take; i++) units.push(p);
      variantUnits.set(p.variantId, (variantUnits.get(p.variantId) ?? 0) + Math.max(0, take));
    }
    const prefix = [0];
    for (const u of units) prefix.push(prefix[prefix.length - 1] + u.payoutPerUnitMinor);
    return { businessId, units, prefix };
  });

  // dp[d][n]: best payout with d businesses used and n units; choice[j][d][n]: units taken from business j (0 = skipped).
  const NONE = -1;
  let dp: number[][] = Array.from({ length: maxD + 1 }, () => new Array<number>(N + 1).fill(NONE));
  dp[0][0] = 0;
  const choice: number[][][] = [];
  for (const b of businesses) {
    const next = dp.map((row) => [...row]);
    const taken = Array.from({ length: maxD + 1 }, () => new Array<number>(N + 1).fill(0));
    for (let d = 0; d < maxD; d++) {
      for (let n = 0; n < N; n++) {
        if (dp[d][n] === NONE) continue;
        for (let k = 1; k <= Math.min(b.units.length, N - n); k++) {
          const value = dp[d][n] + b.prefix[k];
          if (value > next[d + 1][n + k]) {
            next[d + 1][n + k] = value;
            taken[d + 1][n + k] = k;
          }
        }
      }
    }
    choice.push(taken);
    dp = next;
  }

  let bestD = -1;
  for (let d = rules.minimumDistinctBusinesses; d <= maxD; d++) {
    if (dp[d][N] !== NONE && (bestD < 0 || dp[d][N] > dp[bestD][N])) bestD = d;
  }
  if (bestD < 0) return null;

  const quantities = new Map<string, number>();
  let d = bestD;
  let n = N;
  for (let j = businesses.length - 1; j >= 0; j--) {
    const k = choice[j][d][n];
    if (k === 0) continue;
    for (const u of businesses[j].units.slice(0, k)) quantities.set(u.campaignProductId, (quantities.get(u.campaignProductId) ?? 0) + 1);
    d -= 1;
    n -= k;
  }
  const items = [...quantities].map(([campaignProductId, quantity]) => ({ campaignProductId, quantity })).sort((a, b) => cmp(a.campaignProductId, b.campaignProductId));
  return { payoutMinor: assertMinor(dp[bestD][N], 'worst payout'), items };
}

/** Σ of the version's per-box cost upper bounds (fils). */
export function otherCostsUpperBound(policy: CostPolicyBounds): number {
  return assertMinor(
    policy.packagingUpperBoundMinor + policy.deliveryUpperBoundMinor + policy.providerFeeUpperBoundMinor + policy.otherCostUpperBoundMinor + policy.reserveMinor,
    'cost bounds',
  );
}

/** Sponsor money one box needs: max(0, payouts + other costs − what the customer pays). */
export function subsidyFor(input: { payoutTotalMinor: number; otherCostsMinor: number; revenueMinor: number }): number {
  return Math.max(0, input.payoutTotalMinor + input.otherCostsMinor - input.revenueMinor);
}

/**
 * Splits a box subsidy over sponsor commitments in campaignFundingId order (BE-031 lock order), taking what is left
 * on each. Null when the commitments cannot cover it. Amounts are ≥ 1 (empty list for a zero subsidy).
 */
export function splitSubsidy(
  subsidyMinor: number,
  funding: ReadonlyArray<{ campaignFundingId: string; remainingMinor: number }>,
): Array<{ campaignFundingId: string; amountMinor: number }> | null {
  let left = assertMinor(subsidyMinor, 'subsidy');
  const out: Array<{ campaignFundingId: string; amountMinor: number }> = [];
  for (const f of [...funding].sort((a, b) => cmp(a.campaignFundingId, b.campaignFundingId))) {
    if (left === 0) break;
    const amount = Math.min(left, Math.max(0, f.remainingMinor));
    if (amount > 0) {
      out.push({ campaignFundingId: f.campaignFundingId, amountMinor: amount });
      left -= amount;
    }
  }
  return left === 0 ? out : null;
}

/** What the economics proof reads (CampaignEconomicsInputs satisfies it structurally). */
export interface ProofInputs {
  kind: string;
  priceMinor: number | null;
  rules: (EconomicsRules & { maxBoxes: number }) | null;
  costPolicy: CostPolicyBounds | null;
  fulfillmentPlan: { deliveryMinor: number } | null;
  products: readonly BoxCatalogProduct[];
  committedFundingMinor: number;
}

export interface CampaignProof {
  valid: boolean;
  maximumMerchantPayoutMinor: number;
  otherCostsUpperBoundMinor: number;
  committedFundingMinor: number;
  /** Collected on every box: the configured goods price + the plan's delivery charge. */
  guaranteedRevenueMinor: number;
  /** Sponsor money the worst allowed box needs. */
  deficitPerBoxMinor: number;
  /** Boxes the committed funding covers in the worst case, at most maxBoxes. */
  safeBoxCap: number;
  /** Worst-case required funding per box (payout + other costs); null when it cannot be computed. */
  costUpperBoundMinor: number | null;
  worstBasket: BasketItem[] | null;
  issues: string[];
}

const fmt = (minor: number) => `${minor} fils`;

/**
 * Proof that EVERY allowed basket in EVERY box up to maxBoxes is funded (08 §5, BR-035): with the exact worst
 * per-box deficit d, the campaign is valid only if maxBoxes × d ≤ committed sponsor funding. A typical or average
 * basket is never considered. safeBoxCap = floor(committed / d) (BigInt, rounded down), capped at maxBoxes.
 */
export function proveCampaignEconomics(inputs: ProofInputs): CampaignProof {
  const committed = assertMinor(inputs.committedFundingMinor, 'committed funding');
  const proof: CampaignProof = {
    valid: false,
    maximumMerchantPayoutMinor: 0,
    otherCostsUpperBoundMinor: 0,
    committedFundingMinor: committed,
    guaranteedRevenueMinor: 0,
    deficitPerBoxMinor: 0,
    safeBoxCap: 0,
    costUpperBoundMinor: null,
    worstBasket: null,
    issues: [],
  };
  if (inputs.kind !== 'BOX') proof.issues.push(`UNSUPPORTED_KIND: only BOX campaigns have box economics (this campaign is ${inputs.kind})`);
  const missing = [
    ...(inputs.priceMinor === null || inputs.priceMinor < 1 ? ['priceMinor'] : []),
    ...(inputs.rules ? [] : ['rules']),
    ...(inputs.fulfillmentPlan ? [] : ['fulfillmentPlan']),
    ...(inputs.costPolicy ? [] : ['costPolicy']),
  ];
  if (missing.length) proof.issues.push(`TERMS_INCOMPLETE: define ${missing.join(', ')} before validating`);
  if (proof.issues.length) return proof;

  const rules = inputs.rules!;
  const otherCosts = otherCostsUpperBound(inputs.costPolicy!);
  const revenue = assertMinor(inputs.priceMinor! + inputs.fulfillmentPlan!.deliveryMinor, 'revenue');
  proof.otherCostsUpperBoundMinor = otherCosts;
  proof.guaranteedRevenueMinor = revenue;

  const worst = worstCaseBasket(inputs.products, rules);
  if (!worst) {
    proof.issues.push(
      `NO_ALLOWED_BOX: the accepted products cannot fill a box of ${rules.itemCount} items from ${rules.minimumDistinctBusinesses} to ` +
        `${rules.maximumDistinctBusinesses} shops within the per-item caps`,
    );
    return proof;
  }
  const deficit = subsidyFor({ payoutTotalMinor: worst.payoutMinor, otherCostsMinor: otherCosts, revenueMinor: revenue });
  const safe = deficit === 0 ? rules.maxBoxes : Math.min(rules.maxBoxes, Number(BigInt(committed) / BigInt(deficit)));
  Object.assign(proof, {
    maximumMerchantPayoutMinor: worst.payoutMinor,
    deficitPerBoxMinor: deficit,
    safeBoxCap: safe,
    costUpperBoundMinor: assertMinor(worst.payoutMinor + otherCosts, 'cost upper bound'),
    worstBasket: worst.items,
  });
  if (safe < rules.maxBoxes) {
    const needed = BigInt(deficit) * BigInt(rules.maxBoxes);
    proof.issues.push(
      `WORST_CASE_UNFUNDED: the most expensive allowed box costs ${fmt(worst.payoutMinor + otherCosts)} (payouts ${fmt(worst.payoutMinor)} + ` +
        `costs ${fmt(otherCosts)}) against ${fmt(revenue)} paid by the customer, so each box may need ${fmt(deficit)} of sponsor funding; ` +
        `${rules.maxBoxes} boxes need ${needed} fils but ${fmt(committed)} is committed. Commit more funding, lower the payout pool or ` +
        `cap the campaign at ${safe} boxes.`,
    );
  }
  proof.valid = proof.issues.length === 0;
  return proof;
}
