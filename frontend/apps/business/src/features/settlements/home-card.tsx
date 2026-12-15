'use client';

// Home card "Liwa Box payouts" (biz-money, composed by the Home route): what is waiting and ready over the latest
// statements, simulated. Renders nothing without finance.read, while loading, on error or when there are none.
import { useFormat, useT } from '@liwa/i18n';
import { ButtonLink } from '@liwa/ui';
import { IconWallet } from '@liwa/ui/icons';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { SimBadge, fetchSettlementsPage } from '@/features/money';
import { settleCopy } from './copy';
import { summarize } from './summary';
import s from './settlements.module.css';

export function SimulatedSettlementsCard() {
  const t = useT(settleCopy);
  const fmt = useFormat();
  const { businessId, can } = useBusiness();
  const allowed = can('finance.read');
  const query = useBusinessQuery(allowed ? ['settlements-home'] : null, (signal) => fetchSettlementsPage(businessId, null, signal), { refetchOnFocus: true });
  const items = query.data?.items ?? [];
  if (!allowed || items.length === 0) return null;
  const totals = summarize(items);
  const lines = [
    totals.PENDING.count > 0 ? t('homeWaiting', { amount: fmt.money(totals.PENDING.minor) }) : null,
    totals.ELIGIBLE.count > 0 ? t('homeReady', { amount: fmt.money(totals.ELIGIBLE.minor) }) : null,
    totals.HELD.count > 0 ? t('homeHeld', { count: totals.HELD.count }) : null,
  ].filter((x): x is string => x !== null);
  if (lines.length === 0) return null;
  return (
    <section className={p.card} aria-labelledby="home-settlements-title">
      <div className={p.stackTight}>
        <h2 id="home-settlements-title" className={s.homeTitle}>
          <IconWallet size={20} aria-hidden="true" />
          {t('homeTitle')}
          <SimBadge size="s" />
        </h2>
        <ul className={s.homeLines}>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <ButtonLink href={`/${businessId}/settlements`} variant="secondary" block>
        {t('homeOpen')}
      </ButtonLink>
    </section>
  );
}
