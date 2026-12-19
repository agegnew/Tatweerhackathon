'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { businessArabic, photoUrl } from '@/core/photos';
import { ICON_FLIP_RTL, IconChevronLeft, IconChevronRight, IconCube, IconNavigate, IconSearch, IconShield } from '@/core/ui/icons';
import { MapSheet, sheetPadding } from '@/core/ui/map-sheet';
import { demoText } from '@/core/demo-text';
import u from '@/core/ui/ui.module.css';
import { useIsDesktop, useViewportHeight } from '@/core/use-media';
import { BoxCard } from '@/features/box';
import { YearCard } from '@/features/harvest';
import { AskLiwaAbout } from '@/features/guide';
import { LiwaMap } from '@/features/map';
import { discoveryCopy } from './copy';
import { businessName, directionsUrl, isOpen, localName, lowestPrice, productName, toPlace, uniqueBusinesses, useCatalog, useLocations, type Location, type Product } from './data';
import { DiscoveryTiles } from './discovery-tiles';
import { exploreCopy } from './explore-copy';
import { ErrorNote, OpenState, RatingBadge, StallUntil } from './kit';
import { businessImage } from './media';
import x from './explore.module.css';

/** Filters by what is sold, matched against product and business names (English and Arabic). */
const FILTERS: { key: 'fun' | 'food' | 'dates' | 'honey' | 'coffee' | 'crafts' | 'soap'; re: RegExp }[] = [
  { key: 'fun', re: /ride|camel|dune|quad|sandboard|falcon|stargaz|camp|هجن|جمل|كثبان|صقر|صقارة|مخيم|نجوم|تزلج/i },
  { key: 'food', re: /luqaimat|machboos|harees|karak|chebab|grill|dinner|kitchen|meal|لقيمات|مجبوس|هريس|كرك|جباب|مشويات|عشاء|مطبخ/i },
  { key: 'dates', re: /date|palm|تمر|تمور|نخل/i },
  { key: 'honey', re: /honey|عسل/i },
  { key: 'coffee', re: /coffee|roast|spice|قهوة|بن|بهار/i },
  { key: 'crafts', re: /wove|weav|craft|pottery|print|coaster|pouch|bookmark|heritage|clay|سدو|فخار|حرف|حِرف/i },
  { key: 'soap', re: /soap|صابون/i },
];

function sells(l: Location, products: Product[] | undefined, re: RegExp): boolean {
  const names = [businessName(l.business), localName(l.business.name, 'ar')];
  for (const p of products ?? []) names.push(productName(p), localName(p.name, 'ar'));
  return names.some((n) => n && re.test(n));
}

function PlaceRow({ l, products, onSelect }: { l: Location; products: Product[] | undefined; onSelect: () => void }) {
  const t = useT(exploreCopy);
  const td = useT(discoveryCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const from = lowestPrice(products);
  const ar = locale === 'en' ? businessArabic(l.business) : '';
  const sample = (products ?? [])
    .slice(0, 3)
    .map((p) => localName(p.name, locale))
    .join(locale === 'ar' ? '، ' : ', ');
  return (
    <li>
      <button type="button" className={x.row} onClick={onSelect}>
        {/* eslint-disable-next-line @next/next/no-img-element -- merchant logo/cover or a placeholder photo */}
        <img className={x.rowPhoto} src={businessImage(l.business, 'sm')} alt="" loading="lazy" />
        <span className={x.rowText}>
          <span className={x.rowName}>
            {localName(l.business.name, locale)}
            {ar && (
              <span className={`${u.arabic} ${x.rowArabic}`} lang="ar">
                {ar}
              </span>
            )}
          </span>
          <span className={x.rowFacts}>
            <RatingBadge business={l.business} />
            <OpenState branch={l.branch} className={x.status} />
            {l.activeOfferCount ? <span className={`${u.pill} ${u.pillGreen} ${x.offerPill}`}>{td('offerToday')}</span> : null}
          </span>
          {sample && <span className={x.rowMeta}>{sample}</span>}
        </span>
        <span className={x.rowSide}>
          {from !== undefined && <span className={x.rowPrice}>{t('from', { price: f.money(from) })}</span>}
          <IconChevronRight size={18} className={ICON_FLIP_RTL} />
        </span>
      </button>
    </li>
  );
}

function PlanCard() {
  const t = useT(exploreCopy);
  const { locale } = useLocale();
  return (
    <Link href="/plan" className={x.planCard}>
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative background photo */}
      <img src={photoUrl('dunes')} alt="" className={x.planPhoto} />
      <span className={x.planText}>
        <span className={x.planTitle}>{t('plan.title')}</span>
        {locale === 'en' && (
          <span className={`${u.arabic} ${x.planArabic}`} lang="ar">
            {t('plan.titleAr')}
          </span>
        )}
        <span className={x.planLine}>{t('plan.line')}</span>
      </span>
      <span className={x.planGo} aria-hidden="true">
        <IconChevronRight size={20} className={ICON_FLIP_RTL} />
      </span>
    </Link>
  );
}

function PlacePreview({ l, products, onBack }: { l: Location; products: Product[] | undefined; onBack: () => void }) {
  const t = useT(exploreCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const name = localName(l.business.name, locale);
  const ar = locale === 'en' ? businessArabic(l.business) : '';
  return (
    <div className={x.preview}>
      <button type="button" className={x.back} onClick={onBack}>
        <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
        {t('allPlaces')}
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element -- merchant cover or a placeholder photo */}
      <img className={x.previewPhoto} src={businessImage(l.business, 'lg')} alt="" />
      <div className={u.stack} style={{ gap: '0.35rem' }}>
        <div className={u.spread} style={{ alignItems: 'flex-start' }}>
          <h2 className={u.title}>{name}</h2>
          {ar && (
            <span className={`${u.arabic} ${x.previewArabic}`} lang="ar">
              {ar}
            </span>
          )}
        </div>
        <span className={x.rowFacts}>
          <RatingBadge business={l.business} />
          <OpenState branch={l.branch} className={x.status} />
          <StallUntil branch={l.branch} className={x.stall} />
        </span>
        <span className={x.verified}>
          <IconShield size={16} />
          {t('verified')}
        </span>
      </div>
      {products && products.length > 0 && (
        <ul className={x.products}>
          {products.slice(0, 6).map((p) => {
            const price = lowestPrice([p]);
            return (
              <li key={p.id}>
                <Link href={`/products/${p.id}`} className={x.productLink}>
                  {localName(p.name, locale)}
                </Link>
                {price !== undefined && <span className={u.tabular}>{f.money(price)}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <div className={x.previewActions}>
        <Link className={`${u.btn} ${u.btnBlock}`} href={`/businesses/${l.business.id}`}>
          {t('visitStore')}
        </Link>
        <a className={`${u.btn} ${u.btnSecondary}`} href={directionsUrl(l.branch.coordinates.latitude, l.branch.coordinates.longitude)} target="_blank" rel="noreferrer">
          <IconNavigate size={18} />
          {t('directions')}
        </a>
      </div>
      <p className={u.hint}>{demoText(l.branch.publicAddress, locale)}</p>
    </div>
  );
}

export function ExplorePage() {
  const t = useT(exploreCopy);
  const tc = useT();
  const { region, locations, error, loading } = useLocations();
  const catalog = useCatalog(locations);
  const desktop = useIsDesktop();
  const vh = useViewportHeight();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<string | null>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [lowered, setLowered] = useState(false);
  const [searching, setSearching] = useState(false);
  const [tilted, setTilted] = useState(true);
  const searchRef = useRef<HTMLInputElement>(null);
  /** Searching shows only the search, the filters and the results, at the top of the sheet. */
  const searchMode = searching || query.trim() !== '';

  const businesses = useMemo(() => uniqueBusinesses(locations), [locations]);
  const visible = useMemo(() => {
    const q = query.trim();
    const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
    const active = FILTERS.find((f) => f.key === filter);
    return businesses.filter((l) => {
      const products = catalog?.get(l.business.id);
      // Only an explicit `true` is open: /map/locations omits isOpenNow when a place is closed.
      if (openOnly && !isOpen(l.branch)) return false;
      if (active && !sells(l, products, active.re)) return false;
      if (re && !sells(l, products, re) && !re.test(l.branch.publicAddress)) return false;
      return true;
    });
  }, [businesses, catalog, query, filter, openOnly]);

  const visibleIds = useMemo(() => new Set(visible.map((l) => l.business.id)), [visible]);
  const places = useMemo(() => businesses.map((l) => toPlace(l, { dim: !visibleIds.has(l.business.id) })), [businesses, visibleIds]);
  const padding = useMemo(() => sheetPadding(desktop, vh), [desktop, vh]);
  const current = selected ? businesses.find((l) => l.business.id === selected) : undefined;
  const openCount = businesses.filter((l) => isOpen(l.branch)).length;

  const select = (id: string | null) => {
    setSelected(id);
    setLowered(false);
    if (id) setExpanded(false);
  };

  const closeSearch = () => {
    setQuery('');
    setSearching(false);
    searchRef.current?.blur();
    if (!desktop) setExpanded(false);
  };

  // Moving the map by hand lowers the sheet on phones, so the whole map shows; a tap on the strip brings it back.
  const onUserMove = () => {
    if (desktop) return;
    searchRef.current?.blur();
    setExpanded(false);
    setLowered(true);
  };

  return (
    <div className={x.screen}>
      <LiwaMap className={x.map} places={places} selectedId={selected} onSelect={select} padding={padding} tilted={tilted} label={t('mapLabel')} onUserMove={onUserMove} />

      <div className={x.topLeft}>
        <span className={x.brandPill}>
          <span className={u.arabic} lang="ar">
            ليوا
          </span>
          Liwa
          <span className={u.demoBadge}>{tc('ui.demoData')}</span>
        </span>
      </div>
      <div className={x.topRight}>
        <button type="button" className={u.iconButton} onClick={() => setTilted((v) => !v)} aria-pressed={tilted} aria-label={tilted ? t('flatMap') : t('tiltedMap')}>
          {tilted ? <span className={x.toggleText}>2D</span> : <IconCube size={20} />}
        </button>
      </div>

      <MapSheet label={t('sheetLabel')} expanded={expanded} onExpandedChange={setExpanded} lowered={lowered && !desktop} onLoweredChange={setLowered}>
        {current ? (
          <PlacePreview l={current} products={catalog?.get(current.business.id)} onBack={() => select(null)} />
        ) : (
          <div className={x.list}>
            {!searchMode && (
              <div className={x.head}>
                <h1 className={u.title}>{t('title')}</h1>
                <p className={u.muted}>{loading ? t('finding') : error ? t('offline') : t('openCount', { count: openCount })}</p>
              </div>
            )}

            <div className={x.searchRow}>
              <label className={x.search}>
                <IconSearch size={20} />
                <span className={u.srOnly}>{t('searchLabel')}</span>
                <input
                  ref={searchRef}
                  type="search"
                  enterKeyHint="search"
                  placeholder={t('searchPlaceholder')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onFocus={() => {
                    setSearching(true);
                    setLowered(false);
                    if (!desktop) setExpanded(true);
                  }}
                  // Leaving an empty search goes back to the full list; after the tap that caused it has landed.
                  onBlur={() => window.setTimeout(() => setSearching(false), 150)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') closeSearch();
                  }}
                />
              </label>
              {searchMode && (
                <button type="button" className={u.textButton} onClick={closeSearch}>
                  {t('cancel')}
                </button>
              )}
            </div>

            <div className={u.chips} role="group" aria-label={t('filterLabel')}>
              <button type="button" className={u.chip} aria-pressed={openOnly} onClick={() => setOpenOnly((v) => !v)}>
                {t('openNow')}
              </button>
              {FILTERS.map((f) => (
                <button key={f.key} type="button" className={u.chip} aria-pressed={filter === f.key} onClick={() => setFilter((cur) => (cur === f.key ? null : f.key))}>
                  {t(`filters.${f.key}`)}
                </button>
              ))}
            </div>

            {!searchMode && (
              <>
                <PlanCard />
                <DiscoveryTiles regionId={region?.id} locations={locations} />
                <BoxCard />
                <YearCard />
              </>
            )}

            <div className={u.spread}>
              <h2 className={u.h3}>{searchMode ? t('results') : t('listTitle')}</h2>
              <span className={`${u.caption} ${u.muted}`} aria-live="polite">
                {loading ? '' : t('shown', { visible: visible.length, total: businesses.length })}
              </span>
            </div>

            {error && <ErrorNote error={error} title={t('loadFailed')} />}
            <ul className={x.rows}>
              {loading && [0, 1, 2].map((i) => <li key={i} className={u.skeleton} style={{ height: 84 }} />)}
              {visible.map((l) => (
                <PlaceRow key={l.business.id} l={l} products={catalog?.get(l.business.id)} onSelect={() => select(l.business.id)} />
              ))}
            </ul>
            {!loading && !error && visible.length === 0 && (
              <p className={u.notice}>
                {t('noMatch')}{' '}
                <button
                  type="button"
                  className={u.textButton}
                  onClick={() => {
                    setQuery('');
                    setFilter(null);
                    setOpenOnly(false);
                  }}
                >
                  {t('showEvery')}
                </button>
                .{query.trim() && <AskLiwaAbout query={query} />}
              </p>
            )}
          </div>
        )}
      </MapSheet>
    </div>
  );
}
