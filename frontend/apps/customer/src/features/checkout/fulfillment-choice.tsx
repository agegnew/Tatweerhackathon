'use client';

// "How you get it" on the online order. Pickup is always offered. Delivery appears only when the branch says it
// delivers (`branch.fulfillment.delivery`, backend gap G1: no branch exposes it today), so the card reads
// "Pickup only for now" instead of inventing delivery coverage. The server re-checks the choice when the order is placed.
import { useId } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import u from '@/core/ui/ui.module.css';
import { checkoutCopy } from './copy';
import type { BranchFulfillment } from './types';
import c from './checkout.module.css';

export type FulfillmentMode = 'PICKUP' | 'MERCHANT_DELIVERY';

export interface FulfillmentChoiceProps {
  branchName: string;
  fulfillment?: BranchFulfillment | null;
  /** The server said delivery is not available (422 FULFILLMENT_UNAVAILABLE): hide it. */
  deliveryRefused?: boolean;
  mode: FulfillmentMode;
  onMode: (mode: FulfillmentMode) => void;
  phone: string;
  onPhone: (phone: string) => void;
  address: string;
  onAddress: (address: string) => void;
  errors: { phone?: string; address?: string };
  disabled?: boolean;
}

export function canDeliver(f: BranchFulfillment | null | undefined): boolean {
  return f?.delivery === true;
}

export function FulfillmentChoice(props: FulfillmentChoiceProps) {
  const { branchName, fulfillment, deliveryRefused, mode, onMode, phone, onPhone, address, onAddress, errors, disabled } = props;
  const t = useT(checkoutCopy);
  const f = useFormat();
  const id = useId().replace(/:/g, '');
  const delivery = canDeliver(fulfillment) && !deliveryRefused;
  const fee = fulfillment?.deliveryFeeMinor ?? 0;

  return (
    <fieldset className={`${u.card} ${u.cardPad} ${c.choice}`} disabled={disabled}>
      <legend className={`${u.h3} ${c.legend}`}>{t('fulfillment.title')}</legend>
      <div className={c.options} role="radiogroup" aria-label={t('fulfillment.title')}>
        <label className={c.option}>
          <input type="radio" name={`${id}-mode`} value="PICKUP" checked={mode === 'PICKUP'} onChange={() => onMode('PICKUP')} />
          <span className={c.optionText}>
            <span className={c.optionTitle}>
              <span>{t('fulfillment.pickup', { branch: branchName })}</span>
              <span className={c.optionPrice}>{t('fulfillment.free')}</span>
            </span>
            <span className={`${u.caption} ${u.muted}`}>{t('fulfillment.pickupBody')}</span>
          </span>
        </label>
        {delivery && (
          <label className={c.option}>
            <input type="radio" name={`${id}-mode`} value="MERCHANT_DELIVERY" checked={mode === 'MERCHANT_DELIVERY'} onChange={() => onMode('MERCHANT_DELIVERY')} />
            <span className={c.optionText}>
              <span className={c.optionTitle}>
                <span>{t('fulfillment.delivery')}</span>
                <span className={`${c.optionPrice} ${u.tabular}`}>{fee > 0 ? f.money(fee) : t('fulfillment.free')}</span>
              </span>
              <span className={`${u.caption} ${u.muted}`}>{t('fulfillment.deliveryBody')}</span>
              {fulfillment?.deliveryArea && (
                <span className={`${u.caption} ${u.muted}`}>{t('fulfillment.deliveryArea', { area: fulfillment.deliveryArea })}</span>
              )}
            </span>
          </label>
        )}
      </div>
      {!delivery && <p className={u.hint}>{t('fulfillment.pickupOnly')}</p>}

      {mode === 'MERCHANT_DELIVERY' && delivery && (
        <div className={u.field}>
          <label className={u.label} htmlFor={`${id}-address`}>
            {t('fulfillment.address')}
          </label>
          <textarea
            id={`${id}-address`}
            className={`${u.input} ${c.textarea}`}
            rows={3}
            maxLength={2000}
            autoComplete="street-address"
            enterKeyHint="next"
            dir="auto"
            required
            value={address}
            aria-invalid={errors.address ? true : undefined}
            aria-describedby={`${id}-address-hint`}
            onChange={(e) => onAddress(e.target.value)}
          />
          <span id={`${id}-address-hint`} className={errors.address ? c.fieldError : u.hint}>
            {errors.address ?? t('fulfillment.addressHint')}
          </span>
        </div>
      )}

      <div className={u.field}>
        <label className={u.label} htmlFor={`${id}-phone`}>
          {mode === 'MERCHANT_DELIVERY' ? t('fulfillment.phoneRequired') : t('fulfillment.phoneOptional')}
        </label>
        <input
          id={`${id}-phone`}
          className={u.input}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          enterKeyHint="done"
          dir="ltr"
          placeholder="05X XXX XXXX"
          required={mode === 'MERCHANT_DELIVERY'}
          value={phone}
          aria-invalid={errors.phone ? true : undefined}
          aria-describedby={`${id}-phone-hint`}
          onChange={(e) => onPhone(e.target.value)}
        />
        <span id={`${id}-phone-hint`} className={errors.phone ? c.fieldError : u.hint}>
          {errors.phone ?? t('fulfillment.phoneHint')}
        </span>
      </div>
    </fieldset>
  );
}
