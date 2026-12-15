'use client';

// /business/[businessId]/offers (biz-engage §3.2): two tabs, "Offers" (default) and "Passport rewards" (?tab=rewards).
// Each tab only exists with its read permission; the section is hidden by the shell when both are missing.
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useT } from '@liwa/i18n';
import { PageHeader, TabPanel, Tabs } from '@liwa/ui';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { ListSkeleton, sharedStyles as sh } from '../shared/ui';
import { RewardsList } from '../rewards/rewards-list';
import { offersCopy } from './copy';
import { OffersList } from './offers-list';

type Tab = 'offers' | 'rewards';
const TABS_ID = 'engage-offers';

export function OffersPage() {
  const t = useT(offersCopy);
  const biz = useBusiness();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const canOffers = biz.canAny('offers.read', 'offers.manage');
  const canRewards = biz.canAny('rewards.read', 'rewards.manage');

  if (!canOffers && !canRewards) return <NoAccess kind="section" section="offers" />;

  const asked: Tab = search.get('tab') === 'rewards' ? 'rewards' : 'offers';
  const tab: Tab = asked === 'rewards' ? (canRewards ? 'rewards' : 'offers') : canOffers ? 'offers' : 'rewards';
  const items = [
    ...(canOffers ? [{ value: 'offers' as const, label: t('tab.offers') }] : []),
    ...(canRewards ? [{ value: 'rewards' as const, label: t('tab.rewards') }] : []),
  ];

  function select(next: Tab) {
    const params = new URLSearchParams(search.toString());
    if (next === 'offers') params.delete('tab');
    else params.set('tab', next);
    const q = params.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  }

  const content =
    tab === 'offers' ? (
      <div className={p.list}>
        <p className={sh.note}>{t('noStacking')}</p>
        <OffersList />
      </div>
    ) : (
      <RewardsList />
    );

  return (
    <div className={p.list}>
      <PageHeader title={t('title')} subtitle={tab === 'offers' ? t('intro') : undefined} />
      {items.length > 1 ? (
        <>
          <Tabs<Tab> id={TABS_ID} items={items} value={tab} onChange={select} label={t('tabsLabel')} />
          <TabPanel tabsId={TABS_ID} value={tab} active>
            {content}
          </TabPanel>
        </>
      ) : (
        content
      )}
    </div>
  );
}

export function OffersPageSkeleton() {
  const t = useT(offersCopy);
  return (
    <div className={p.list}>
      <PageHeader title={t('title')} />
      <ListSkeleton label={t('loading')} count={3} height={132} />
    </div>
  );
}
