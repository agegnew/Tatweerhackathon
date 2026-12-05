import { normalizePurchaseRule, purchaseRuleOf, ruleFromSnapshot } from './program-policy';
import { evaluatePurchase, netEligibleMerchandiseMinor, OrderFacts } from './purchase-qualification';

const facts = (over: Partial<OrderFacts> = {}): OrderFacts => ({
  orderId: 'o',
  businessId: 'b',
  regionId: 'r',
  customerUserId: 'u',
  status: 'COMPLETED',
  channel: 'IN_STORE',
  assurance: 'MERCHANT_CONFIRMED',
  completedAt: null,
  paymentApplied: true,
  lines: [{ id: 'l1', paidMinor: 10_000, taxIncludedMinor: 476, refundedMinor: 0 }],
  unallocatedRefundedMinor: 0,
  ...over,
});

describe('passport purchase policy and eligibility arithmetic', () => {
  it('applies safe defaults and never weakens shared invariants', () => {
    expect(purchaseRuleOf(undefined)).toEqual({
      minimumNetMerchandiseMinor: 1,
      completionRequired: true,
      oneStampPerOrder: true,
      allowedAssurance: ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED'],
      taxTreatment: 'INCLUDE_TAX',
    });
    const weakened = normalizePurchaseRule({
      minimumNetMerchandiseMinor: 0,
      completionRequired: false,
      oneStampPerOrder: false,
      allowedAssurance: ['BOGUS'],
    });
    expect(weakened).toMatchObject({ minimumNetMerchandiseMinor: 1, completionRequired: true, oneStampPerOrder: true });
    expect(weakened.allowedAssurance).toEqual(['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED']);
    expect(purchaseRuleOf({ purchaseRule: { minimumNetMerchandiseMinor: 2.5 } }).minimumNetMerchandiseMinor).toBe(1);
    expect(ruleFromSnapshot({ purchaseRule: { minimumNetMerchandiseMinor: 5000, allowedAssurance: ['SIMULATED'] } })).toMatchObject({
      minimumNetMerchandiseMinor: 5000,
      allowedAssurance: ['SIMULATED'],
    });
  });

  it('measures paid goods after refunds, removing included tax pro rata only when configured', () => {
    const include = purchaseRuleOf({});
    const exclude = purchaseRuleOf({ purchaseRule: { taxTreatment: 'EXCLUDE_TAX' } });
    expect(netEligibleMerchandiseMinor(facts(), include)).toBe(10_000);
    expect(netEligibleMerchandiseMinor(facts(), exclude)).toBe(9_524);
    const halfRefunded = facts({ lines: [{ id: 'l1', paidMinor: 10_000, taxIncludedMinor: 476, refundedMinor: 5_000 }] });
    expect(netEligibleMerchandiseMinor(halfRefunded, include)).toBe(5_000);
    expect(netEligibleMerchandiseMinor(halfRefunded, exclude)).toBe(5_000 - 238);
    const over = facts({ lines: [{ id: 'l1', paidMinor: 100, taxIncludedMinor: 0, refundedMinor: 150 }], unallocatedRefundedMinor: 10 });
    expect(netEligibleMerchandiseMinor(over, include)).toBe(0);
    expect(netEligibleMerchandiseMinor(facts({ unallocatedRefundedMinor: 2_500 }), include)).toBe(7_500);
    const huge = facts({ lines: [{ id: 'l1', paidMinor: 8_000_000_000_000, taxIncludedMinor: 380_952_380_952, refundedMinor: 1 }] });
    expect(Number.isSafeInteger(netEligibleMerchandiseMinor(huge, exclude))).toBe(true);
  });

  it('reports every failed condition', () => {
    const rule = purchaseRuleOf({ purchaseRule: { minimumNetMerchandiseMinor: 20_000, allowedAssurance: ['PROVIDER_VERIFIED'] } });
    const q = evaluatePurchase(facts({ status: 'SHIPPED', customerUserId: null, paymentApplied: false }), rule);
    expect(q).toEqual({
      qualifies: false,
      netEligibleMerchandiseMinor: 10_000,
      reasons: ['NOT_COMPLETED', 'UNCLAIMED', 'PAYMENT_NOT_APPLIED', 'ASSURANCE_NOT_ALLOWED', 'BELOW_MINIMUM'],
    });
    expect(evaluatePurchase(facts(), purchaseRuleOf({})).qualifies).toBe(true);
  });
});
