'use client';

// /admin/[regionId]/businesses (admin-ops §3.6): every business of the region in any status, with filter chips, a name
// search and row actions (Suspend… on verified, Reinstate… on suspended). Coded against
// GET /v1/admin/regions/{r}/businesses; while a server doesn't have that route yet (404 "Cannot GET"), it falls back to
// the public verified list, the review queue and suspensions derived from the activity log.
import Link from 'next/link';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { listAdminBusinesses, type AdminBusiness, type AuditEvent, type Business, type Verification } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { Button, EmptyState, ErrorState, Notice, PageHeader, SearchField, StatusChip } from '@liwa/ui';
import { IconBuilding } from '@liwa/ui/icons';
import { adminPath, api, isRouteMissing } from '@/core/api';
import { useDomainLabel } from '@/core/domain';
import { useWhen } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { FilterChips, ListLoading, LoadMore } from '@/core/ui/bits';
import { useList, useQuery } from '@/core/use-query';
import { BusinessStatusDialog, type StatusAction } from './business-actions';
import { businessesCopy } from './copy';
import { rememberBusinesses } from './names';

type Filter = 'all' | 'VERIFIED' | 'PENDING_REVIEW' | 'CHANGES' | 'REJECTED' | 'SUSPENDED' | 'DRAFT' | 'ARCHIVED';
const FILTERS: Filter[] = ['all', 'VERIFIED', 'PENDING_REVIEW', 'CHANGES', 'REJECTED', 'SUSPENDED', 'DRAFT', 'ARCHIVED'];
const FALLBACK_FILTERS: Filter[] = ['VERIFIED', 'PENDING_REVIEW', 'SUSPENDED'];

/** A row in either mode (fallback rows may lack a name or dates). */
interface Row {
  id: string;
  name: Business['name'] | null;
  category?: string;
  status: Business['status'];
  isDemo?: boolean;
  createdAt?: string;
  latest?: AdminBusiness['latestVerification'];
  /** Fallback (audit-derived) suspensions: the reason written at the time. */
  reason?: string;
}

function toRow(b: AdminBusiness | Business): Row {
  return {
    id: b.id,
    name: b.name,
    category: b.category,
    status: b.status,
    isDemo: b.isDemo,
    createdAt: 'createdAt' in b ? b.createdAt : undefined,
    latest: 'latestVerification' in b ? b.latestVerification : undefined,
  };
}

function queryFor(filter: Filter): { status?: Business['status']; verificationStatus?: Verification['status'] } {
  if (filter === 'all') return {};
  if (filter === 'CHANGES') return { status: 'DRAFT', verificationStatus: 'NEEDS_INFORMATION' };
  return { status: filter };
}

export function BusinessesPage() {
  const t = useT(businessesCopy);
  const regionName = useRegionName();
  const { regionId } = useRegion();
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const q = useDeferredValue(search.trim());
  const [fallback, setFallback] = useState(false);

  const full = useList<Row>(
    fallback ? null : `biz:${regionId}:${filter}:${q}`,
    async (cursor, signal) => {
      try {
        const res = await listAdminBusinesses(regionId, { ...queryFor(filter), q: q || undefined, cursor, limit: 50 }, { signal });
        rememberBusinesses(res.data);
        return { data: res.data.map(toRow), page: res.page };
      } catch (err) {
        if (isRouteMissing(err)) {
          setFallback(true);
          if (filter === 'all') setFilter('VERIFIED');
        }
        throw err;
      }
    },
  );

  return (
    <div className={u.page}>
      <PageHeader title={t('title')} subtitle={t('subtitle', { region: regionName })} />
      <div className={u.stack}>
        <SearchField label={t('search')} placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <FilterChips<Filter>
          label={t('filters')}
          value={filter}
          onChange={setFilter}
          options={(fallback ? FALLBACK_FILTERS : FILTERS).map((f) => ({ value: f, label: t(`filter.${f}`) }))}
        />
      </div>
      {fallback ? (
        <FallbackList filter={filter} q={q} />
      ) : (
        <RowList
          rows={full.data}
          loading={full.loading}
          error={full.error}
          reload={full.reload}
          emptyText={filter === 'all' && !q ? t('emptyAll') : t('empty')}
          setRows={full.setItems}
          more={<LoadMore hasMore={Boolean(full.nextCursor)} loading={full.loadingMore} error={full.moreError} onLoad={full.loadMore} />}
        />
      )}
    </div>
  );
}

/** Until the admin list exists: public verified businesses, the review queue, and suspensions from the activity log. */
function FallbackList({ filter, q }: { filter: Filter; q: string }) {
  const t = useT(businessesCopy);
  const { regionId, can } = useRegion();
  const verified = useList<Row>(
    filter === 'VERIFIED' ? `pub-biz:${regionId}:${q}` : null,
    async (cursor, signal) => {
      const res = await api.get<{ data: Business[]; page?: { nextCursor: string | null } }>('/businesses', {
        query: { regionId, q: q || undefined, cursor, limit: 50 },
        signal,
      });
      rememberBusinesses(res.data);
      return { data: res.data.map(toRow), page: res.page };
    },
  );
  const pending = useQuery<Row[]>(filter === 'PENDING_REVIEW' && can('region.businesses.verify') ? `fb-pending:${regionId}` : null, async (signal) => {
    const res = await api.get<{ data: Verification[] }>(adminPath(regionId, 'verifications'), { query: { limit: 100 }, signal });
    rememberBusinesses(res.data.map((v) => v.business));
    return res.data
      .filter((v) => v.business)
      .map((v) => ({ ...toRow(v.business!), latest: { id: v.id, status: v.status, submittedAt: v.submittedAt } }));
  });
  const suspended = useQuery<Row[]>(filter === 'SUSPENDED' && can('region.audit.read') ? `fb-suspended:${regionId}` : null, async (signal) => {
    const entries: AuditEvent[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i++) {
      const res = await api.get<{ data: AuditEvent[]; page?: { nextCursor: string | null } }>(adminPath(regionId, 'audit'), { query: { limit: 100, cursor }, signal });
      entries.push(...res.data);
      if (!res.page?.nextCursor) break;
      cursor = res.page.nextCursor;
    }
    // Newest first: the first business.suspended / business.reinstated per business decides its state.
    const seen = new Map<string, AuditEvent>();
    for (const e of entries) {
      if ((e.action === 'business.suspended' || e.action === 'business.reinstated') && e.resourceId && !seen.has(e.resourceId)) seen.set(e.resourceId, e);
    }
    return [...seen.values()]
      .filter((e) => e.action === 'business.suspended')
      .map((e) => ({ id: e.resourceId!, name: null, status: 'SUSPENDED' as const, reason: e.reason, createdAt: undefined }));
  });

  const filterRows = (rows: Row[] | undefined) =>
    q && rows ? rows.filter((r) => !r.name || `${r.name.en} ${r.name.ar ?? ''}`.toLowerCase().includes(q.toLowerCase())) : rows;

  return (
    <>
      <Notice tone="info">{filter === 'SUSPENDED' ? t('fallbackSuspended') : t('fallback')}</Notice>
      {filter === 'VERIFIED' && (
        <RowList
          rows={verified.data}
          loading={verified.loading}
          error={verified.error}
          reload={verified.reload}
          emptyText={t('empty')}
          setRows={verified.setItems}
          more={<LoadMore hasMore={Boolean(verified.nextCursor)} loading={verified.loadingMore} error={verified.moreError} onLoad={verified.loadMore} />}
        />
      )}
      {filter === 'PENDING_REVIEW' && (
        <RowList
          rows={filterRows(pending.data)}
          loading={pending.loading}
          error={pending.error}
          reload={pending.reload}
          emptyText={t('empty')}
          setRows={(fn) => pending.setData((cur) => (cur ? fn(cur) : cur))}
        />
      )}
      {filter === 'SUSPENDED' && (
        <RowList
          rows={filterRows(suspended.data)}
          loading={suspended.loading}
          error={suspended.error}
          reload={suspended.reload}
          emptyText={t('empty')}
          setRows={(fn) => suspended.setData((cur) => (cur ? fn(cur) : cur))}
        />
      )}
    </>
  );
}

function RowList({
  rows,
  loading,
  error,
  reload,
  emptyText,
  setRows,
  more,
}: {
  rows: Row[] | undefined;
  loading: boolean;
  error: unknown;
  reload: () => void;
  emptyText: string;
  setRows: (update: (rows: Row[]) => Row[]) => void;
  more?: ReactNode;
}) {
  const [dialog, setDialog] = useState<{ action: StatusAction; row: Row } | null>(null);
  const { locale } = useLocale();
  const t = useT(businessesCopy);

  if (loading) return <ListLoading />;
  if (error !== undefined && !rows) {
    if (isRouteMissing(error)) return <ListLoading />;
    return <ErrorState error={error} onRetry={reload} />;
  }
  if (!rows || rows.length === 0) return <EmptyState icon={<IconBuilding size={26} />} title={emptyText} />;

  const nameOf = (r: Row) => (r.name ? pickText(r.name, locale).text : t('unknownName', { suffix: r.id.slice(-6) }));
  return (
    <>
      <ul className={u.list}>
        {rows.map((row) => (
          <BusinessRow key={row.id} row={row} onAction={(action) => setDialog({ action, row })} />
        ))}
      </ul>
      {more}
      {dialog && (
        <BusinessStatusDialog
          action={dialog.action}
          business={{ id: dialog.row.id, name: dialog.row.name ?? nameOf(dialog.row) }}
          onClose={() => setDialog(null)}
          onDone={(updated) => {
            if (updated) setRows((list) => list.map((r) => (r.id === updated.id ? { ...r, status: updated.status, reason: undefined } : r)));
            else reload();
          }}
        />
      )}
    </>
  );
}

function BusinessRow({ row, onAction }: { row: Row; onAction: (a: StatusAction) => void }) {
  const t = useT(businessesCopy);
  const label = useDomainLabel();
  const w = useWhen();
  const { locale } = useLocale();
  const { regionId, can } = useRegion();
  const canSuspend = can('region.businesses.suspend');
  const primary = row.name ? pickText(row.name, locale) : null;
  const secondary = row.name ? pickText(row.name, locale === 'ar' ? 'en' : 'ar') : null;
  const name = primary?.text || t('unknownName', { suffix: row.id.slice(-6) });
  const latest = row.latest;
  const decidedAt = latest?.reviewedAt ?? latest?.submittedAt;

  return (
    <li className={u.row}>
      <span className={u.rowMain}>
        <span className={u.rowTitle}>
          <Link href={`/${regionId}/businesses/${row.id}`} className={u.rowLink} lang={primary?.lang}>
            {name}
          </Link>
          {secondary?.text && secondary.text !== name && (
            <span className={u.rowArabic} lang={secondary.lang}>
              {secondary.text}
            </span>
          )}
          <StatusChip family="Business" value={row.status} label={label('business', row.status)} size="s" />
          {row.isDemo && <StatusChip tone="simulated" label={t('demo')} size="s" />}
        </span>
        <span className={u.rowMeta}>
          {row.category && <span>{label('category', row.category)}</span>}
          {latest && decidedAt && <span>{t(`lastDecision.${latest.status}`, { date: w.day(decidedAt) })}</span>}
          {!latest && row.createdAt && <span>{t('since', { date: w.day(row.createdAt, true) })}</span>}
        </span>
        {row.reason && (
          <span className={`${u.small} ${u.clamp2}`} dir="auto">
            “{row.reason}”
          </span>
        )}
      </span>
      {canSuspend && (row.status === 'VERIFIED' || row.status === 'SUSPENDED') && (
        <span className={u.rowActions}>
          {row.status === 'VERIFIED' ? (
            <Button variant="secondary" size="s" onClick={() => onAction('suspend')}>
              {t('suspendShort')}
            </Button>
          ) : (
            <Button variant="secondary" size="s" onClick={() => onAction('reinstate')}>
              {t('reinstateShort')}
            </Button>
          )}
        </span>
      )}
    </li>
  );
}
