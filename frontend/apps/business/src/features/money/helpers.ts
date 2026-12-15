'use client';

// Small shared helpers for the biz-money screens.
import { useSyncExternalStore } from 'react';
import { isAbortError } from '@liwa/api-client';
import type { Order, SettlementStatus } from './types';

/** Runs `fn` over `items` with at most `limit` requests in flight; keeps the input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Settles to `{ ok, value }` / `{ ok: false, error }` instead of throwing (aborts still throw). */
export async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await p };
  } catch (error) {
    if (isAbortError(error)) throw error;
    return { ok: false, error };
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** navigator.onLine as state (true on the server). */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

export type HoldReason = 'REFUND_PENDING' | 'DISPUTED' | 'CANCELLED' | 'CHECKING';

/**
 * Why a statement is on hold. The API does not say (gap G3), so it is inferred from the child order:
 * refund in progress → disputed → cancelled part → "the community team is checking this box".
 */
export function holdReasonOf(order: Pick<Order, 'status' | 'financialStatus'> | null | undefined): HoldReason {
  if (order?.financialStatus === 'REFUND_PENDING') return 'REFUND_PENDING';
  if (order?.financialStatus === 'DISPUTED') return 'DISPUTED';
  if (order?.status === 'CANCELLED') return 'CANCELLED';
  return 'CHECKING';
}

export const SETTLEMENT_STATUSES: readonly SettlementStatus[] = ['PENDING', 'ELIGIBLE', 'HELD', 'SIMULATED_PAID', 'REVERSED'];

/** "…a1b2c3" for an order we can't name (no orders.read). */
export const shortId = (id: string) => id.replace(/-/g, '').slice(-6).toUpperCase();

/** Order to-do first: CONFIRMED, PREPARING, READY, SHIPPED, then COMPLETED and CANCELLED. */
export const ORDER_PRIORITY: Record<Order['status'], number> = { CONFIRMED: 0, PREPARING: 1, READY: 2, SHIPPED: 3, COMPLETED: 4, CANCELLED: 5 };
