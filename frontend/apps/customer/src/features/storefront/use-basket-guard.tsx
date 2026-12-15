'use client';

// One order holds one shop. Adding from another shop asks first, in an in-app sheet (never window.confirm):
// "Start a new order?" → Replace order / Keep my order. Shared by the store and product pages.
import { useState, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { useCart } from '@/core/cart';
import { ConfirmSheet } from '@/core/ui/sheet';
import { storefrontCopy } from './copy';

export function useBasketGuard(businessId: string): { guard: (apply: () => void) => void; sheet: ReactNode } {
  const t = useT(storefrontCopy);
  const basket = useCart();
  const [pending, setPending] = useState<{ apply: () => void; shop: string } | null>(null);

  const guard = (apply: () => void) => {
    if (basket && basket.businessId !== businessId && basket.lines.length > 0) setPending({ apply, shop: basket.businessName });
    else apply();
  };

  const sheet = (
    <ConfirmSheet
      open={pending !== null}
      onClose={() => setPending(null)}
      title={t('replace.title')}
      body={t('replace.body', { shop: pending?.shop ?? '' })}
      confirmLabel={t('replace.confirm')}
      cancelLabel={t('replace.keep')}
      tone="danger"
      onConfirm={() => {
        pending?.apply();
        setPending(null);
      }}
    />
  );

  return { guard, sheet };
}
