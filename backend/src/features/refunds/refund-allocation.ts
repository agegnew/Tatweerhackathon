import { ErrorDetail, Errors } from '../../core/http/errors';
import { RefundLineKind } from './refund.types';

/**
 * Line-allocated refund capacity (06-AIRPAY §8, 11-DATABASE-DESIGN §6 "Refund accounting", BR-038). Pure functions:
 * the caller loads the facts under its locks (order row → applied payment attempt row) and every amount already
 * refunded OR reserved by an open refund is counted as used, so concurrent requests cannot over-refund.
 *
 * Money is integer fils. A merchandise line can return at most its paid allocation (line discounts are already
 * inside `paid_minor`). A partial quantity is capped by its proportional share of the paid allocation rounded DOWN;
 * the last remaining units take the remainder, so the shares of a line always add up to exactly what was paid.
 */

export interface RefundableLine {
  id: string;
  variantId: string;
  /** Purchased quantity and paid allocation from the immutable order line. */
  quantity: number;
  paidMinor: number;
  /** Quantity / amount already refunded or reserved by open refunds of this line. */
  usedQuantity: number;
  usedMinor: number;
}

export interface RefundCapacity {
  /** Money received for this order (its payment allocation). */
  orderReceivedMinor: number;
  orderUsedMinor: number;
  deliveryMinor: number;
  deliveryUsedMinor: number;
  feeMinor: number;
  feeUsedMinor: number;
  /** Captured amount of the payment attempt and everything refunded/reserved against it (all scopes). */
  attemptCapturedMinor: number;
  attemptUsedMinor: number;
  lines: RefundableLine[];
}

export interface RefundLineRequest {
  orderLineId?: string;
  kind: RefundLineKind;
  quantity?: number;
  amountMinor: number;
}

export interface AllocatedRefundLine {
  orderLineId: string | null;
  variantId: string | null;
  kind: RefundLineKind;
  quantity: number | null;
  amountMinor: number;
}

/** floor(paid × units / quantity) without floating point (BigInt: paid × units can exceed 2^53). */
export function proportionalShareMinor(paidMinor: number, quantity: number, units: number): number {
  if (quantity <= 0 || units <= 0 || paidMinor <= 0) return 0;
  return Number((BigInt(paidMinor) * BigInt(units)) / BigInt(quantity));
}

/** Largest amount refundable now for `units` of a line (all remaining money when `units` is omitted or the rest). */
export function lineRefundableMinor(line: RefundableLine, units?: number): number {
  const remainingMinor = Math.max(0, line.paidMinor - line.usedMinor);
  if (units === undefined) return remainingMinor;
  const remainingQuantity = Math.max(0, line.quantity - line.usedQuantity);
  if (units >= remainingQuantity) return remainingMinor;
  return Math.min(remainingMinor, proportionalShareMinor(line.paidMinor, line.quantity, units));
}

/** Money still refundable: bounded by both the order's received amount and the attempt's captured amount. */
export function remainingRefundableMinor(c: Pick<RefundCapacity, 'orderReceivedMinor' | 'orderUsedMinor' | 'attemptCapturedMinor' | 'attemptUsedMinor'>): number {
  return Math.max(0, Math.min(c.orderReceivedMinor - c.orderUsedMinor, c.attemptCapturedMinor - c.attemptUsedMinor));
}

/**
 * Validates requested lines against the order and allocates the refund. Throws:
 *  400 VALIDATION_ERROR — malformed lines (kind/orderLineId/quantity combination, duplicates, non-positive amount);
 *  422 INVALID_REFUND_LINE — a line that is not part of this order;
 *  409 REFUND_QUANTITY_EXCEEDED / REFUND_AMOUNT_EXCEEDED — beyond what remains of a line (purchased − refunded − pending);
 *  409 REFUND_LIMIT_EXCEEDED — beyond what remains of the received/captured money.
 */
export function allocateRefund(c: RefundCapacity, requested: RefundLineRequest[]): { lines: AllocatedRefundLine[]; amountMinor: number } {
  const problems: ErrorDetail[] = [];
  const seen = new Set<string>();
  requested.forEach((l, i) => {
    if (l.kind === 'MERCHANDISE') {
      if (!l.orderLineId) problems.push({ field: `lines.${i}.orderLineId`, message: 'A MERCHANDISE refund line must reference an order line' });
    } else {
      if (l.orderLineId) problems.push({ field: `lines.${i}.orderLineId`, message: `A ${l.kind} refund line must not reference an order line` });
      if (l.quantity !== undefined) problems.push({ field: `lines.${i}.quantity`, message: `A ${l.kind} refund line has no quantity` });
    }
    if (!Number.isSafeInteger(l.amountMinor) || l.amountMinor <= 0) problems.push({ field: `lines.${i}.amountMinor`, message: 'The refund amount of a line must be positive' });
    const key = l.kind === 'MERCHANDISE' ? `M:${l.orderLineId ?? i}` : l.kind;
    if (seen.has(key)) problems.push({ field: `lines.${i}`, message: 'Each order line (and delivery/fee) may appear only once per refund' });
    seen.add(key);
  });
  if (problems.length) throw Errors.validation('Invalid refund lines', problems);

  const byId = new Map(c.lines.map((l) => [l.id, l]));
  const out: AllocatedRefundLine[] = [];
  requested.forEach((l, i) => {
    if (l.kind === 'MERCHANDISE') {
      const line = byId.get(l.orderLineId!);
      if (!line) throw Errors.unprocessable('INVALID_REFUND_LINE', 'The refund references a line that is not part of this order', [{ field: `lines.${i}.orderLineId` }]);
      if (l.quantity !== undefined) {
        const refundableQuantity = Math.max(0, line.quantity - line.usedQuantity);
        if (l.quantity > refundableQuantity) {
          throw Errors.conflict('REFUND_QUANTITY_EXCEEDED', 'The refund quantity exceeds what was purchased minus what is already refunded or pending', [
            { field: `lines.${i}.quantity`, orderLineId: line.id, refundableQuantity },
          ]);
        }
      }
      const cap = lineRefundableMinor(line, l.quantity);
      if (l.amountMinor > cap) {
        throw Errors.conflict('REFUND_AMOUNT_EXCEEDED', 'The refund amount exceeds the paid allocation still refundable for this line', [
          { field: `lines.${i}.amountMinor`, orderLineId: line.id, refundableMinor: cap },
        ]);
      }
      out.push({ orderLineId: line.id, variantId: line.variantId, kind: 'MERCHANDISE', quantity: l.quantity ?? null, amountMinor: l.amountMinor });
      return;
    }
    const cap = l.kind === 'DELIVERY' ? Math.max(0, c.deliveryMinor - c.deliveryUsedMinor) : Math.max(0, c.feeMinor - c.feeUsedMinor);
    if (l.amountMinor > cap) {
      throw Errors.conflict('REFUND_AMOUNT_EXCEEDED', `The refund amount exceeds the ${l.kind.toLowerCase()} amount still refundable`, [
        { field: `lines.${i}.amountMinor`, kind: l.kind, refundableMinor: cap },
      ]);
    }
    out.push({ orderLineId: null, variantId: null, kind: l.kind, quantity: null, amountMinor: l.amountMinor });
  });

  const amountMinor = out.reduce((s, l) => s + l.amountMinor, 0);
  const refundableMinor = remainingRefundableMinor(c);
  if (amountMinor > refundableMinor) {
    throw Errors.conflict('REFUND_LIMIT_EXCEEDED', 'The refund exceeds the amount still refundable for this payment (completed and pending refunds included)', [
      { refundableMinor },
    ]);
  }
  return { lines: out, amountMinor };
}
