'use client';

// The server-priced review of a sale (biz-sell §2.1): line rows, subtotal, discount and a large total, all from the
// draft the server returned. Shown in a bottom sheet on phones and inline in the right column on desktop.
import type { Checkout } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { MoneyText, Notice, SkeletonRows } from '@liwa/ui';
import { ActionError, shortLineName, type ErrorContext } from '@/features/orders';
import { sellCopy } from './copy';
import s from './sell.module.css';

export interface ReviewPanelProps {
  draft: Checkout | null;
  /** The draft matches the basket (otherwise a quote is running or needed). */
  fresh: boolean;
  pricing: boolean;
  error: unknown;
  notice: string | null;
  errorContext?: ErrorContext;
}

export function ReviewPanel({ draft, fresh, pricing, error, notice, errorContext }: ReviewPanelProps) {
  const t = useT(sellCopy);
  const f = useFormat();
  return (
    <div className={s.review} aria-busy={pricing || undefined}>
      {notice && (
        <Notice tone="info" live>
          {notice}
        </Notice>
      )}
      {error ? <ActionError error={error} context={errorContext} /> : null}
      {pricing && !fresh ? (
        <>
          <p className={s.muted} role="status">
            {t('pricing')}
          </p>
          <SkeletonRows count={2} height={52} />
        </>
      ) : draft && fresh ? (
        <>
          <ul className={s.lines}>
            {draft.lines.map((l) => (
              <li key={l.id} className={s.line}>
                <span className={s.lineName} dir="auto">
                  {shortLineName(l.name)} ×{l.quantity}
                </span>
                <span className={s.linePaid}>
                  <MoneyText minor={l.paidAllocationMinor} />
                </span>
                <span className={s.lineSub}>
                  {f.money(l.unitPriceMinor)}
                  {l.discountMinor > 0 ? ` · −${f.money(l.discountMinor)}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <dl className={s.totals}>
            <div>
              <dt>{t('subtotal')}</dt>
              <dd>
                <MoneyText minor={draft.money.subtotalMinor} />
              </dd>
            </div>
            {draft.money.discountMinor > 0 && (
              <div>
                <dt>{t('discount')}</dt>
                <dd>
                  −<MoneyText minor={draft.money.discountMinor} />
                </dd>
              </div>
            )}
            <div className={s.grandTotal}>
              <dt>{t('total')}</dt>
              <dd>
                <MoneyText minor={draft.money.totalMinor} />
              </dd>
            </div>
          </dl>
          <p className={s.muted}>{t('serverTotal')}</p>
        </>
      ) : null}
    </div>
  );
}
