import { describe, expect, it } from 'vitest';
import type { Settlement } from '@/features/money';
import { netOf, summarize } from './summary';

const st = (status: Settlement['status'], amountMinor: number, adjustmentMinor = 0): Settlement => ({
  id: `${status}-${amountMinor}-${adjustmentMinor}`,
  businessId: 'b',
  orderId: 'o',
  amountMinor,
  adjustmentMinor,
  status,
  isSimulated: true,
});

describe('Money summary', () => {
  it('nets refund changes into what the shop gets', () => {
    expect(netOf(st('ELIGIBLE', 4500, -1500))).toBe(3000);
    expect(netOf(st('PENDING', 4500))).toBe(4500);
  });

  it('sums per status over the loaded statements (the spec example)', () => {
    const totals = summarize([st('PENDING', 4500), st('PENDING', 0), st('ELIGIBLE', 4500, -1500), st('SIMULATED_PAID', 4500), st('REVERSED', 1500, -1500)]);
    expect(totals.PENDING).toEqual({ minor: 4500, count: 2 });
    expect(totals.ELIGIBLE).toEqual({ minor: 3000, count: 1 });
    expect(totals.HELD).toEqual({ minor: 0, count: 0 });
    expect(totals.SIMULATED_PAID).toEqual({ minor: 4500, count: 1 });
    expect(totals.REVERSED).toEqual({ minor: 0, count: 1 });
  });

  it('is all zeros with no statements', () => {
    expect(Object.values(summarize([])).every((x) => x.minor === 0 && x.count === 0)).toBe(true);
  });
});
