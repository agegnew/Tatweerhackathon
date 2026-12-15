'use client';

// "How do you want to pay?" (cust-pay §2.2): radio cards built only from `checkout.allowedMethods`, the demo wallet only
// when it can really pay (signed in, bound as a user, wallet answered). A wallet without enough test money stays
// visible but disabled, with a link to add test money.
import Link from 'next/link';
import type { ComponentType } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { IconBag, IconStore, IconWallet } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { payCopy } from './copy';
import type { MethodOption } from './pay-state';
import s from './pay.module.css';
import type { PaymentMethod } from './types';

function IconCard({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <path d="M3 10h18M7 15h3" />
    </svg>
  );
}

function IconCash({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="2.5" y="6.5" width="19" height="11" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6 9.5v5M18 9.5v5" />
    </svg>
  );
}

const ICONS: Record<PaymentMethod, ComponentType<{ size?: number }>> = {
  DEMO_WALLET: IconWallet,
  PROVIDER_CARD: IconCard,
  APPLE_PAY: IconBag,
  GOOGLE_PAY: IconBag,
  CASH: IconCash,
  EXTERNAL_CARD: IconStore,
};

/** The icon of a payment method (also used by the waiting view). */
export function MethodIcon({ method, size = 22 }: { method: string; size?: number }) {
  const Icon = ICONS[method as PaymentMethod] ?? IconCard;
  return <Icon size={size} />;
}

export interface MethodPickerProps {
  options: MethodOption[];
  value: PaymentMethod | null;
  onChange: (method: PaymentMethod) => void;
  walletBalanceMinor?: number;
  /** Where "Add test money" goes: the wallet, with a way back to this payment. */
  addMoneyHref?: string;
  disabled?: boolean;
}

export function MethodPicker({ options, value, onChange, walletBalanceMinor, addMoneyHref = '/wallet', disabled }: MethodPickerProps) {
  const t = useT(payCopy);
  const f = useFormat();
  const lowWallet = options.find((o) => o.method === 'DEMO_WALLET' && o.disabled);

  return (
    <fieldset className={s.methods} disabled={disabled}>
      <legend className={s.legend}>{t('choose.title')}</legend>
      {options.map(({ method, disabled: off }) => {
        return (
          <label key={method} className={s.method}>
            <input type="radio" name="pay-method" value={method} checked={value === method} disabled={off} onChange={() => onChange(method)} />
            <span className={s.methodIcon} aria-hidden="true">
              <MethodIcon method={method} />
            </span>
            <span className={s.methodText}>
              <span className={s.methodName}>{t(`method.${method}`)}</span>
              <span className={s.methodHint}>
                {method === 'DEMO_WALLET'
                  ? off
                    ? t('choose.walletLow')
                    : t('methodHint.DEMO_WALLET', { balance: f.money(walletBalanceMinor ?? 0) })
                  : t(`methodHint.${method}`)}
              </span>
            </span>
            <span className={s.radio} aria-hidden="true" />
          </label>
        );
      })}
      {lowWallet && (
        <p className={s.walletLow}>
          <span className={u.muted}>{t('methodHint.DEMO_WALLET', { balance: f.money(walletBalanceMinor ?? 0) })}</span>
          <Link className={`${u.link} ${s.tapText}`} href={addMoneyHref}>
            {t('choose.addTestMoney')}
          </Link>
        </p>
      )}
    </fieldset>
  );
}
