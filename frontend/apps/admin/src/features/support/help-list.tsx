'use client';

// The "Help requests" tab (admin-ops §3.8): open requests, oldest first. Descriptions arrive masked and clipped.
import Link from 'next/link';
import type { SupportCase } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { ButtonLink, EmptyState, ErrorState, Notice, StatusChip } from '@liwa/ui';
import { IconMail } from '@liwa/ui/icons';
import { adminPath, api } from '@/core/api';
import { useDomainLabel } from '@/core/domain';
import { useRegion } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { ListLoading, LoadMore } from '@/core/ui/bits';
import { useList } from '@/core/use-query';
import { knownBusinessName } from '@/features/businesses';
import { supportCopy } from './copy';

export function useHelpList() {
  const { regionId, can } = useRegion();
  return useList<SupportCase>(
    can('region.support.read') ? `help:${regionId}` : null,
    (cursor, signal) => api.get<{ data: SupportCase[]; page?: { nextCursor: string | null } }>(adminPath(regionId, 'support-cases'), { query: { limit: 50, cursor }, signal }),
    { fresh: true },
  );
}

export function HelpRequestsList({ list }: { list: ReturnType<typeof useHelpList> }) {
  const t = useT(supportCopy);
  const { can } = useRegion();
  return (
    <div className={u.stack}>
      {!can('region.support.manage') && <Notice tone="info">{t('readOnly')}</Notice>}
      {list.loading ? (
        <ListLoading />
      ) : list.error !== undefined && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : !list.data || list.data.length === 0 ? (
        <EmptyState icon={<IconMail size={26} />} title={t('empty')} body={t('emptyBody')} />
      ) : (
        <>
          <ul className={u.list}>
            {list.data.map((c) => (
              <HelpRow key={c.id} c={c} />
            ))}
          </ul>
          <LoadMore hasMore={Boolean(list.nextCursor)} loading={list.loadingMore} error={list.moreError} onLoad={list.loadMore} />
        </>
      )}
    </div>
  );
}

function HelpRow({ c }: { c: SupportCase }) {
  const t = useT(supportCopy);
  const label = useDomainLabel();
  const { locale } = useLocale();
  const { regionId } = useRegion();
  const href = `/${regionId}/moderation/help/${c.id}`;
  const bizName = knownBusinessName(c.businessId);
  return (
    <li className={u.row}>
      <span className={u.rowMain}>
        <span className={u.rowTitle}>
          <Link href={href} className={u.rowLink}>
            {label('helpKind', c.kind)}
          </Link>
          <StatusChip family="SupportCase" value={c.status} label={label('helpStatus', c.status)} size="s" />
        </span>
        <span className={`${u.small} ${u.clamp2}`} dir="auto">
          {c.description}
        </span>
        <span className={u.rowMeta}>
          {c.orderId && <bdi>{t('order', { suffix: c.orderId.slice(-6) })}</bdi>}
          {c.businessId && <span>{bizName ? pickText(bizName, locale).text : t('business', { suffix: c.businessId.slice(-6) })}</span>}
        </span>
      </span>
      <span className={u.rowActions}>
        <ButtonLink href={href} variant="secondary" size="s">
          {t('open')}
        </ButtonLink>
      </span>
    </li>
  );
}
