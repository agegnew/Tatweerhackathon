import { DomainError } from '../../core/http/errors';
import { allocateRefund, lineRefundableMinor, proportionalShareMinor, RefundCapacity, remainingRefundableMinor } from './refund-allocation';
import { refundStateOf } from './refund.types';

function capacity(overrides: Partial<RefundCapacity> = {}): RefundCapacity {
  return {
    orderReceivedMinor: 1500,
    orderUsedMinor: 0,
    deliveryMinor: 300,
    deliveryUsedMinor: 0,
    feeMinor: 200,
    feeUsedMinor: 0,
    attemptCapturedMinor: 1500,
    attemptUsedMinor: 0,
    lines: [{ id: 'line-a', variantId: 'v-a', quantity: 3, paidMinor: 1000, usedQuantity: 0, usedMinor: 0 }],
    ...overrides,
  };
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    if (err instanceof DomainError) return `${err.status} ${err.code}`;
    throw err;
  }
  return undefined;
}

describe('refund allocation (BE-020)', () => {
  it('splits a discounted line proportionally, rounding down, with the remainder on the last units', () => {
    expect(proportionalShareMinor(1000, 3, 1)).toBe(333);
    expect(proportionalShareMinor(1000, 3, 2)).toBe(666);
    const line = { id: 'l', variantId: 'v', quantity: 3, paidMinor: 1000, usedQuantity: 0, usedMinor: 0 };
    expect(lineRefundableMinor(line, 1)).toBe(333);
    expect(lineRefundableMinor(line, 3)).toBe(1000);
    expect(lineRefundableMinor({ ...line, usedQuantity: 2, usedMinor: 666 }, 1)).toBe(334);
    expect(lineRefundableMinor({ ...line, usedQuantity: 1, usedMinor: 200 })).toBe(800); // money-only adjustment
    expect(proportionalShareMinor(9_000_000_000_000, 1000, 999)).toBe(8_991_000_000_000); // no float overflow
  });

  it('allocates lines and totals within every cap', () => {
    const r = allocateRefund(capacity(), [
      { kind: 'MERCHANDISE', orderLineId: 'line-a', quantity: 2, amountMinor: 666 },
      { kind: 'DELIVERY', amountMinor: 300 },
    ]);
    expect(r.amountMinor).toBe(966);
    expect(r.lines).toEqual([
      { orderLineId: 'line-a', variantId: 'v-a', kind: 'MERCHANDISE', quantity: 2, amountMinor: 666 },
      { orderLineId: null, variantId: null, kind: 'DELIVERY', quantity: null, amountMinor: 300 },
    ]);
  });

  it('rejects malformed lines, foreign lines and amounts beyond line, quantity or payment capacity', () => {
    expect(codeOf(() => allocateRefund(capacity(), [{ kind: 'MERCHANDISE', amountMinor: 10 }]))).toBe('400 VALIDATION_ERROR');
    expect(codeOf(() => allocateRefund(capacity(), [{ kind: 'DELIVERY', orderLineId: 'line-a', amountMinor: 10 }]))).toBe('400 VALIDATION_ERROR');
    expect(codeOf(() => allocateRefund(capacity(), [{ kind: 'FEE', quantity: 1, amountMinor: 10 }]))).toBe('400 VALIDATION_ERROR');
    expect(codeOf(() => allocateRefund(capacity(), [{ kind: 'MERCHANDISE', orderLineId: 'line-a', amountMinor: 0 }]))).toBe('400 VALIDATION_ERROR');
    expect(
      codeOf(() =>
        allocateRefund(capacity(), [
          { kind: 'MERCHANDISE', orderLineId: 'line-a', amountMinor: 10 },
          { kind: 'MERCHANDISE', orderLineId: 'line-a', amountMinor: 10 },
        ]),
      ),
    ).toBe('400 VALIDATION_ERROR');
    expect(codeOf(() => allocateRefund(capacity(), [{ kind: 'MERCHANDISE', orderLineId: 'other', amountMinor: 10 }]))).toBe('422 INVALID_REFUND_LINE');
    expect(codeOf(() => allocateRefund(capacity(), [{ kind: 'MERCHANDISE', orderLineId: 'line-a', quantity: 4, amountMinor: 10 }]))).toBe(
      '409 REFUND_QUANTITY_EXCEEDED',
    );
    expect(codeOf(() => allocateRefund(capacity(), [{ kind: 'MERCHANDISE', orderLineId: 'line-a', quantity: 1, amountMinor: 334 }]))).toBe(
      '409 REFUND_AMOUNT_EXCEEDED',
    );
    expect(codeOf(() => allocateRefund(capacity(), [{ kind: 'FEE', amountMinor: 201 }]))).toBe('409 REFUND_AMOUNT_EXCEEDED');
    // Pending refunds reserve capacity: the line is fully reserved.
    const reserved = capacity({ lines: [{ id: 'line-a', variantId: 'v-a', quantity: 3, paidMinor: 1000, usedQuantity: 3, usedMinor: 1000 }] });
    expect(codeOf(() => allocateRefund(reserved, [{ kind: 'MERCHANDISE', orderLineId: 'line-a', quantity: 1, amountMinor: 1 }]))).toBe('409 REFUND_QUANTITY_EXCEEDED');
    expect(codeOf(() => allocateRefund(reserved, [{ kind: 'MERCHANDISE', orderLineId: 'line-a', amountMinor: 1 }]))).toBe('409 REFUND_AMOUNT_EXCEEDED');
    // The captured amount bounds everything (e.g. another scope already returned part of the capture).
    expect(codeOf(() => allocateRefund(capacity({ attemptUsedMinor: 1000 }), [{ kind: 'MERCHANDISE', orderLineId: 'line-a', amountMinor: 600 }]))).toBe(
      '409 REFUND_LIMIT_EXCEEDED',
    );
    expect(remainingRefundableMinor(capacity({ orderUsedMinor: 200, attemptUsedMinor: 700 }))).toBe(800);
  });

  it('never reports money as returned while a refund is open', () => {
    expect(refundStateOf(1000, 0, 0)).toBe('NONE');
    expect(refundStateOf(1000, 0, 400)).toBe('PENDING');
    expect(refundStateOf(1000, 400, 0)).toBe('PARTIAL');
    expect(refundStateOf(1000, 400, 100)).toBe('PENDING');
    expect(refundStateOf(1000, 1000, 0)).toBe('FULL');
  });
});
