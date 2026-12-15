'use client';

// Pieces shared by the review (/pay), the payment (/pay/[checkoutId]) and the receipt: who is paid, what is in the
// sale, and the Review → Pay → Collect steps. Amounts are shown exactly as the API sends them; nothing is computed
// except a line's quantity × unit price, which is how the API defines a line total.
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { cleanName } from '@/core/format';
import { businessArabic, businessPhoto, photoUrl, productPhoto } from '@/core/photos';
import { IconCheck } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { payCopy } from './copy';
import { displayName } from './kit';
import s from './pay.module.css';
import type { Branch, CheckoutLine, CheckoutMoney, PublicBusiness } from './types';

export interface MerchantInfo {
  id: string;
  name: string;
  arabic: string;
  slug?: string;
  photo: ReturnType<typeof businessPhoto>;
  publicContact?: PublicBusiness['publicContact'];
  loaded: boolean;
}

/**
 * The public business (name in the reader's language, photo, contact). `fallbackName` (the checkout link's
 * `businessDisplayName`) shows until it loads, so the merchant is named from the first paint.
 */
export function useMerchant(businessId: string | undefined, fallbackName?: string): MerchantInfo {
  const { locale } = useLocale();
  const biz = useApi<{ data: PublicBusiness }>(businessId ? `/businesses/${encodeURIComponent(businessId)}` : null);
  const b = biz.data?.data;
  const name = b ? displayName(b.name, locale) : cleanName(fallbackName ?? '');
  return {
    id: businessId ?? '',
    name,
    arabic: b ? businessArabic({ slug: b.slug, name: typeof b.name === 'string' ? undefined : { ar: b.name.ar } }) : '',
    slug: b?.slug,
    photo: businessPhoto(b ? { slug: b.slug, name: typeof b.name === 'string' ? b.name : { en: b.name.en } } : undefined),
    publicContact: b?.publicContact,
    loaded: Boolean(b) || Boolean(biz.error),
  };
}

/** Branch name: `branchDisplayName` from the checkout when the API sends it (B1), else the public branch list. */
export function useBranchName(businessId: string | undefined, branchId: string | undefined, given?: string | null): string {
  const { locale } = useLocale();
  const need = !given && businessId && branchId;
  const branches = useApi<{ data: Branch[] }>(need ? `/businesses/${encodeURIComponent(businessId)}/branches` : null);
  if (given) return given;
  const b = branches.data?.data.find((x) => x.id === branchId);
  return b ? displayName(b.name, locale) : '';
}

export function MerchantHeader({ merchant, branch }: { merchant: MerchantInfo; branch?: string }) {
  return (
    <div className={s.merchant}>
      {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
      <img className={s.merchantPhoto} src={photoUrl(merchant.photo, 'sm')} alt="" />
      <span className={s.merchantText}>
        {merchant.name ? (
          <span className={s.merchantName} dir="auto">
            {merchant.name}
          </span>
        ) : (
          <span className={u.skeleton} style={{ height: 20, width: 140 }} />
        )}
        {(merchant.arabic || branch) && (
          <span className={`${u.small} ${u.muted}`}>
            {merchant.arabic && merchant.arabic !== merchant.name && (
              <span lang="ar" dir="rtl">
                {merchant.arabic}
              </span>
            )}
            {merchant.arabic && merchant.arabic !== merchant.name && branch ? ' · ' : null}
            {branch && <span dir="auto">{branch}</span>}
          </span>
        )}
      </span>
    </div>
  );
}

export function SaleLines({ lines, money, label }: { lines: CheckoutLine[]; money: CheckoutMoney; label: string }) {
  const t = useT(payCopy);
  const f = useFormat();
  const extras = money.discountMinor > 0 || money.deliveryMinor > 0 || money.feeMinor > 0;
  return (
    <>
      <ul className={u.lines} aria-label={label}>
        {lines.map((l) => {
          const name = cleanName(l.name);
          return (
            <li key={l.id} className={u.lineItem}>
              {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
              <img className={u.thumb} src={photoUrl(productPhoto(l.name), 'sm')} alt="" />
              <span className={u.stack} style={{ gap: 0, minWidth: 0 }}>
                <span style={{ fontWeight: 500 }} dir="auto">
                  {name}
                </span>
                <span className={`${u.caption} ${u.muted}`}>{t('quantity', { count: l.quantity })}</span>
              </span>
              <span className={s.lineEnd}>
                <span className={u.tabular}>{f.money(l.unitPriceMinor * l.quantity)}</span>
                {l.discountMinor > 0 && <span className={`${s.lineSub} ${u.tabular}`}>{t('lineDiscount', { amount: f.money(l.discountMinor) })}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      {extras && (
        <div className={s.sums}>
          <span className={s.sumRow}>
            <span>{t('subtotal')}</span>
            <span className={u.tabular}>{f.money(money.subtotalMinor)}</span>
          </span>
          {money.discountMinor > 0 && (
            <span className={s.sumRow}>
              <span>{t('discount')}</span>
              <span className={u.tabular}>{t('lineDiscount', { amount: f.money(money.discountMinor) })}</span>
            </span>
          )}
          {money.deliveryMinor > 0 && (
            <span className={s.sumRow}>
              <span>{t('delivery')}</span>
              <span className={u.tabular}>{f.money(money.deliveryMinor)}</span>
            </span>
          )}
          {money.feeMinor > 0 && (
            <span className={s.sumRow}>
              <span>{t('fee')}</span>
              <span className={u.tabular}>{f.money(money.feeMinor)}</span>
            </span>
          )}
        </div>
      )}
      <div className={u.total}>
        <span>{t('total')}</span>
        <span className={u.totalAmount}>{f.money(money.totalMinor)}</span>
      </div>
    </>
  );
}

/** Review ✓ → Pay → Collect. `at`: 1 while paying, 2 once paid. */
export function PaySteps({ at }: { at: 1 | 2 | 3 }) {
  const t = useT(payCopy);
  const steps = [t('steps.review'), t('steps.pay'), t('steps.collect')];
  return (
    <ol className={s.progress} aria-label={t('steps.label')}>
      {steps.map((label, i) => (
        <li key={label} className={i < at ? s.stepDone : i === at ? s.stepCurrent : undefined} aria-current={i === at ? 'step' : undefined}>
          <span className={s.dot}>{i < at ? <IconCheck size={14} /> : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}
