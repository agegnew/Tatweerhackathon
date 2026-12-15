'use client';

// Optional offer on the online order: only published offers of this business (GET /v1/businesses/{id}/offers), as
// radio cards with "No offer" first. Renders nothing when the business has none (the demo has none until a merchant
// publishes one). The server decides whether the offer applies when the order is placed (422 INELIGIBLE otherwise).
import { useId } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import type { Page } from '@/core/api';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { checkoutCopy } from './copy';
import type { PublicOffer } from './types';
import c from './checkout.module.css';

export function OfferChoice({
  businessId,
  value,
  onChange,
  disabled,
}: {
  businessId: string;
  value: string | null;
  /** The chosen offer, with its terms so the page can estimate the total. */
  onChange: (offerId: string | null, offer: PublicOffer | null) => void;
  disabled?: boolean;
}) {
  const t = useT(checkoutCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const id = useId().replace(/:/g, '');
  const offers = useApi<Page<PublicOffer>>(`/businesses/${businessId}/offers?limit=20`);
  const list = offers.data?.data ?? [];
  if (list.length === 0) return null;

  return (
    <fieldset className={`${u.card} ${u.cardPad} ${c.choice}`} disabled={disabled}>
      <legend className={`${u.h3} ${c.legend}`}>{t('offers.title')}</legend>
      <div className={c.options}>
        <label className={c.option}>
          <input type="radio" name={`${id}-offer`} checked={value === null} onChange={() => onChange(null, null)} />
          <span className={c.optionText}>
            <span className={c.optionTitle}>{t('offers.none')}</span>
          </span>
        </label>
        {list.map((o) => {
          const title = typeof o.title === 'string' ? o.title : pickText(o.title, locale).text;
          const min = o.rules?.minimumSpendMinor;
          return (
            <label key={o.id} className={c.option}>
              <input type="radio" name={`${id}-offer`} checked={value === o.id} onChange={() => onChange(o.id, o)} />
              <span className={c.optionText}>
                <span className={c.optionTitle} dir="auto">
                  {title}
                </span>
                {min ? <span className={`${u.caption} ${u.muted}`}>{t('offers.minimum', { amount: f.money(min) })}</span> : null}
              </span>
            </label>
          );
        })}
      </div>
      <p className={u.hint}>{t('offers.hint')}</p>
    </fieldset>
  );
}
