import { describe, expect, it } from 'vitest';
import { refundedOrHeld, remainingRefundable, shareFor } from './refund-math';
import { canCancelOrder, isCounterHandover, parseTab, primaryAction, statusLabelKey, statusesFor, waitingForHub } from './transitions';

type O = Parameters<typeof primaryAction>[0];
const o = (channel: O['channel'], mode: O['fulfillment']['mode'], status: O['status']): O => ({ channel, status, fulfillment: { mode } });

describe('primaryAction (mirror of ORDER_TRANSITIONS)', () => {
  it('in-store handover: Handed over with evidence', () => {
    expect(primaryAction(o('IN_STORE', 'HANDOVER', 'CONFIRMED'))).toEqual({ key: 'handedOver', toStatus: 'COMPLETED', evidence: 'handover' });
    expect(primaryAction(o('IN_STORE', 'HANDOVER', 'COMPLETED'))).toBeNull();
  });
  it('online pickup: prepare → ready → collected', () => {
    expect(primaryAction(o('ONLINE', 'PICKUP', 'CONFIRMED'))?.toStatus).toBe('PREPARING');
    expect(primaryAction(o('ONLINE', 'PICKUP', 'PREPARING'))?.key).toBe('readyPickup');
    expect(primaryAction(o('ONLINE', 'PICKUP', 'READY'))).toEqual({ key: 'collected', toStatus: 'COMPLETED', evidence: 'collected' });
  });
  it('merchant delivery: ready → sent (reference) → delivered', () => {
    expect(primaryAction(o('ONLINE', 'MERCHANT_DELIVERY', 'PREPARING'))?.key).toBe('readySend');
    expect(primaryAction(o('ONLINE', 'MERCHANT_DELIVERY', 'READY'))).toMatchObject({ toStatus: 'SHIPPED', needsCarrierRef: true });
    expect(primaryAction(o('ONLINE', 'MERCHANT_DELIVERY', 'SHIPPED'))?.evidence).toBe('delivered');
  });
  it('box hub: handed to hub, then the hub completes it', () => {
    expect(primaryAction(o('BOX', 'HUB_PICKUP', 'PREPARING'))?.key).toBe('handedHub');
    expect(primaryAction(o('BOX', 'HUB_PICKUP', 'READY'))).toBeNull();
    expect(waitingForHub(o('BOX', 'HUB_DELIVERY', 'READY'))).toBe(true);
    expect(primaryAction(o('BOX', 'SPLIT_SHIPPING', 'READY'))?.key).toBe('markSent');
  });
  it('cancel only while open at the shop', () => {
    expect(canCancelOrder(o('ONLINE', 'PICKUP', 'READY'))).toBe(true);
    expect(canCancelOrder(o('ONLINE', 'MERCHANT_DELIVERY', 'SHIPPED'))).toBe(false);
    expect(canCancelOrder(o('IN_STORE', 'HANDOVER', 'COMPLETED'))).toBe(false);
  });
  it('labels and counter handover', () => {
    expect(statusLabelKey(o('IN_STORE', 'HANDOVER', 'CONFIRMED'))).toBe('handOver');
    expect(statusLabelKey(o('ONLINE', 'PICKUP', 'CONFIRMED'))).toBe('new');
    expect(statusLabelKey(o('BOX', 'HUB_PICKUP', 'READY'))).toBe('readyHub');
    expect(isCounterHandover(o('ONLINE', 'PICKUP', 'READY'))).toBe(true);
    expect(isCounterHandover(o('ONLINE', 'PICKUP', 'PREPARING'))).toBe(false);
    expect(isCounterHandover(o('IN_STORE', 'HANDOVER', 'CONFIRMED'))).toBe(true);
  });
  it('tabs', () => {
    expect(statusesFor('todo')).toBe('CONFIRMED,PREPARING,READY,SHIPPED');
    expect(statusesFor('all')).toBeUndefined();
    expect(parseTab('done')).toBe('done');
    expect(parseTab('nope')).toBe('todo');
  });
});

describe('refund math (display only)', () => {
  it('proportional share rounds to fils and gives the full line at full quantity', () => {
    expect(shareFor(5000, 2, 1)).toBe(2500);
    expect(shareFor(1000, 3, 1)).toBe(333);
    expect(shareFor(1000, 3, 3)).toBe(1000);
    expect(shareFor(1000, 3, 0)).toBe(0);
  });
  it('remaining counts requested, pending and succeeded refunds, not failed ones', () => {
    const refunds = [
      { amountMinor: 2500, status: 'SUCCEEDED' },
      { amountMinor: 1000, status: 'PENDING' },
      { amountMinor: 500, status: 'FAILED' },
    ];
    expect(refundedOrHeld(refunds)).toBe(3500);
    expect(remainingRefundable(7000, refunds)).toBe(3500);
    expect(remainingRefundable(1000, refunds)).toBe(0);
    expect(remainingRefundable(7000, refunds, 1200)).toBe(1200);
  });
});
