import { Injectable } from '@nestjs/common';
import type { Row } from '../../core/database/db';
import type { CreatedOrder } from '../orders/orders.service';

/**
 * Source-specific behaviour of a checkout whose commitments live outside AirPay (BE-031 Liwa Box: campaign capacity,
 * campaign product allocations and sponsor funding). AirPay and the payments finalization call these hooks at the
 * existing transition points, under the checkout row lock, so every source shares one expiry/cancel/payment path:
 *
 *  - `release` runs inside `CheckoutsService.expireLocked/cancelLocked` BEFORE the stock holds are released (lock
 *    order: checkout → source commitments → stock). It must be idempotent: exactly one release per checkout.
 *  - `lockForSale` runs in `SaleFinalizationService` after the attempt lock and BEFORE stock is consumed, so the
 *    finalization takes the source locks in the same order as reservation and release (no deadlock).
 *  - `createOrders` replaces the single merchant order of a paid checkout: it runs after the attempt is applied and the
 *    checkout is PAID, in the same transaction, and must convert the reservations exactly once.
 *
 * Registered by the owning feature in `onModuleInit` (the payments module never imports it).
 */
export interface CheckoutSourceHandler {
  release(checkout: Row, outcome: 'EXPIRED' | 'CANCELLED'): Promise<void>;
  lockForSale(checkout: Row): Promise<void>;
  createOrders(input: { checkout: Row; attempt: Row }): Promise<CreatedOrder[]>;
}

@Injectable()
export class CheckoutSourceHooks {
  private readonly handlers = new Map<string, CheckoutSourceHandler>();

  register(source: 'BOX', handler: CheckoutSourceHandler): void {
    if (this.handlers.has(source)) throw new Error(`A checkout source handler for ${source} is already registered`);
    this.handlers.set(source, handler);
  }

  /** Handler of a source that needs one (BOX), or null for merchant checkouts (IN_STORE / ONLINE). */
  handlerFor(checkout: Row): CheckoutSourceHandler | null {
    if (checkout.source !== 'BOX') return null;
    const h = this.handlers.get(checkout.source);
    if (!h) throw new Error(`No checkout source handler is registered for ${checkout.source}`);
    return h;
  }
}
