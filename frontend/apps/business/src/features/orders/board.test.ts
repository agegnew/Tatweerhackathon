import { describe, expect, it } from 'vitest';
import { columnOf, moveFor, targetsFor } from './board';

const order = (status: string, mode = 'PICKUP', channel = 'ONLINE') =>
  ({ status, channel, fulfillment: { mode } }) as Parameters<typeof moveFor>[0];

describe('orders board', () => {
  it('puts every status in one column', () => {
    expect(['CONFIRMED', 'PREPARING', 'READY', 'SHIPPED', 'COMPLETED', 'CANCELLED'].map((s) => columnOf({ status: s as never }))).toEqual([
      'new',
      'preparing',
      'ready',
      'ready',
      'done',
      'cancelled',
    ]);
  });

  it('moves a new pickup forward, to done with pickup evidence, or to cancelled with a reason, never back', () => {
    expect(targetsFor(order('CONFIRMED'))).toEqual(['preparing', 'ready', 'done', 'cancelled']);
    expect(moveFor(order('PREPARING'), 'new')).toBeNull();
    expect(moveFor(order('READY'), 'done')).toEqual({ toStatus: 'COMPLETED', evidence: 'collected' });
    expect(moveFor(order('PREPARING'), 'cancelled')).toEqual({ toStatus: 'CANCELLED', needsReason: true });
  });

  it('completes a delivery as delivered and a sent one only to done', () => {
    expect(moveFor(order('READY', 'MERCHANT_DELIVERY'), 'done')).toEqual({ toStatus: 'COMPLETED', evidence: 'delivered' });
    expect(targetsFor(order('SHIPPED', 'MERCHANT_DELIVERY'))).toEqual(['done']);
  });

  it('hands over an in-store sale and leaves hub items to the hub', () => {
    expect(targetsFor(order('CONFIRMED', 'HANDOVER', 'IN_STORE'))).toEqual(['done', 'cancelled']);
    expect(moveFor(order('PREPARING', 'HUB_PICKUP', 'BOX'), 'done')).toBeNull();
    expect(moveFor(order('PREPARING', 'HUB_PICKUP', 'BOX'), 'ready')).toEqual({ toStatus: 'READY' });
  });

  it('never moves a finished order', () => {
    expect(targetsFor(order('COMPLETED'))).toEqual([]);
    expect(targetsFor(order('CANCELLED'))).toEqual([]);
  });
});
