import {
  basketPayoutMinor,
  BoxCatalogProduct,
  BasketItem,
  EconomicsRules,
  otherCostsUpperBound,
  perBoxCap,
  ProofInputs,
  proveCampaignEconomics,
  selectionIssues,
  splitSubsidy,
  subsidyFor,
  worstCaseBasket,
} from './box-economics';

/** Small deterministic PRNG (mulberry32) so every random catalogue is reproducible from its seed. */
function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)), pick: <T>(xs: T[]) => xs[Math.floor(next() * xs.length)] };
}

const product = (id: string, businessId: string, payoutPerUnitMinor: number, over: Partial<BoxCatalogProduct> = {}): BoxCatalogProduct => ({
  campaignProductId: id,
  businessId,
  variantId: `v-${id}`,
  payoutPerUnitMinor,
  maxPerBox: 2,
  allocatedQuantity: 10,
  ...over,
});

const rules = (over: Partial<EconomicsRules> = {}): EconomicsRules => ({
  itemCount: 4,
  minimumDistinctBusinesses: 2,
  maximumDistinctBusinesses: 3,
  maximumPerSku: 2,
  ...over,
});

const codes = (issues: Array<{ code: string }>) => issues.map((i) => i.code).sort();

/** Every quantity vector (0..maxQty per product) as a basket of the products with a positive quantity. */
function* allBaskets(catalog: BoxCatalogProduct[], maxQty: number): Generator<BasketItem[]> {
  const q = new Array(catalog.length).fill(0);
  for (;;) {
    yield catalog.flatMap((p, i) => (q[i] > 0 ? [{ campaignProductId: p.campaignProductId, quantity: q[i] }] : []));
    let i = 0;
    while (i < q.length && q[i] === maxQty) q[i++] = 0;
    if (i === q.length) return;
    q[i] += 1;
  }
}

function randomCatalogue(seed: number): { catalog: BoxCatalogProduct[]; rules: EconomicsRules } {
  const r = prng(seed);
  const businesses = ['b1', 'b2', 'b3', 'b4'].slice(0, r.int(1, 4));
  const catalog: BoxCatalogProduct[] = [];
  const n = r.int(1, 6);
  for (let i = 0; i < n; i++) {
    const businessId = r.pick(businesses);
    // Sometimes the same variant (SKU) offered again from another branch of the same business.
    const sibling = catalog.find((p) => p.businessId === businessId);
    const variantId = sibling && r.int(0, 3) === 0 ? sibling.variantId : `v${i}`;
    catalog.push({
      campaignProductId: `p${i}`,
      businessId,
      variantId,
      // Coarse payouts on purpose: plenty of exact ties.
      payoutPerUnitMinor: r.int(0, 6) * 500 + r.pick([0, 0, 1]),
      maxPerBox: r.int(1, 3),
      allocatedQuantity: r.int(0, 4),
    });
  }
  const itemCount = r.int(1, 6);
  const minimumDistinctBusinesses = r.int(1, Math.min(3, itemCount));
  return {
    catalog,
    rules: {
      itemCount,
      minimumDistinctBusinesses,
      maximumDistinctBusinesses: r.int(minimumDistinctBusinesses, 4),
      maximumPerSku: r.int(1, Math.min(4, itemCount)),
    },
  };
}

const COST_POLICY = { packagingUpperBoundMinor: 1000, deliveryUpperBoundMinor: 0, providerFeeUpperBoundMinor: 500, otherCostUpperBoundMinor: 0, reserveMinor: 500 };

function proofInputs(over: Partial<ProofInputs> = {}): ProofInputs {
  return {
    kind: 'BOX',
    priceMinor: 20000,
    rules: { ...rules(), maxBoxes: 50 },
    costPolicy: COST_POLICY,
    fulfillmentPlan: { deliveryMinor: 0 },
    products: [
      product('a1', 'A', 2000),
      product('a2', 'A', 2500),
      product('b1', 'B', 1800),
      product('c1', 'C', 2200),
    ],
    committedFundingMinor: 0,
    ...over,
  };
}

describe('BE-030 box economics (pure)', () => {
  // ============================================================================================ selection validator
  describe('selectionIssues', () => {
    const catalog = [product('a1', 'A', 2000), product('a2', 'A', 2500), product('b1', 'B', 1800), product('c1', 'C', 2200, { maxPerBox: 1 })];

    it('accepts an exact-count selection within every cap and shop bound', () => {
      expect(selectionIssues(catalog, rules(), [
        { campaignProductId: 'a1', quantity: 2 },
        { campaignProductId: 'b1', quantity: 1 },
        { campaignProductId: 'c1', quantity: 1 },
      ])).toEqual([]);
    });

    it('counts selected units, not distinct names: 9 or 11 items for a 10-item box cannot confirm', () => {
      const ten = rules({ itemCount: 10, maximumPerSku: 5, maximumDistinctBusinesses: 3 });
      const big = [product('a1', 'A', 1, { maxPerBox: 5 }), product('b1', 'B', 1, { maxPerBox: 5 }), product('c1', 'C', 1, { maxPerBox: 5 })];
      const sel = (a: number, b: number, c: number) => [
        { campaignProductId: 'a1', quantity: a },
        { campaignProductId: 'b1', quantity: b },
        { campaignProductId: 'c1', quantity: c },
      ];
      expect(selectionIssues(big, ten, sel(5, 4, 1))).toEqual([]);
      expect(selectionIssues(big, ten, sel(4, 4, 1))).toEqual([{ code: 'ITEM_COUNT', selected: 9, required: 10 }]);
      expect(selectionIssues(big, ten, sel(5, 5, 1))).toEqual([{ code: 'ITEM_COUNT', selected: 11, required: 10 }]);
    });

    it('reports every broken rule at once: unknown and duplicate items, per-box caps, shop bounds', () => {
      const issues = selectionIssues(catalog, rules(), [
        { campaignProductId: 'a1', quantity: 3 },
        { campaignProductId: 'zz', quantity: 1 },
        { campaignProductId: 'a1', quantity: 1 },
      ]);
      expect(codes(issues)).toEqual(['DISTINCT_BUSINESSES', 'DUPLICATE_ITEM', 'ITEM_COUNT', 'MAX_PER_BOX', 'NOT_IN_CAMPAIGN']);
      expect(issues).toContainEqual({ code: 'MAX_PER_BOX', campaignProductId: 'a1', maximum: 2 });
      expect(issues).toContainEqual({ code: 'DISTINCT_BUSINESSES', selected: 1, minimum: 2, maximum: 3 });
    });

    it('the merchant cap, the SKU cap and the allocation all bound one product', () => {
      const r = rules({ maximumPerSku: 3, itemCount: 4 });
      expect(perBoxCap(product('x', 'A', 1, { maxPerBox: 2 }), r)).toBe(2);
      expect(perBoxCap(product('x', 'A', 1, { maxPerBox: 5 }), r)).toBe(3);
      expect(perBoxCap(product('x', 'A', 1, { maxPerBox: 5, allocatedQuantity: 1 }), r)).toBe(1);
      expect(perBoxCap(product('x', 'A', 1, { allocatedQuantity: 0 }), r)).toBe(0);
    });

    it('the SKU cap covers one variant offered from several branches', () => {
      const twoBranches = [
        product('a1', 'A', 2000, { variantId: 'honey' }),
        product('a2', 'A', 2000, { variantId: 'honey' }),
        product('b1', 'B', 1000),
      ];
      const issues = selectionIssues(twoBranches, rules(), [
        { campaignProductId: 'a1', quantity: 2 },
        { campaignProductId: 'a2', quantity: 1 },
        { campaignProductId: 'b1', quantity: 1 },
      ]);
      expect(issues).toEqual([{ code: 'MAXIMUM_PER_SKU', variantId: 'honey', selected: 3, maximum: 2 }]);
    });

    it('rejects too many shops as well as too few', () => {
      const four = [...catalog, product('d1', 'D', 100)];
      const issues = selectionIssues(four, rules(), ['a1', 'b1', 'c1', 'd1'].map((id) => ({ campaignProductId: id, quantity: 1 })));
      expect(issues).toEqual([{ code: 'DISTINCT_BUSINESSES', selected: 4, minimum: 2, maximum: 3 }]);
    });
  });

  // ============================================================================================ worst-case solver
  describe('worstCaseBasket (exact)', () => {
    it('picks the highest-payout units within per-product caps', () => {
      const w = worstCaseBasket([product('a1', 'A', 2000), product('a2', 'A', 9000), product('b1', 'B', 1800), product('c1', 'C', 2200)], rules());
      // 2 x 9000 (SKU cap) + 2 x 2200 from a second shop beats 2 x 9000 + 2000 + 2200.
      expect(w).toEqual({
        payoutMinor: 18000 + 4400,
        items: [
          { campaignProductId: 'a2', quantity: 2 },
          { campaignProductId: 'c1', quantity: 2 },
        ],
      });
    });

    it('respects the distinct-shop rule exactly (a plain top-N bound would overstate it)', () => {
      const catalog = [
        product('a1', 'A', 5000, { maxPerBox: 1 }),
        product('a2', 'A', 5000, { maxPerBox: 1 }),
        product('a3', 'A', 5000, { maxPerBox: 1 }),
        product('a4', 'A', 5000, { maxPerBox: 1 }),
        product('b1', 'B', 100),
      ];
      expect(worstCaseBasket(catalog, rules({ itemCount: 4, minimumDistinctBusinesses: 2 }))!.payoutMinor).toBe(15100);
      expect(worstCaseBasket(catalog, rules({ itemCount: 4, minimumDistinctBusinesses: 1 }))!.payoutMinor).toBe(20000);
    });

    it('returns null when no allowed basket exists', () => {
      expect(worstCaseBasket([], rules())).toBeNull();
      expect(worstCaseBasket([product('a1', 'A', 1, { maxPerBox: 2 }), product('b1', 'B', 1, { allocatedQuantity: 1 })], rules())).toBeNull();
      expect(worstCaseBasket([product('a1', 'A', 1), product('a2', 'A', 1)], rules({ minimumDistinctBusinesses: 2 }))).toBeNull();
    });

    it('enumerates 400 small random catalogues: the solver equals the maximum over every allowed basket', () => {
      let allowedTotal = 0;
      let infeasible = 0;
      for (let seed = 1; seed <= 400; seed++) {
        const { catalog, rules: r } = randomCatalogue(seed);
        let best: number | null = null;
        for (const basket of allBaskets(catalog, 3)) {
          if (selectionIssues(catalog, r, basket).length) continue;
          allowedTotal += 1;
          const payout = basketPayoutMinor(catalog, basket);
          if (best === null || payout > best) best = payout;
        }
        const w = worstCaseBasket(catalog, r);
        if (best === null) {
          infeasible += 1;
          expect({ seed, w }).toEqual({ seed, w: null });
          continue;
        }
        expect({ seed, payout: w?.payoutMinor }).toEqual({ seed, payout: best });
        // The witness itself is an allowed basket with that payout.
        expect({ seed, issues: selectionIssues(catalog, r, w!.items) }).toEqual({ seed, issues: [] });
        expect(basketPayoutMinor(catalog, w!.items)).toBe(best);
      }
      // The sample really exercises both outcomes.
      expect(allowedTotal).toBeGreaterThan(1000);
      expect(infeasible).toBeGreaterThan(10);
    });
  });

  // ============================================================================================ basket money
  describe('basket economics', () => {
    it('sums the configured per-box cost bounds', () => {
      expect(otherCostsUpperBound(COST_POLICY)).toBe(2000);
      expect(otherCostsUpperBound({ packagingUpperBoundMinor: 1500, deliveryUpperBoundMinor: 1000, providerFeeUpperBoundMinor: 500, otherCostUpperBoundMinor: 0, reserveMinor: 1000 })).toBe(4000);
    });

    it('needs a subsidy only when payouts and costs exceed what the customer pays', () => {
      expect(subsidyFor({ payoutTotalMinor: 14000, otherCostsMinor: 4000, revenueMinor: 20000 })).toBe(0);
      expect(subsidyFor({ payoutTotalMinor: 18000, otherCostsMinor: 4000, revenueMinor: 20000 })).toBe(2000);
    });

    it('splits a subsidy over commitments in id order by what is left, or refuses when it does not fit', () => {
      const funding = [
        { campaignFundingId: 'f2', remainingMinor: 1000 },
        { campaignFundingId: 'f1', remainingMinor: 700 },
        { campaignFundingId: 'f3', remainingMinor: 0 },
      ];
      expect(splitSubsidy(0, funding)).toEqual([]);
      expect(splitSubsidy(500, funding)).toEqual([{ campaignFundingId: 'f1', amountMinor: 500 }]);
      expect(splitSubsidy(1700, funding)).toEqual([
        { campaignFundingId: 'f1', amountMinor: 700 },
        { campaignFundingId: 'f2', amountMinor: 1000 },
      ]);
      expect(splitSubsidy(1701, funding)).toBeNull();
    });
  });

  // ============================================================================================ campaign proof
  describe('proveCampaignEconomics', () => {
    it('the illustrative 10-item campaign: worst payout AED 140 + AED 40 costs fits an AED 200 price', () => {
      const ten = { itemCount: 10, minimumDistinctBusinesses: 3, maximumDistinctBusinesses: 5, maximumPerSku: 4, maxBoxes: 100 };
      const p = proveCampaignEconomics(
        proofInputs({
          rules: ten,
          costPolicy: { packagingUpperBoundMinor: 1500, deliveryUpperBoundMinor: 1000, providerFeeUpperBoundMinor: 500, otherCostUpperBoundMinor: 0, reserveMinor: 1000 },
          products: [
            product('a1', 'A', 1400, { maxPerBox: 4 }),
            product('b1', 'B', 1400, { maxPerBox: 4 }),
            product('c1', 'C', 1400, { maxPerBox: 4 }),
            product('d1', 'D', 900, { maxPerBox: 4 }),
          ],
        }),
      );
      expect(p).toMatchObject({
        valid: true,
        maximumMerchantPayoutMinor: 14000,
        otherCostsUpperBoundMinor: 4000,
        guaranteedRevenueMinor: 20000,
        deficitPerBoxMinor: 0,
        safeBoxCap: 100,
        costUpperBoundMinor: 18000,
        issues: [],
      });
    });

    it('T-038: one expensive SKU — the average basket is profitable but the worst one decides', () => {
      const products = [
        product('a1', 'A', 2000),
        product('a2', 'A', 9000),
        product('b1', 'B', 2000),
        product('c1', 'C', 2000),
      ];
      const inputs = proofInputs({ products });
      // A typical basket (one unit of each SKU) costs 15000 + 2000 against 20000 revenue: "profitable on average".
      const typical = basketPayoutMinor(products, products.map((p) => ({ campaignProductId: p.campaignProductId, quantity: 1 })));
      expect(typical + 2000).toBeLessThan(20000);

      const unfunded = proveCampaignEconomics(inputs);
      expect(unfunded).toMatchObject({ valid: false, maximumMerchantPayoutMinor: 22000, costUpperBoundMinor: 24000, deficitPerBoxMinor: 4000, safeBoxCap: 0 });
      expect(unfunded.issues).toHaveLength(1);
      expect(unfunded.issues[0]).toMatch(/^WORST_CASE_UNFUNDED: /);
      // Several baskets tie at 22000 (A x2 + B x2, A x3 + B, A x2 + B + C); ties resolve to the fewest shops, deterministically.
      expect(unfunded.worstBasket).toEqual([
        { campaignProductId: 'a2', quantity: 2 },
        { campaignProductId: 'b1', quantity: 2 },
      ]);

      // Half the needed sponsor money covers only half the boxes: still not publishable at 50 boxes.
      const half = proveCampaignEconomics({ ...inputs, committedFundingMinor: 100_000 });
      expect(half).toMatchObject({ valid: false, safeBoxCap: 25 });
      expect(half.issues[0]).toContain('25');
      // Exactly 50 x 4000 covers every box, and so does capping the campaign at the safe number of boxes.
      expect(proveCampaignEconomics({ ...inputs, committedFundingMinor: 200_000 })).toMatchObject({ valid: true, safeBoxCap: 50, issues: [] });
      expect(proveCampaignEconomics({ ...inputs, committedFundingMinor: 199_999 })).toMatchObject({ valid: false, safeBoxCap: 49 });
      expect(proveCampaignEconomics({ ...inputs, committedFundingMinor: 100_000, rules: { ...rules(), maxBoxes: 25 } })).toMatchObject({ valid: true, safeBoxCap: 25 });
    });

    it('counts the delivery charge the customer always pays as revenue', () => {
      const products = [product('a1', 'A', 8500), product('b1', 'B', 1000)];
      const inputs = proofInputs({ products, priceMinor: 20000 });
      expect(proveCampaignEconomics(inputs)).toMatchObject({ valid: false, deficitPerBoxMinor: 1000 });
      expect(proveCampaignEconomics({ ...inputs, fulfillmentPlan: { deliveryMinor: 1000 } })).toMatchObject({ valid: true, guaranteedRevenueMinor: 21000, deficitPerBoxMinor: 0 });
    });

    it('refuses incomplete terms, other kinds and pools with no allowed box, without a bound', () => {
      const incomplete = proveCampaignEconomics(proofInputs({ priceMinor: null, costPolicy: null }));
      expect(incomplete).toMatchObject({ valid: false, costUpperBoundMinor: null, safeBoxCap: 0 });
      expect(incomplete.issues[0]).toMatch(/^TERMS_INCOMPLETE: .*priceMinor.*costPolicy/);
      expect(proveCampaignEconomics(proofInputs({ kind: 'CHALLENGE' })).issues[0]).toMatch(/^UNSUPPORTED_KIND: /);
      const empty = proveCampaignEconomics(proofInputs({ products: [product('a1', 'A', 1000)] }));
      expect(empty).toMatchObject({ valid: false, costUpperBoundMinor: null, worstBasket: null });
      expect(empty.issues[0]).toMatch(/^NO_ALLOWED_BOX: /);
    });

    it('a passing proof covers EVERY allowed basket in every box up to the cap; a failing one names a basket that is not', () => {
      let valid = 0;
      let invalid = 0;
      for (let seed = 1000; seed < 1250; seed++) {
        const { catalog, rules: r } = randomCatalogue(seed);
        const g = prng(seed * 7);
        const maxBoxes = g.int(1, 20);
        const inputs: ProofInputs = {
          kind: 'BOX',
          priceMinor: g.int(1, 30) * 500,
          rules: { ...r, maxBoxes },
          costPolicy: { ...COST_POLICY, otherCostUpperBoundMinor: g.int(0, 4) * 250 },
          fulfillmentPlan: { deliveryMinor: g.pick([0, 0, 500]) },
          products: catalog,
          committedFundingMinor: g.pick([0, 0, g.int(1, 200) * 250]),
        };
        const proof = proveCampaignEconomics(inputs);
        const revenue = inputs.priceMinor! + inputs.fulfillmentPlan!.deliveryMinor;
        const costs = otherCostsUpperBound(inputs.costPolicy!);
        let uncovered = 0;
        for (const basket of allBaskets(catalog, 3)) {
          if (selectionIssues(catalog, r, basket).length) continue;
          const subsidy = subsidyFor({ payoutTotalMinor: basketPayoutMinor(catalog, basket), otherCostsMinor: costs, revenueMinor: revenue });
          expect(subsidy).toBeLessThanOrEqual(proof.deficitPerBoxMinor);
          if (maxBoxes * subsidy > inputs.committedFundingMinor) uncovered += 1;
        }
        if (proof.valid) {
          valid += 1;
          expect({ seed, uncovered }).toEqual({ seed, uncovered: 0 });
        } else if (proof.worstBasket) {
          invalid += 1;
          expect(uncovered).toBeGreaterThan(0);
          const worstSubsidy = subsidyFor({ payoutTotalMinor: basketPayoutMinor(catalog, proof.worstBasket), otherCostsMinor: costs, revenueMinor: revenue });
          expect(maxBoxes * worstSubsidy).toBeGreaterThan(inputs.committedFundingMinor);
        }
      }
      expect(valid).toBeGreaterThan(20);
      expect(invalid).toBeGreaterThan(20);
    });
  });
});
