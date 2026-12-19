'use client';

// /business/[businessId]/seasons: what customers can book ahead from this shop (Bishara, Tanbeet kits, champion
// dates, made to order), with how full each one is and how many orders wait for an answer.
import { useFormat, useT } from '@liwa/i18n';
import { ButtonLink, EmptyState, ErrorState, Notice, PageHeader, StatusChip, type Tone } from '@liwa/ui';
import { IconCalendar, IconPlus } from '@liwa/ui/icons';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { ItemList, ItemRow, ListSkeleton, NotVerifiedNote } from '@/features/engage';
import { fetchOffers, localized, type OfferStatus, type SeasonOffer } from './api';
import { seasonsCopy } from './copy';
import { KindMark } from './kind-mark';

export const OFFER_TONE: Record<OfferStatus, Tone> = { OPEN: 'success', PAUSED: 'pending', READY: 'info', CLOSED: 'ended' };

export function SeasonsPage() {
  const t = useT(seasonsCopy);
  const biz = useBusiness();
  const canRead = biz.can('offers.read');
  const canManage = biz.can('offers.manage');
  const offers = useBusinessQuery(canRead ? ['seasons', 'offers'] : null, (signal) => fetchOffers(biz.businessId, signal), { refetchOnFocus: true });
  const base = `/${biz.businessId}/seasons`;

  if (!canRead) return <NoAccess kind="section" section="seasons" />;

  const newButton = canManage ? (
    <ButtonLink href={`${base}/new`} variant="primary" size="l" iconStart={<IconPlus size={20} />}>
      {t('new')}
    </ButtonLink>
  ) : null;

  let body;
  if (offers.loading && !offers.data) body = <ListSkeleton label={t('loading')} count={3} height={112} />;
  else if (offers.error && !offers.data) body = <ErrorState error={offers.error} title={t('loadFailed')} onRetry={offers.reload} />;
  else if ((offers.data ?? []).length === 0)
    body = (
      <EmptyState
        icon={<IconCalendar size={26} />}
        title={t('emptyTitle')}
        body={t('emptyBody')}
        action={
          canManage ? (
            <ButtonLink href={`${base}/new`} variant="primary">
              {t('new')}
            </ButtonLink>
          ) : undefined
        }
      />
    );
  else
    body = (
      <>
        <ItemList label={t('title')}>
          {(offers.data ?? []).map((o) => (
            <OfferRow key={o.id} offer={o} href={`${base}/${o.id}`} />
          ))}
        </ItemList>
        <Notice tone="info">{t('simulated')}</Notice>
      </>
    );

  return (
    <div className={p.list} data-action-bar={newButton ? '' : undefined}>
      <PageHeader title={t('title')} />
      <NotVerifiedNote />
      {body}
      {newButton && (offers.data ?? []).length > 0 && <div className={p.actionBar}>{newButton}</div>}
    </div>
  );

}

function OfferRow({ offer: o, href }: { offer: SeasonOffer; href: string }) {
  const t = useT(seasonsCopy);
  const f = useFormat();
  const waiting = o.counts.BOOKED ?? 0;
  return (
    <ItemRow
      href={href}
      media={<KindMark kind={o.kind} />}
      title={localized(o.title, f.locale)}
      titleLang={f.locale === 'ar' && o.title.ar ? 'ar' : 'en'}
      status={<StatusChip tone={OFFER_TONE[o.status]} label={t(`status.${o.status}`)} size="s" />}
      lines={[
        `${t(`kind.${o.kind}`)} · ${t('window', { start: f.date(o.windowStart, 'short'), end: f.date(o.windowEnd, 'short') })}`,
        `${t('booked', { booked: o.booked, capacity: o.capacity })} · ${t('deposit', { amount: f.money(o.depositMinor) })}`,
        o.kind === 'MADE_TO_ORDER' && waiting > 0 ? <strong key="w">{t('waiting', { count: waiting })}</strong> : null,
      ]}
    />
  );
}

export function SeasonsPageSkeleton() {
  const t = useT(seasonsCopy);
  return (
    <div className={p.list}>
      <PageHeader title={t('title')} />
      <ListSkeleton label={t('loading')} count={3} height={112} />
    </div>
  );
}
