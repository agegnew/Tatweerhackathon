import type { Row } from '../../core/database/db';
import type { AttemptStatus } from '../payments/payment.types';

export type RefundStatus = 'REQUESTED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
export type RefundScope = 'ORDER' | 'UNAPPLIED_CAPTURE';
export type RefundLineKind = 'MERCHANDISE' | 'DELIVERY' | 'FEE';
export type RestockPolicy = 'NONE' | 'INSPECT' | 'RESTOCK';

/** Statuses that hold refundable capacity: reserved (REQUESTED/PENDING) or returned (SUCCEEDED). BR-038. */
export const CAPACITY_STATUSES: readonly RefundStatus[] = ['REQUESTED', 'PENDING', 'SUCCEEDED'];
/** Captured attempt statuses that still hold money which may be returned. */
export const REFUNDABLE_ATTEMPT_STATUSES: readonly AttemptStatus[] = ['SUCCEEDED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED'];
/** Not yet final: money is NOT shown as returned. */
export const OPEN_STATUSES: readonly RefundStatus[] = ['REQUESTED', 'PENDING'];

/** OpenAPI Refund. */
export interface RefundDto {
  id: string;
  orderId?: string;
  amountMinor: number;
  status: RefundStatus;
  reason: string;
  confirmedAt?: string;
  scope: RefundScope;
}

export function toRefundDto(r: Row): RefundDto {
  const dto: RefundDto = {
    id: r.id,
    amountMinor: r.amount_minor,
    status: r.status,
    reason: String(r.reason ?? '').slice(0, 1000),
    scope: r.refund_scope,
  };
  if (r.order_id) dto.orderId = r.order_id;
  if (r.confirmed_at) dto.confirmedAt = new Date(r.confirmed_at).toISOString();
  return dto;
}

/** Refund-driven money state of a captured amount (attempt or order). */
export type RefundState = 'NONE' | 'PENDING' | 'PARTIAL' | 'FULL';

/**
 * A refund request never shows money as returned: any open refund makes the state PENDING, unless everything
 * captured is already confirmed returned.
 */
export function refundStateOf(capturedMinor: number, succeededMinor: number, openMinor: number): RefundState {
  if (capturedMinor > 0 && succeededMinor >= capturedMinor) return 'FULL';
  if (openMinor > 0) return 'PENDING';
  if (succeededMinor > 0) return 'PARTIAL';
  return 'NONE';
}
