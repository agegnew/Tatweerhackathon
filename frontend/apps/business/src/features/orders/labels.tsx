'use client';

// Plain-words labels for orders and sales, shared by Orders, Sell and Counter (exported from the feature index).
import { useMemo } from 'react';
import type { Order, PaymentAttempt } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { StatusChip, type Tone } from '@liwa/ui';
import { IconCheckCircle, IconClock, IconPassport } from '@liwa/ui/icons';
import { ordersCopy } from './copy';
import { statusLabelKey } from './transitions';
import s from './orders.module.css';

export type PaymentMethod = PaymentAttempt['method'];
export type StampStatus = Order['stampStatus'] | 'PENDING_PAYMENT';

const STATUS_TONE: Record<Order['status'], Tone> = {
  CONFIRMED: 'info',
  PREPARING: 'pending',
  READY: 'success',
  SHIPPED: 'info',
  COMPLETED: 'success',
  CANCELLED: 'ended',
};

const FINANCIAL_TONE: Record<Order['financialStatus'], Tone> = {
  PAID: 'success',
  REFUND_PENDING: 'pending',
  PARTIALLY_REFUNDED: 'neutral',
  REFUNDED: 'neutral',
  DISPUTED: 'danger',
};

const KNOWN_METHODS = new Set(['CASH', 'EXTERNAL_CARD', 'PROVIDER_CARD', 'APPLE_PAY', 'GOOGLE_PAY', 'DEMO_WALLET']);

export function useOrderLabels() {
  const t = useT(ordersCopy);
  return useMemo(
    () => ({
      channel: (o: Pick<Order, 'channel'>) => t(`channel.${o.channel}`),
      mode: (o: { fulfillment: Pick<Order['fulfillment'], 'mode'> }) => t(`mode.${o.fulfillment.mode}`),
      status: (o: Parameters<typeof statusLabelKey>[0]) => t(`status.${statusLabelKey(o)}`),
      method: (m: string | null | undefined) => (m && KNOWN_METHODS.has(m) ? t(`method.${m as PaymentMethod}`) : ''),
      assurance: (a: Order['assurance']) => t(`assurance.${a}`),
      assuranceShort: (a: Order['assurance']) => t(`assuranceShort.${a}`),
      financial: (f: Order['financialStatus']) => t(`financial.${f}`),
    }),
    [t],
  );
}

/** Status chip with the merchant wording ("Hand over", "Ready for pickup"…). */
export function OrderStatusChip({ order, size }: { order: Parameters<typeof statusLabelKey>[0]; size?: 's' | 'm' }) {
  const labels = useOrderLabels();
  return <StatusChip tone={STATUS_TONE[order.status]} label={labels.status(order)} size={size} />;
}

/** Money state chip; nothing for a plain PAID order (refund state is shown apart from the order status). */
export function FinancialChip({ status, size, showPaid }: { status: Order['financialStatus']; size?: 's' | 'm'; showPaid?: boolean }) {
  const labels = useOrderLabels();
  if (status === 'PAID' && !showPaid) return null;
  return <StatusChip tone={FINANCIAL_TONE[status]} label={labels.financial(status)} size={size} />;
}

/** Test payments never look like real ones (FE-043). */
export function AssuranceChip({ assurance, size }: { assurance: Order['assurance']; size?: 's' | 'm' }) {
  const labels = useOrderLabels();
  const tone: Tone = assurance === 'SIMULATED' ? 'simulated' : assurance === 'PROVIDER_VERIFIED' ? 'success' : 'neutral';
  return <StatusChip tone={tone} label={labels.assuranceShort(assurance)} size={size} />;
}

/**
 * The passport line under a sale or order: what happens with the customer's stamp. A partial refund keeps an AWARDED
 * stamp ("Stamp kept"); a full refund reverses it. Never shows a debt.
 */
export function StampLine({ status, partialRefund }: { status: StampStatus | null | undefined; partialRefund?: boolean }) {
  const t = useT(ordersCopy);
  if (!status || status === 'PENDING_PAYMENT') return null;
  const text = status === 'AWARDED' && partialRefund ? t('stamp.keptPartial') : t(`stamp.${status}`);
  const pending = status === 'PENDING_SYNC' || status === 'PENDING_FULFILLMENT';
  const icon = status === 'AWARDED' ? <IconCheckCircle size={18} /> : pending ? <IconClock size={18} /> : <IconPassport size={18} />;
  return (
    <p className={s.stampLine} data-tone={status === 'AWARDED' ? 'success' : status === 'REVERSED' ? 'danger' : pending ? 'pending' : 'neutral'}>
      <span aria-hidden="true">{icon}</span>
      <span>{text}</span>
    </p>
  );
}
