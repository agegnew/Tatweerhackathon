// Money summary maths (biz-money §2.3): display arithmetic on server integers over the loaded statements only.
import type { Settlement, SettlementStatus } from '@/features/money';

/** Net payable of one statement: agreed payout plus (negative) refund changes. Display arithmetic on server integers. */
export const netOf = (s: Pick<Settlement, 'amountMinor' | 'adjustmentMinor'>) => s.amountMinor + s.adjustmentMinor;

export function summarize(items: readonly Settlement[]): Record<SettlementStatus, { minor: number; count: number }> {
  const out = {
    PENDING: { minor: 0, count: 0 },
    ELIGIBLE: { minor: 0, count: 0 },
    HELD: { minor: 0, count: 0 },
    SIMULATED_PAID: { minor: 0, count: 0 },
    REVERSED: { minor: 0, count: 0 },
  } satisfies Record<SettlementStatus, { minor: number; count: number }>;
  for (const s of items) {
    out[s.status].minor += netOf(s);
    out[s.status].count += 1;
  }
  return out;
}
