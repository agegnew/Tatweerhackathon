'use client';

// /admin/[regionId]/verifications (admin-ops §3.4): applications waiting for review, oldest first, with Load more.
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { Verification } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { ButtonLink, EmptyState, ErrorState, Notice, PageHeader, StatusChip } from '@liwa/ui';
import { IconShield } from '@liwa/ui/icons';
import { adminPath, api } from '@/core/api';
import { useDomainLabel } from '@/core/domain';
import { useWhen } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { AgeText, ListLoading, LoadMore } from '@/core/ui/bits';
import { useList } from '@/core/use-query';
import { rememberBusinesses } from '@/features/businesses';
import { verifyCopy } from './copy';

export function VerificationQueuePage() {
  const t = useT(verifyCopy);
  const w = useWhen();
  const params = useSearchParams();
  const regionName = useRegionName();
  const { regionId, can } = useRegion();
  const list = useList<Verification>(
    `verify-queue:${regionId}`,
    async (cursor, signal) => {
      const res = await api.get<{ data: Verification[]; page?: { nextCursor: string | null } }>(adminPath(regionId, 'verifications'), {
        query: { limit: 50, cursor },
        signal,
      });
      rememberBusinesses(res.data.map((v) => v.business));
      return res;
    },
    { fresh: true },
  );
  const items = list.data ?? [];
  const oldest = items.length > 0 ? items[0].submittedAt : undefined;
  const caughtUp = params.get('done') === '1' && !list.loading && items.length === 0;

  return (
    <div className={u.page}>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle', { region: regionName })}
        badges={
          items.length > 0 ? (
            <span className={`${u.small} ${u.muted}`}>
              {t('waiting', { count: items.length })}
              {oldest ? ` · ${t('oldest', { age: w.relative(oldest) })}` : ''}
            </span>
          ) : undefined
        }
      />
      {caughtUp && <Notice tone="success">{t('caughtUp', { region: regionName })}</Notice>}
      {list.loading ? (
        <ListLoading />
      ) : list.error !== undefined && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<IconShield size={26} />}
          title={t('empty')}
          body={t('emptyBody')}
          action={
            can('region.businesses.verify') ? (
              <ButtonLink href={`/${regionId}/businesses`} variant="secondary">
                {t('seeAll')}
              </ButtonLink>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul className={u.list}>
            {items.map((v) => (
              <QueueRow key={v.id} v={v} />
            ))}
          </ul>
          <LoadMore hasMore={Boolean(list.nextCursor)} loading={list.loadingMore} error={list.moreError} onLoad={list.loadMore} />
        </>
      )}
    </div>
  );
}

function QueueRow({ v }: { v: Verification }) {
  const t = useT(verifyCopy);
  const label = useDomainLabel();
  const w = useWhen();
  const { locale } = useLocale();
  const { regionId } = useRegion();
  const primary = pickText(v.business?.name, locale);
  const secondary = pickText(v.business?.name, locale === 'ar' ? 'en' : 'ar');
  const href = `/${regionId}/verifications/${v.id}`;
  return (
    <li className={u.row}>
      <span className={u.rowMain}>
        <span className={u.rowTitle}>
          <Link href={href} className={u.rowLink} lang={primary.lang}>
            {primary.text || v.businessId.slice(-6)}
          </Link>
          {secondary.text && secondary.text !== primary.text && (
            <span className={u.rowArabic} lang={secondary.lang}>
              {secondary.text}
            </span>
          )}
          <StatusChip family="Verification" value={v.status} label={label('verification', v.status)} size="s" />
        </span>
        <span className={u.rowMeta}>
          {v.business?.category && <span>{label('category', v.business.category)}</span>}
          <span>
            {t('sent', { date: w.when(v.submittedAt) })} (<AgeText value={v.submittedAt} />)
          </span>
          <span>{v.evidenceMediaIds.length > 0 ? t('documents', { count: v.evidenceMediaIds.length }) : t('noDocuments')}</span>
        </span>
      </span>
      <span className={u.rowActions}>
        <ButtonLink href={href} variant="primary" size="s">
          {t('review')}
        </ButtonLink>
      </span>
    </li>
  );
}
