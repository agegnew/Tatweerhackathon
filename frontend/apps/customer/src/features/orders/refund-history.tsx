'use client';

// Refunds as the customer sees them (FE-023 customer side). Amounts come from the API and are listed one by one: no net
// balance and no "amount owed" anywhere. Only a SUCCEEDED refund says "Refunded"; a request is not a completion.
// Refunds are started by the merchant, so there is no customer refund button.
import { useEffect, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { api } from '@/core/api';
import u from '@/core/ui/ui.module.css';
import { ordersCopy } from './copy';
import o from './orders.module.css';
import type { Order, RefundDetail, RefundSummary } from './types';

const STATUS_KEYS = new Set(['REQUESTED', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED']);

/** Pure: whether the refunds block has anything to say for this order. */
export function showsRefunds(order: Pick<Order, 'financialStatus' | 'status'>, refunds: readonly RefundSummary[]): boolean {
  return refunds.length > 0 || order.financialStatus !== 'PAID' || order.status === 'CANCELLED';
}

/** Reason and confirmation time: from the receipt when the API sends them (B4), otherwise one GET per refund. */
function useRefundDetails(refunds: readonly RefundSummary[]): Map<string, RefundDetail> {
  const [details, setDetails] = useState<Map<string, RefundDetail>>(() => new Map());
  const missing = refunds
    .filter((r) => r.reason === undefined || (r.status === 'SUCCEEDED' && r.confirmedAt === undefined))
    .map((r) => r.refundId)
    .join(',');

  useEffect(() => {
    if (!missing) return;
    const controller = new AbortController();
    Promise.all(
      missing.split(',').map((id) =>
        api.get<{ data: RefundDetail }>(`/refunds/${id}`, { signal: controller.signal }).then(
          (res) => res.data,
          () => null,
        ),
      ),
    ).then((rows) => {
      if (controller.signal.aborted) return;
      setDetails((prev) => {
        const next = new Map(prev);
        for (const r of rows) if (r) next.set(r.id, r);
        return next;
      });
    });
    return () => controller.abort();
  }, [missing]);

  return details;
}

export function RefundHistory({ order, refunds }: { order: Order; refunds: readonly RefundSummary[] }) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const details = useRefundDetails(refunds);
  if (!showsRefunds(order, refunds)) return null;

  let stampNote: string | null = null;
  if (order.stampStatus === 'REVERSED') stampNote = t('refunds.stampReversed');
  else if (order.stampStatus === 'AWARDED' && order.financialStatus === 'PARTIALLY_REFUNDED') stampNote = t('refunds.stampStays');

  return (
    <section className={u.stack} aria-labelledby="refunds-title">
      <h2 id="refunds-title" className={u.h2}>
        {t('refunds.title')}
      </h2>
      {refunds.length > 0 && (
        <ul className={`${u.card} ${o.refunds}`}>
          {refunds.map((r) => {
            const d = details.get(r.refundId);
            const reason = r.reason ?? d?.reason;
            const confirmedAt = r.confirmedAt ?? d?.confirmedAt;
            const statusText =
              r.status === 'SUCCEEDED'
                ? confirmedAt
                  ? t('refunds.SUCCEEDED', { date: f.dateTime(confirmedAt) })
                  : t('refunds.SUCCEEDED_NO_DATE')
                : STATUS_KEYS.has(r.status)
                  ? t(`refunds.${r.status as 'REQUESTED' | 'PENDING' | 'FAILED' | 'CANCELLED'}`)
                  : r.status;
            return (
              <li key={r.refundId} className={o.refundRow}>
                <span className={`${o.refundAmount} ${u.tabular}`}>{f.money(r.amountMinor)}</span>
                <span className={u.stack} style={{ gap: '0.1rem', minWidth: 0 }}>
                  <span className={`${u.small} ${r.status === 'SUCCEEDED' ? u.green : ''}`} style={{ fontWeight: 500 }}>
                    {statusText}
                  </span>
                  {reason && (
                    <span className={`${u.caption} ${u.muted}`} dir="auto">
                      {t('refunds.reason', { reason })}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {refunds.length === 0 && order.financialStatus === 'REFUND_PENDING' && <p className={`${u.small} ${u.muted}`}>{t('refunds.pendingNone')}</p>}
      {order.status === 'CANCELLED' && order.financialStatus === 'PAID' && refunds.length === 0 && (
        <p className={`${u.small} ${u.muted}`}>{t('refunds.cancelledPaid')}</p>
      )}
      {stampNote && <p className={`${u.small} ${u.muted}`}>{stampNote}</p>}
    </section>
  );
}
