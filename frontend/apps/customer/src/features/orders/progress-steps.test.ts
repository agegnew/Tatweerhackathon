import { describe, expect, it } from 'vitest';
import { showsReference, stepIndex } from './progress-steps';
import type { Order } from './types';

const order = (over: Partial<Order>): Order => ({
  id: 'o1',
  reference: 'LW-TEST',
  businessId: 'b1',
  channel: 'IN_STORE',
  status: 'CONFIRMED',
  financialStatus: 'PAID',
  lines: [],
  money: { totalMinor: 2000 },
  assurance: 'SIMULATED',
  ...over,
});

describe('stepIndex', () => {
  it('follows the status for each fulfilment mode', () => {
    expect(stepIndex('HANDOVER', 'CONFIRMED')).toBe(0);
    expect(stepIndex('HANDOVER', 'COMPLETED')).toBe(1);
    expect(stepIndex('PICKUP', 'PREPARING')).toBe(1);
    expect(stepIndex('PICKUP', 'READY')).toBe(2);
    expect(stepIndex('PICKUP', 'COMPLETED')).toBe(3);
    expect(stepIndex('MERCHANT_DELIVERY', 'SHIPPED')).toBe(3);
    expect(stepIndex('MERCHANT_DELIVERY', 'COMPLETED')).toBe(4);
  });

  it('shows a pickup order marked as shipped as ready (gap G7)', () => {
    expect(stepIndex('PICKUP', 'SHIPPED')).toBe(2);
  });

  it('has no step for an unknown mode or status', () => {
    expect(stepIndex('TELEPORT', 'CONFIRMED')).toBe(-1);
    expect(stepIndex('PICKUP', 'SOMETHING_NEW')).toBe(-1);
    expect(stepIndex('HANDOVER', 'SHIPPED')).toBe(-1);
  });
});

describe('showsReference', () => {
  it('asks for the reference only while the customer still collects at the stall', () => {
    expect(showsReference(order({ fulfillment: { mode: 'HANDOVER', status: 'PENDING' } }))).toBe(true);
    expect(showsReference(order({ status: 'READY', channel: 'ONLINE', fulfillment: { mode: 'PICKUP', status: 'READY' } }))).toBe(true);
    expect(showsReference(order({ status: 'COMPLETED', fulfillment: { mode: 'HANDOVER', status: 'DELIVERED' } }))).toBe(false);
    expect(showsReference(order({ channel: 'ONLINE', fulfillment: { mode: 'MERCHANT_DELIVERY', status: 'PENDING' } }))).toBe(false);
    expect(showsReference(order({ fulfillment: undefined }))).toBe(true);
  });
});
