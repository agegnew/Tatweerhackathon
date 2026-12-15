'use client';

// /business/[businessId]/catalog (biz-catalog §2.1, FE-010): every product at a glance — status, price, stock in
// scope, what's missing — with a client-side filter and search (the API has none), a location choice when the member
// covers several, and "Add product" (?add=1 opens the sheet, so Home can deep-link it). Data refreshes on focus:
// stock moves in the background as sales happen.
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useT } from '@liwa/i18n';
import { Button, ButtonLink, EmptyState, ErrorState, LoadingArea, Notice, PageHeader, SearchField, SkeletonRows, TextLink } from '@liwa/ui';
import { IconCube, IconPlus, IconShield } from '@liwa/ui/icons';
import { errorCode, errorStatus } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { AddProductSheet } from './add-product-sheet';
import { fetchCatalog, fetchStock } from './catalog-api';
import { catalogCopy } from './copy';
import { QuickPicker } from './fields';
import { matchesSearch, type ProductStatus } from './model';
import { ProductRow } from './product-row';
import c from './catalog.module.css';

type Filter = 'ALL' | ProductStatus;
const FILTERS: readonly Filter[] = ['ALL', 'ACTIVE', 'DRAFT', 'ARCHIVED'];
const ALL_BRANCHES = 'all';

export function CatalogPage() {
  const t = useT(catalogCopy);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const biz = useBusiness();
  const { businessId, can, status, branches } = biz;

  const canWrite = can('products.write') && status !== 'ARCHIVED';
  const canSeeStock = can('inventory.read');
  const catalog = useBusinessQuery(['catalog'], (signal) => fetchCatalog(businessId, signal), { refetchOnFocus: true });
  const stock = useBusinessQuery(canSeeStock ? ['stock', 'all'] : null, (signal) => fetchStock(businessId, null, signal), { refetchOnFocus: true });

  const [filter, setFilter] = useState<Filter>('ALL');
  const [query, setQuery] = useState('');
  const [branchChoice, setBranchChoice] = useState<string>(ALL_BRANCHES);

  const adding = canWrite && params.get('add') === '1';
  const openAdd = () => router.replace(`${pathname}?add=1`, { scroll: false });
  const closeAdd = () => router.replace(pathname, { scroll: false });

  const products = catalog.data;
  const counts = useMemo(() => {
    const out: Record<Filter, number> = { ALL: 0, ACTIVE: 0, DRAFT: 0, ARCHIVED: 0 };
    for (const prod of products ?? []) {
      out.ALL += 1;
      out[prod.status] += 1;
    }
    return out;
  }, [products]);

  const shown = useMemo(() => {
    const list = (products ?? []).filter((prod) => (filter === 'ALL' || prod.status === filter) && matchesSearch(prod, query));
    // Newest first (API order), archived at the end of "All".
    return filter === 'ALL' ? [...list.filter((x) => x.status !== 'ARCHIVED'), ...list.filter((x) => x.status === 'ARCHIVED')] : list;
  }, [products, filter, query]);

  const branchIds = branchChoice === ALL_BRANCHES || !branches.some((b) => b.id === branchChoice) ? null : [branchChoice];

  // Forbidden / no longer a member: no list, one way out.
  const err = catalog.error;
  if (err && errorStatus(err) === 403 && errorCode(err) === 'PERMISSION_DENIED') {
    return (
      <EmptyState
        as="h1"
        centered
        icon={<IconShield size={26} />}
        title={t('forbidden')}
        action={
          <ButtonLink href={`/${businessId}`} variant="primary">
            {t('backHome')}
          </ButtonLink>
        }
      />
    );
  }
  if (err && errorStatus(err) === 404) {
    return (
      <EmptyState
        as="h1"
        centered
        icon={<IconShield size={26} />}
        title={t('accessChanged')}
        action={
          <ButtonLink href="/?pick=1" variant="primary">
            {t('toBusinesses')}
          </ButtonLink>
        }
      />
    );
  }

  const addButton = (
    <Button variant="primary" iconStart={<IconPlus size={18} />} onClick={openAdd}>
      {t('add')}
    </Button>
  );

  const unverified = status === 'DRAFT' || status === 'PENDING_REVIEW' || status === 'REJECTED';
  const note = unverified ? (
    <Notice tone="info">
      {t('note.unverified')}{' '}
      {status === 'REJECTED' && <TextLink href={`/${businessId}/profile#review`}>{t('note.seeReview')}</TextLink>}
    </Notice>
  ) : status === 'SUSPENDED' ? (
    <Notice tone="danger">{t('note.SUSPENDED')}</Notice>
  ) : status === 'ARCHIVED' ? (
    <Notice tone="neutral">{t('note.ARCHIVED')}</Notice>
  ) : null;

  const nothingYet = products !== undefined && products.length === 0;

  return (
    <div className={p.list} data-action-bar={canWrite && !nothingYet ? '' : undefined}>
      <PageHeader
        title={t('title')}
        subtitle={products && products.length > 0 ? t('counts', { active: counts.ACTIVE, drafts: counts.DRAFT }) : undefined}
        actions={canWrite && !nothingYet ? <span className={c.desktopOnly}>{addButton}</span> : undefined}
      />
      {note}
      {!can('products.write') && status !== 'ARCHIVED' && <p className={`${p.small} ${p.muted}`}>{t('readOnly')}</p>}

      {err && !products ? (
        <ErrorState error={err} title={t('loadFailed')} onRetry={catalog.reload} />
      ) : (
        <LoadingArea loading={catalog.loading} label={t('title')} fallback={<SkeletonRows count={3} height={96} />} className={c.listArea}>
          {nothingYet ? (
            <EmptyState icon={<IconCube size={26} />} title={t('emptyTitle')} body={t('emptyBody')} action={canWrite ? addButton : undefined} />
          ) : (
            <>
              <div className={c.toolbar}>
                <div role="group" aria-label={t('filterLabel')} className={c.filters}>
                  {FILTERS.map((f) => (
                    <button key={f} type="button" className={c.filterChip} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                      <span>{t(`filter.${f}`)}</span>
                      <span className={c.filterCount}>{counts[f]}</span>
                    </button>
                  ))}
                </div>
                <SearchField label={t('search')} placeholder={t('search')} value={query} onChange={(e) => setQuery(e.target.value)} className={c.search} autoComplete="off" />
                {canSeeStock && branches.length > 1 && (
                  <QuickPicker
                    label={t('stockAt')}
                    value={branchIds ? branchChoice : ALL_BRANCHES}
                    onChange={setBranchChoice}
                    options={[{ value: ALL_BRANCHES, label: t('allLocations') }, ...branches.map((b) => ({ value: b.id, label: b.name }))]}
                  />
                )}
              </div>

              {shown.length === 0 ? (
                <div className={c.emptyFilter}>
                  <p className={p.muted}>{query.trim() ? t('noMatch', { q: query.trim() }) : filter !== 'ALL' ? t(`emptyFilter.${filter}`) : t('emptyTitle')}</p>
                  <Button
                    variant="secondary"
                    size="s"
                    onClick={() => {
                      setFilter('ALL');
                      setQuery('');
                    }}
                  >
                    {t('showAll')}
                  </Button>
                </div>
              ) : (
                <ul className={c.rows}>
                  {shown.map((prod) => (
                    <ProductRow key={prod.id} product={prod} href={`/${businessId}/catalog/${prod.id}`} stock={stock.data} branchIds={branchIds} />
                  ))}
                </ul>
              )}
              {stock.error !== null && stock.error !== undefined && !stock.data && (
                <ErrorState error={stock.error} onRetry={stock.reload} className={c.stockError} />
              )}
            </>
          )}
        </LoadingArea>
      )}

      {canWrite && !nothingYet && products && (
        <div className={`${p.actionBar} ${c.phoneOnly}`}>
          <Button variant="primary" block size="l" iconStart={<IconPlus size={20} />} onClick={openAdd}>
            {t('add')}
          </Button>
        </div>
      )}

      {adding && <AddProductSheet onClose={closeAdd} />}
    </div>
  );
}
