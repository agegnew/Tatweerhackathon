import {
  fundingShortfallMinor,
  PayoutLine,
  planRefundReversals,
  reconcilePayoutLines,
  RefundLineFact,
  settlementStatus,
  StatusFacts,
} from './settlement-math';

const line = (over: Partial<PayoutLine> = {}): PayoutLine => ({
  orderLineId: 'line-a',
  quantity: 3,
  paidMinor: 6667,
  payoutPerUnitMinor: 1500,
  payoutMinor: 4500,
  ...over,
});

let counter = 0;
const refund = (over: Partial<RefundLineFact> = {}): RefundLineFact => {
  counter += 1;
  return {
    refundLineId: `rl-${String(counter).padStart(4, '0')}`,
    refundId: `r-${String(counter).padStart(4, '0')}`,
    orderLineId: 'line-a',
    kind: 'MERCHANDISE',
    quantity: null,
    amountMinor: 1,
    ...over,
  };
};

const total = (xs: Array<{ reversalMinor: number }>) => xs.reduce((s, x) => s + x.reversalMinor, 0);

/** Applies refund lines one event at a time, the way the consumer posts them, and returns the posted reversals. */
function postOneByOne(lines: PayoutLine[], arrivals: RefundLineFact[][]): Map<string, number> {
  const posted = new Map<string, number>();
  const known: RefundLineFact[] = [];
  for (const batch of arrivals) {
    known.push(...batch);
    // The database hands refund lines over in a stable order (confirmed time, ids), not in arrival order.
    known.sort((a, b) => (a.refundLineId < b.refundLineId ? -1 : 1));
    for (const p of planRefundReversals(lines, known, posted)) posted.set(p.refundLineId, p.reversalMinor);
  }
  return posted;
}

/** Small deterministic PRNG so the rounding sweep is reproducible. */
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('settlement math (BE-032)', () => {
  describe('reconcilePayoutLines: payable = accepted per-item payouts, never an equal split', () => {
    const accepted = { campaignVersionId: 'v1', businessId: 'biz', accepted: true };
    it('uses payout per unit x quantity of each line and reports no issue when the frozen snapshot agrees', () => {
      const out = reconcilePayoutLines({
        businessId: 'biz',
        campaignVersionId: 'v1',
        lines: [
          { orderLineId: 'l1', quantity: 2, paidMinor: 9000, frozenPayoutMinor: 3000, snapshotPayoutPerUnitMinor: 1500, terms: { ...accepted, payoutPerUnitMinor: 1500 } },
          { orderLineId: 'l2', quantity: 1, paidMinor: 4000, frozenPayoutMinor: 2700, snapshotPayoutPerUnitMinor: 2700, terms: { ...accepted, payoutPerUnitMinor: 2700 } },
        ],
      });
      expect(out.issues).toEqual([]);
      expect(out.lines.map((l) => l.payoutMinor)).toEqual([3000, 2700]);
      expect(out.payableMinor).toBe(5700);
    });

    it('flags a frozen payout that differs from the accepted terms and keeps the accepted amount', () => {
      const out = reconcilePayoutLines({
        businessId: 'biz',
        campaignVersionId: 'v1',
        lines: [{ orderLineId: 'l1', quantity: 2, paidMinor: 9000, frozenPayoutMinor: 2000, snapshotPayoutPerUnitMinor: 1000, terms: { ...accepted, payoutPerUnitMinor: 1500 } }],
      });
      expect(out.payableMinor).toBe(3000);
      expect(out.issues.map((i) => i.code)).toEqual(['FROZEN_PAYOUT_MISMATCH']);
    });

    it('flags missing acceptance, another version or another business as terms issues', () => {
      const out = reconcilePayoutLines({
        businessId: 'biz',
        campaignVersionId: 'v1',
        lines: [
          { orderLineId: 'l1', quantity: 1, paidMinor: 100, frozenPayoutMinor: 50, snapshotPayoutPerUnitMinor: 50, terms: null },
          { orderLineId: 'l2', quantity: 1, paidMinor: 100, frozenPayoutMinor: 50, snapshotPayoutPerUnitMinor: 50, terms: { ...accepted, payoutPerUnitMinor: 50, accepted: false } },
          { orderLineId: 'l3', quantity: 1, paidMinor: 100, frozenPayoutMinor: 50, snapshotPayoutPerUnitMinor: 50, terms: { ...accepted, payoutPerUnitMinor: 50, campaignVersionId: 'v2' } },
          { orderLineId: 'l4', quantity: 1, paidMinor: 100, frozenPayoutMinor: 50, snapshotPayoutPerUnitMinor: 50, terms: { ...accepted, payoutPerUnitMinor: 50, businessId: 'other' } },
        ],
      });
      expect(out.issues.map((i) => [i.orderLineId, i.code])).toEqual([
        ['l1', 'ACCEPTED_TERMS_MISSING'],
        ['l2', 'NOT_ACCEPTED'],
        ['l3', 'OTHER_CAMPAIGN_VERSION'],
        ['l4', 'OTHER_BUSINESS'],
      ]);
      // Without accepted terms the frozen payout snapshot is the only record (and the row is held).
      expect(out.lines[0].payoutMinor).toBe(50);
    });
  });

  describe('planRefundReversals: refunds reverse the agreed payout, not the buyer allocation', () => {
    it('returned units reverse exactly the per-unit payout, even when the buyer share is not a whole multiple', () => {
      const r = refund({ quantity: 1, amountMinor: 2222 });
      const plan = planRefundReversals([line()], [r], new Map());
      expect(plan).toEqual([{ refundLineId: r.refundLineId, refundId: r.refundId, orderLineId: 'line-a', reversalMinor: 1500, basis: 'UNITS' }]);
    });

    it('a returned unit with a reduced refund amount still reverses the whole unit payout', () => {
      const plan = planRefundReversals([line()], [refund({ quantity: 1, amountMinor: 100 })], new Map());
      expect(plan[0]).toMatchObject({ reversalMinor: 1500, basis: 'UNITS' });
    });

    it('a money-only compensation reverses the same fraction of the line payout, rounded down', () => {
      // floor(4500 * 1000 / 6667) = 674
      const plan = planRefundReversals([line()], [refund({ amountMinor: 1000 })], new Map());
      expect(plan[0]).toMatchObject({ reversalMinor: 674, basis: 'PRO_RATA' });
    });

    it('the refund that completes the line takes the exact remainder of the line payout', () => {
      const a = refund({ quantity: 1, amountMinor: 2222 });
      const b = refund({ quantity: 2, amountMinor: 4445 });
      const plan = planRefundReversals([line()], [a, b], new Map());
      expect(plan.map((p) => [p.reversalMinor, p.basis])).toEqual([
        [1500, 'UNITS'],
        [3000, 'LINE_COMPLETED'],
      ]);
    });

    it('already posted refund lines are never planned again and count toward the cumulative state', () => {
      const a = refund({ quantity: 1, amountMinor: 2222 });
      const b = refund({ amountMinor: 4445 });
      const posted = new Map([[a.refundLineId, 1500]]);
      const plan = planRefundReversals([line()], [a, b], posted);
      expect(plan).toHaveLength(1);
      expect(plan[0]).toMatchObject({ refundLineId: b.refundLineId, reversalMinor: 3000, basis: 'LINE_COMPLETED' });
    });

    it('never reverses more than the line payout and ignores delivery/fee refunds and other lines', () => {
      const plan = planRefundReversals(
        [line()],
        [refund({ quantity: 3, amountMinor: 6667 }), refund({ kind: 'DELIVERY', orderLineId: null, amountMinor: 500 }), refund({ orderLineId: 'unknown', amountMinor: 5 })],
        new Map(),
      );
      expect(total(plan)).toBe(4500);
      expect(plan).toHaveLength(1);
    });

    it('a free line (no buyer allocation) reverses by units only', () => {
      const free = line({ paidMinor: 0 });
      expect(planRefundReversals([free], [refund({ amountMinor: 0, quantity: 1 })], new Map())[0]).toMatchObject({ reversalMinor: 1500 });
    });

    it('a zero payout line never produces a reversal', () => {
      expect(planRefundReversals([line({ payoutPerUnitMinor: 0, payoutMinor: 0 })], [refund({ quantity: 3, amountMinor: 6667 })], new Map())).toEqual([]);
    });
  });

  describe('T-040: indivisible fils never drift', () => {
    it('many 1-fil compensations reverse nothing until the line is fully refunded, then exactly the line payout', () => {
      const l = line({ quantity: 1, paidMinor: 3, payoutPerUnitMinor: 2, payoutMinor: 2 });
      const posted = postOneByOne([l], [[refund({ amountMinor: 1 })], [refund({ amountMinor: 1 })], [refund({ amountMinor: 1 })]]);
      expect([...posted.values()]).toEqual([2]);
    });

    it('random splits of every line, applied one by one, in batches or out of order, always sum to the exact payout', () => {
      const rand = prng(40);
      for (let round = 0; round < 300; round++) {
        const quantity = 1 + Math.floor(rand() * 5);
        const paidMinor = 1 + Math.floor(rand() * 20_000);
        const perUnit = Math.floor(rand() * 9_000);
        const l = line({ quantity, paidMinor, payoutPerUnitMinor: perUnit, payoutMinor: perUnit * quantity });
        // Split the paid allocation into pieces, some carrying returned units.
        const pieces: RefundLineFact[] = [];
        let moneyLeft = paidMinor;
        let unitsLeft = quantity;
        while (moneyLeft > 0) {
          const amount = Math.max(1, Math.min(moneyLeft, Math.floor(rand() * paidMinor)));
          const units = unitsLeft > 0 && rand() < 0.4 ? 1 : 0;
          unitsLeft -= units;
          moneyLeft -= amount;
          pieces.push(refund({ amountMinor: amount, quantity: units || null }));
        }
        const inOrder = postOneByOne([l], pieces.map((p) => [p]));
        const allAtOnce = postOneByOne([l], [pieces]);
        // A late refund line that sorts earlier than lines already posted (commit reordering).
        const shuffled = postOneByOne([l], [pieces.slice(1), pieces.slice(0, 1)]);
        for (const posted of [inOrder, allAtOnce, shuffled]) {
          const sum = [...posted.values()].reduce((s, x) => s + x, 0);
          expect(sum).toBe(l.payoutMinor);
          expect([...posted.values()].every((x) => Number.isSafeInteger(x) && x > 0)).toBe(true);
        }
      }
    });

    it('partial refunds never reach the full payout before the line is fully refunded', () => {
      const l = line();
      const posted = postOneByOne([l], [[refund({ amountMinor: 6666 })]]);
      expect([...posted.values()]).toEqual([4499]);
    });

    it('uses integer arithmetic for very large amounts', () => {
      const big = line({ quantity: 1, paidMinor: 9_000_000_000_000, payoutPerUnitMinor: 8_999_999_999_999, payoutMinor: 8_999_999_999_999 });
      const plan = planRefundReversals([big], [refund({ amountMinor: 4_500_000_000_000 })], new Map());
      expect(plan[0].reversalMinor).toBe(4_499_999_999_999);
    });
  });

  describe('settlementStatus', () => {
    const facts = (over: Partial<StatusFacts> = {}): StatusFacts => ({
      netMinor: 3000,
      released: false,
      orderStatus: 'CONFIRMED',
      financialStatus: 'PAID',
      openRefunds: 0,
      fundingShortfallMinor: 0,
      termsIssues: 0,
      ...over,
    });

    it('is PENDING until the child order is completed, then ELIGIBLE', () => {
      expect(settlementStatus(facts())).toEqual({ status: 'PENDING', holds: [] });
      expect(settlementStatus(facts({ orderStatus: 'READY' })).status).toBe('PENDING');
      expect(settlementStatus(facts({ orderStatus: 'COMPLETED' }))).toEqual({ status: 'ELIGIBLE', holds: [] });
    });

    it('holds for an open refund, a dispute, a cancelled child, a funding shortfall or a terms mismatch', () => {
      const completed = { orderStatus: 'COMPLETED' as const };
      expect(settlementStatus(facts({ ...completed, openRefunds: 1 }))).toEqual({ status: 'HELD', holds: ['REFUND_OPEN'] });
      expect(settlementStatus(facts({ ...completed, financialStatus: 'REFUND_PENDING' })).holds).toEqual(['REFUND_OPEN']);
      expect(settlementStatus(facts({ ...completed, financialStatus: 'DISPUTED' })).holds).toEqual(['DISPUTED']);
      expect(settlementStatus(facts({ orderStatus: 'CANCELLED' })).holds).toEqual(['ORDER_CANCELLED']);
      expect(settlementStatus(facts({ ...completed, fundingShortfallMinor: 1 })).holds).toEqual(['FUNDING_SHORTFALL']);
      expect(settlementStatus(facts({ ...completed, termsIssues: 2 })).holds).toEqual(['RECONCILIATION_MISMATCH']);
      expect(settlementStatus(facts({ openRefunds: 1, fundingShortfallMinor: 5 }))).toEqual({ status: 'HELD', holds: ['REFUND_OPEN', 'FUNDING_SHORTFALL'] });
    });

    it('nothing payable is REVERSED, released or not; a release stays SIMULATED_PAID while something remains', () => {
      expect(settlementStatus(facts({ netMinor: 0, openRefunds: 1 })).status).toBe('REVERSED');
      expect(settlementStatus(facts({ netMinor: 0, released: true })).status).toBe('REVERSED');
      expect(settlementStatus(facts({ netMinor: 1, released: true, openRefunds: 1 }))).toEqual({ status: 'SIMULATED_PAID', holds: [] });
    });
  });

  describe('fundingShortfallMinor (missing sponsor contribution)', () => {
    it('is the part of the payables not covered by the retained merchandise and the sponsor subsidy', () => {
      expect(fundingShortfallMinor({ payablesMinor: 6000, merchandiseMinor: 4000, refundedMerchandiseMinor: 0, subsidyMinor: 0 })).toBe(2000);
      expect(fundingShortfallMinor({ payablesMinor: 6000, merchandiseMinor: 4000, refundedMerchandiseMinor: 0, subsidyMinor: 2000 })).toBe(0);
      expect(fundingShortfallMinor({ payablesMinor: 4500, merchandiseMinor: 4000, refundedMerchandiseMinor: 1000, subsidyMinor: 2000 })).toBe(0);
      expect(fundingShortfallMinor({ payablesMinor: 4500, merchandiseMinor: 4000, refundedMerchandiseMinor: 1000, subsidyMinor: 1000 })).toBe(500);
      expect(fundingShortfallMinor({ payablesMinor: 6000, merchandiseMinor: 20000, refundedMerchandiseMinor: 0, subsidyMinor: 0 })).toBe(0);
    });
  });
});
