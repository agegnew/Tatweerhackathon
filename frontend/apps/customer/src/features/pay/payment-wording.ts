'use client';

// How a payment is described (FE-017 "merchant-confirmed versus provider-verified", cust-pay §3.9). The method comes
// from the payment attempt on /pay, or from `order.paymentMethod` on the order pages when the API sends it.
import { useCallback } from 'react';
import { useT } from '@liwa/i18n';
import { payCopy } from './copy';

export type PaymentWordingKey =
  | 'SIMULATED_DEMO_WALLET'
  | 'SIMULATED_CARD'
  | 'SIMULATED'
  | 'MERCHANT_CONFIRMED_CASH'
  | 'MERCHANT_CONFIRMED_EXTERNAL_CARD'
  | 'MERCHANT_CONFIRMED'
  | 'PROVIDER_VERIFIED'
  | 'other';

/** Pure: which wording applies to an assurance + method pair. */
export function paymentWordingKey(assurance: string | undefined, method: string | undefined): PaymentWordingKey {
  if (assurance === 'PROVIDER_VERIFIED') return 'PROVIDER_VERIFIED';
  if (assurance === 'SIMULATED') {
    if (method === 'DEMO_WALLET') return 'SIMULATED_DEMO_WALLET';
    if (method === 'PROVIDER_CARD' || method === 'APPLE_PAY' || method === 'GOOGLE_PAY') return 'SIMULATED_CARD';
    return 'SIMULATED';
  }
  if (assurance === 'MERCHANT_CONFIRMED') {
    if (method === 'CASH') return 'MERCHANT_CONFIRMED_CASH';
    if (method === 'EXTERNAL_CARD') return 'MERCHANT_CONFIRMED_EXTERNAL_CARD';
    return 'MERCHANT_CONFIRMED';
  }
  return 'other';
}

/** `(assurance, method) => "Cash, confirmed by the merchant"` in the current language. */
export function usePaymentWording(): (assurance: string | undefined, method: string | undefined) => string {
  const t = useT(payCopy);
  return useCallback((assurance, method) => t(`payment.${paymentWordingKey(assurance, method)}`), [t]);
}
