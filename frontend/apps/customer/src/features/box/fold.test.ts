import { describe, expect, it } from 'vitest';
import { foldBoxOrders } from './fold';

const order = (id: string, extra: { orderGroupId?: string; status?: string; total?: number } = {}) => ({
  id,
  channel: extra.orderGroupId ? 'BOX' : 'ONLINE',
  status: extra.status ?? 'CONFIRMED',
  orderGroupId: extra.orderGroupId,
  money: { totalMinor: extra.total ?? 1000 },
});

describe('foldBoxOrders', () => {
  it('folds the parts of one box into one row where the first part appears', () => {
    const rows = foldBoxOrders([
      order('a'),
      order('b1', { orderGroupId: 'g', total: 6274 }),
      order('b2', { orderGroupId: 'g', total: 5882 }),
      order('c'),
      order('b3', { orderGroupId: 'g', total: 7844 }),
    ]);
    expect(rows.map((r) => (r.kind === 'box' ? `box:${r.groupId}` : r.order.id))).toEqual(['a', 'box:g', 'c']);
    const box = rows[1];
    expect(box.kind === 'box' && box.orders.length).toBe(3);
    expect(box.kind === 'box' && box.totalMinor).toBe(20000);
  });

  it('shows the least advanced part, ignoring cancelled parts', () => {
    const rows = foldBoxOrders([
      order('1', { orderGroupId: 'g', status: 'READY' }),
      order('2', { orderGroupId: 'g', status: 'PREPARING' }),
      order('3', { orderGroupId: 'g', status: 'CANCELLED' }),
    ]);
    expect(rows[0].kind === 'box' && rows[0].status).toBe('PREPARING');
    const allCancelled = foldBoxOrders([order('1', { orderGroupId: 'h', status: 'CANCELLED' })]);
    expect(allCancelled[0].kind === 'box' && allCancelled[0].status).toBe('CANCELLED');
  });

  it('passes orders without a box through unchanged', () => {
    const rows = foldBoxOrders([order('x'), order('y')]);
    expect(rows).toEqual([
      { kind: 'order', order: order('x') },
      { kind: 'order', order: order('y') },
    ]);
  });
});
