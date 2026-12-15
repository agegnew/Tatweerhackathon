'use client';

// "Your saved routes" (/plan/saved): the routes a visitor saved from Plan my day or the Liwa Guide
// (GET /v1/me/routes, newest first, only those not yet expired). A tap shows the route on Plan my day's map.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { api, type Page } from '@/core/api';
import { useSession } from '@/core/session';
import { IconChevronLeft, IconChevronRight, IconInfo, IconRoute, ICON_FLIP_RTL } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { useLocations, type Location } from '@/features/discovery';
import { dirFor, handOffPlan, placeNames, type PlanStart, type RoutePreview } from '@/features/guide';
import { savedCopy } from './copy';
import s from './saved-routes.module.css';

/** Saved routes keep no start; Plan my day's own default (Liwa City) draws the way in. */
const LIWA_CITY: PlanStart = { lat: 23.1386, lng: 53.7872, label: 'Liwa City', mine: false, place: 'city' };

export function SavedRoutesPage() {
  const t = useT(savedCopy);
  const { me, checking } = useSession();
  const first = useApi<Page<RoutePreview>>(me ? '/me/routes?limit=10' : null);
  const [more, setMore] = useState<{ items: RoutePreview[]; cursor: string | null; loading: boolean; failed: boolean }>({ items: [], cursor: null, loading: false, failed: false });

  const items = [...(first.data?.data ?? []), ...more.items];
  const cursor = more.items.length ? more.cursor : (first.data?.page?.nextCursor ?? null);

  async function loadMore() {
    if (!cursor || more.loading) return;
    setMore((m) => ({ ...m, loading: true, failed: false }));
    try {
      const res = await api.get<Page<RoutePreview>>(`/me/routes?limit=10&cursor=${encodeURIComponent(cursor)}`);
      setMore((m) => ({ items: [...m.items, ...res.data], cursor: res.page?.nextCursor ?? null, loading: false, failed: false }));
    } catch {
      setMore((m) => ({ ...m, loading: false, failed: true }));
    }
  }

  return (
    <div className={`${u.narrow} ${s.page}`}>
      <Link href="/plan" className={s.back}>
        <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
        {t('back')}
      </Link>
      <header className={s.head}>
        <h1 className={u.title}>{t('title')}</h1>
        {me && <p className={`${u.small} ${u.muted}`}>{t('intro')}</p>}
      </header>

      {checking || (me && first.loading) ? (
        <div className={s.list} aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className={`${u.skeleton} ${s.skeletonRow}`} />
          ))}
        </div>
      ) : !me ? (
        <div className={`${u.card} ${u.cardPad}`}>
          <p>{t('signIn')}</p>
          <Link href={`/sign-in?next=${encodeURIComponent('/plan/saved')}`} className={`${u.btn} ${u.btnBlock}`}>
            {t('ui.signIn')}
          </Link>
        </div>
      ) : first.error ? (
        <div className={s.stateBox}>
          <p className={u.error} role="alert">
            {t('error')}
          </p>
          <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={first.reload}>
            {t('ui.retry')}
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className={`${u.card} ${u.cardPad} ${s.empty}`}>
          <span className={s.emptyIcon} aria-hidden="true">
            <IconRoute size={26} />
          </span>
          <p>{t('empty')}</p>
          <Link href="/plan" className={`${u.btn} ${u.btnBlock}`}>
            {t('emptyAction')}
          </Link>
        </div>
      ) : (
        <>
          <SavedList items={items} />
          {more.failed && (
            <p className={u.error} role="alert">
              {t('error')}
            </p>
          )}
          {cursor && (
            <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} onClick={() => void loadMore()} disabled={more.loading}>
              {more.loading ? t('loadingMore') : t('more')}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function SavedList({ items }: { items: RoutePreview[] }) {
  const t = useT(savedCopy);
  const f = useFormat();
  const router = useRouter();
  const { locations } = useLocations();
  const byBranch = new Map((locations ?? []).map((l) => [l.branch.id, l]));
  const byBusiness = new Map((locations ?? []).map((l) => [l.business.id, l]));

  function names(route: RoutePreview) {
    return route.stops
      .map((st) => byBranch.get(st.branchId) ?? byBusiness.get(st.businessId))
      .filter((l): l is Location => Boolean(l))
      .map((l) => placeNames(l.business.name, f.locale).primary)
      .filter(Boolean);
  }

  function open(route: RoutePreview) {
    handOffPlan({ source: 'saved', text: '', start: LIWA_CITY, preview: route });
    router.push('/plan?from=saved');
  }

  return (
    <ul className={s.list}>
      {items.map((route) => {
        const firstStop = route.stops[0];
        const lastStop = route.stops[route.stops.length - 1];
        if (!firstStop || !lastStop) return null;
        const date = f.date(firstStop.arrivalAt, 'weekday');
        const stopNames = names(route);
        const unavailable = route.warnings.some((w) => w.startsWith('STOP_UNAVAILABLE'));
        return (
          <li key={route.id}>
            {/* No aria-label: the row's own text (when, stops, names, the warning) is its name; the action is said last. */}
            <button type="button" className={s.row} onClick={() => open(route)}>
              <span className={s.rowIcon} aria-hidden="true">
                <IconRoute size={22} />
              </span>
              <span className={s.rowText}>
                <span className={s.rowTitle}>
                  <bdi className={u.tabular}>{t('when', { date, from: f.time(firstStop.arrivalAt), to: f.time(lastStop.departureAt) })}</bdi>
                </span>
                <span className={`${u.caption} ${u.muted}`}>{t('stops', { count: route.stops.length })}</span>
                {stopNames.length > 0 && (
                  <span className={s.rowNames} lang={f.locale} dir={dirFor(f.locale)}>
                    {stopNames.join(' · ')}
                  </span>
                )}
                {unavailable && (
                  <span className={s.rowWarning}>
                    <IconInfo size={14} />
                    {t('stopUnavailable')}
                  </span>
                )}
                <span className={u.srOnly}>. {t('showOnMap')}</span>
              </span>
              <IconChevronRight size={18} className={`${ICON_FLIP_RTL} ${s.chevron}`} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
