'use client';

// The order wording the orders pages share: status, money, fulfilment and channel labels, plus the payment
// line (assurance + method, from '@/features/pay', followed by the money status when it changed after payment).
import { useCallback } from 'react';
import { useT } from '@liwa/i18n';
import { usePaymentWording } from '@/features/pay';
import { ordersCopy } from './copy';

export interface OrderLabels {
  /** "Cash, confirmed by the merchant", plus " · Partly refunded" when the money changed after payment. */
  payment: (order: { assurance?: string; paymentMethod?: string; financialStatus?: string }, method?: string) => string;
  status: (status: string) => string;
  financial: (status: string) => string;
  fulfillment: (status: string) => string;
  channel: (channel: string) => string;
}

const humanize = (v: string) => v.charAt(0) + v.slice(1).toLowerCase().replaceAll('_', ' ');

/** All the order wording in the current language. Unknown enum values are humanized, never shown raw. */
export function useOrderLabels(): OrderLabels {
  const t = useT(ordersCopy);
  const wording = usePaymentWording();
  const pick = useCallback(
    (group: 'status' | 'financial' | 'fulfillment', value: string) => {
      const key = `${group}.${value}`;
      const out = t(key as Parameters<typeof t>[0]);
      return out === key ? humanize(value) : out;
    },
    [t],
  );
  return {
    payment: (order, method) => {
      const base = wording(order.assurance, method ?? order.paymentMethod);
      const fin = order.financialStatus;
      return fin && fin !== 'PAID' ? t('paymentWithStatus', { payment: base, status: pick('financial', fin) }) : base;
    },
    status: (s) => pick('status', s),
    financial: (s) => pick('financial', s),
    fulfillment: (s) => pick('fulfillment', s),
    channel: (c) => t(c === 'IN_STORE' || c === 'ONLINE' || c === 'BOX' ? `channel.${c}` : 'channel.other'),
  };
}
