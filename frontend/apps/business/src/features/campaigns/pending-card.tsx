'use client';

// Home card "N campaign invitations waiting" (biz-money §2.1 Home card, FE-035). Composed by the Home route into
// <HomePage cards/>. Renders nothing without campaigns.read, while loading, on error, or when nothing waits: Home
// never shows a dead card. One invitation opens its terms; more open the Campaigns list.
import { useT } from '@liwa/i18n';
import { ButtonLink } from '@liwa/ui';
import { IconGift } from '@liwa/ui/icons';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { campCopy } from './copy';
import { usePendingCampaigns } from './use-campaigns';
import s from './campaigns.module.css';

export function PendingCampaignsCard() {
  const t = useT(campCopy);
  const { businessId } = useBusiness();
  const { allowed, count, firstId } = usePendingCampaigns();
  if (!allowed || count === 0) return null;
  const href = count === 1 && firstId ? `/${businessId}/campaigns/${firstId}` : `/${businessId}/campaigns`;
  return (
    <section className={p.card} aria-labelledby="home-campaigns-title">
      <div className={p.stackTight}>
        <h2 id="home-campaigns-title" className={s.homeTitle}>
          <IconGift size={20} aria-hidden="true" />
          {t('home.waiting', { count })}
        </h2>
        <p className={`${p.muted} ${p.small}`}>{t('home.body')}</p>
      </div>
      <ButtonLink href={href} variant="primary" block>
        {t('home.review')}
      </ButtonLink>
    </section>
  );
}
