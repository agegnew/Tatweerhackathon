'use client';

// Refunds on an order (biz-sell §2.4): previous and pending refunds from the receipt, "Hand back money" for an open
// cash/terminal refund, a quiet provider check for card refunds (GET /refunds/{id} every 3 s for up to 60 s), and the
// demo-only "Test tools" that act as the payment provider. Pending is never shown as refunded; no debt is ever shown.
import { useState } from 'react';
import type { Order, Receipt, Refund } from '@liwa/api-client';
import { completeSimulatedRefund } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Button, ErrorState, Notice, StatusChip } from '@liwa/ui';
import { usePoll } from '@liwa/utils/hooks';
import { api, errorStatus } from '@/core/api';
import { useBusiness } from '@/core/business';
import { ordersCopy } from './copy';
import { shortRef } from './format';
import { isRefundOpen } from './refund-math';
import s from './orders.module.css';

type ReceiptRefund = Receipt['refunds'][number] & { reason?: string; confirmedAt?: string };

export interface RefundsCardProps {
  order: Order;
  refunds: readonly ReceiptRefund[];
  remainingMinor: number;
  onRefundItems?: () => void;
  onHandBack: (refund: { id: string; amountMinor: number }) => void;
  /** Something changed on the server (provider settled, simulator used): re-read order and receipt. */
  onChanged: () => void;
}

export function RefundsCard({ order, refunds, remainingMinor, onRefundItems, onHandBack, onChanged }: RefundsCardProps) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const biz = useBusiness();
  const manual = order.assurance === 'MERCHANT_CONFIRMED';
  const canConfirm = biz.can('refunds.confirm_manual');
  const canRead = biz.can('refunds.read');
  const [simUnavailable, setSimUnavailable] = useState(false);
  const [simBusy, setSimBusy] = useState<string | null>(null);
  const [simError, setSimError] = useState<unknown>(null);
  const [details, setDetails] = useState<Record<string, Refund>>({});

  // The newest provider refund still in flight: check it with the provider until it settles (≤ 60 s).
  const watching = !manual && canRead ? [...refunds].reverse().find((r) => isRefundOpen(r.status)) : undefined;
  const poll = usePoll<Refund>(
    async (signal) => (await api.get<{ data: Refund }>(`/refunds/${watching!.refundId}`, { signal })).data,
    {
      enabled: !!watching,
      key: watching?.refundId,
      intervalMs: 3000,
      maxMs: 60_000,
      until: (r) => !isRefundOpen(r.status),
      onData: (r) => {
        if (watching && r.status !== watching.status) onChanged();
      },
    },
  );

  const showTools = !manual && biz.isDemo && biz.can('refunds.request') && !simUnavailable;

  async function simulate(refundId: string, outcome: 'SUCCEEDED' | 'FAILED') {
    setSimBusy(`${refundId}:${outcome}`);
    setSimError(null);
    try {
      await completeSimulatedRefund(refundId, outcome);
      onChanged();
    } catch (err) {
      if (errorStatus(err) === 404) setSimUnavailable(true);
      else setSimError(err);
    } finally {
      setSimBusy(null);
    }
  }

  async function loadDetails(id: string) {
    if (!canRead || details[id]) return;
    try {
      const r = (await api.get<{ data: Refund }>(`/refunds/${id}`)).data;
      setDetails((d) => ({ ...d, [id]: r }));
    } catch {
      // Details are a convenience; the row already shows amount and status.
    }
  }

  const canRequest = !!onRefundItems && order.financialStatus !== 'REFUNDED' && order.financialStatus !== 'DISPUTED' && remainingMinor > 0;

  return (
    <section className={s.card} aria-labelledby="refunds-title">
      <h2 id="refunds-title" className={s.cardTitle}>
        {t('refunds.title')}
      </h2>
      {refunds.length === 0 ? (
        <p className={s.meta}>{t('refunds.none')}</p>
      ) : (
        <div>
          {refunds.map((r) => {
            const open = isRefundOpen(r.status);
            const live = watching?.refundId === r.refundId && poll.data ? poll.data : undefined;
            const status = live?.status ?? r.status;
            const extra = details[r.refundId] ?? live;
            const reason = r.reason ?? extra?.reason;
            const confirmedAt = r.confirmedAt ?? extra?.confirmedAt;
            return (
              <div key={r.refundId} className={s.refundRow}>
                <span className={s.refundAmount}>{t('refunds.row', { amount: f.money(r.amountMinor) })}</span>
                <StatusChip family="Refund" value={status} size="s" />
                {(reason || confirmedAt) && (
                  <span className={`${s.meta} ${s.fullRow}`}>
                    {reason ? t('refunds.reason', { reason }) : ''}
                    {reason && confirmedAt ? ' · ' : ''}
                    {confirmedAt ? t('refunds.confirmedAt', { date: f.dateTime(confirmedAt) }) : ''}
                  </span>
                )}
                {status === 'FAILED' && (
                  <p className={`${s.meta} ${s.fullRow}`}>
                    {t('refund.failed', { id: shortRef(r.refundId) })}
                  </p>
                )}
                {open && (
                  <div className={s.refundActions}>
                    {manual ? (
                      canConfirm ? (
                        <Button variant="green" size="s" onClick={() => onHandBack({ id: r.refundId, amountMinor: r.amountMinor })}>
                          {t('refunds.handBack')}
                        </Button>
                      ) : (
                        <span className={s.meta}>{t('refunds.askOwner')}</span>
                      )
                    ) : (
                      <span className={s.meta}>{watching?.refundId === r.refundId && !poll.stopped ? t('refunds.checking') : t('refund.provider')}</span>
                    )}
                  </div>
                )}
                {!reason && !confirmedAt && canRead && !open && (
                  <div className={s.refundActions}>
                    <Button variant="ghost" size="s" onClick={() => void loadDetails(r.refundId)}>
                      {t('refunds.details')}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {refunds.some((r) => isRefundOpen(r.status)) && <Notice tone="pending">{t('refunds.pendingNote')}</Notice>}

      {showTools && refunds.some((r) => isRefundOpen(r.status)) && (
        <details className={s.disclosure}>
          <summary>{t('refund.testTools')}</summary>
          <p className={s.meta}>{t('refund.testBody')}</p>
          {refunds
            .filter((r) => isRefundOpen(r.status))
            .map((r) => (
              <div key={r.refundId} className={s.refundActions}>
                <Button variant="secondary" size="s" loading={simBusy === `${r.refundId}:SUCCEEDED`} onClick={() => void simulate(r.refundId, 'SUCCEEDED')}>
                  {t('refund.simSucceeded')}
                </Button>
                <Button variant="secondary" size="s" loading={simBusy === `${r.refundId}:FAILED`} onClick={() => void simulate(r.refundId, 'FAILED')}>
                  {t('refund.simFailed')}
                </Button>
              </div>
            ))}
          {simError ? <ErrorState error={simError} /> : null}
        </details>
      )}

      {canRequest && (
        <Button variant="secondary" block onClick={onRefundItems}>
          {t('refunds.refundItems')}
        </Button>
      )}
      <p className={s.meta}>{t('refunds.noDebt')}</p>
    </section>
  );
}
