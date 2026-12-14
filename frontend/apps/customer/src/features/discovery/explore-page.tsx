'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { errorMessage } from '@/core/api';
import { closesToday, money } from '@/core/format';
import { businessArabic, businessPhoto, photoUrl } from '@/core/photos';
import { IconChevronLeft, IconChevronRight, IconCube, IconNavigate, IconSearch, IconShield } from '@/core/ui/icons';
import { MapSheet, sheetPadding } from '@/core/ui/map-sheet';
import u from '@/core/ui/ui.module.css';
import { useIsDesktop, useViewportHeight } from '@/core/use-media';
import { LiwaMap } from '@/features/map';
import { businessName, directionsUrl, lowestPrice, productName, toPlace, uniqueBusinesses, useCatalog, useLocations, type Location, type Product } from './data';
import x from './explore.module.css';

/** Filters by what is sold, matched against product and business names. */
const FILTERS: { label: string; re: RegExp }[] = [
  { label: 'Dates', re: /date|palm/i },
  { label: 'Honey', re: /honey/i },
  { label: 'Coffee', re: /coffee|roast|spice/i },
  { label: 'Crafts', re: /wove|weav|craft|pottery|print|coaster|pouch|bookmark|heritage/i },
  { label: 'Soap', re: /soap/i },
];

function sells(l: Location, products: Product[] | undefined, re: RegExp): boolean {
  return re.test(businessName(l.business)) || (products ?? []).some((p) => re.test(productName(p)));
}

function OpenStatus({ l }: { l: Location }) {
  const open = l.branch.isOpenNow !== false;
  const until = closesToday(l.branch.hours);
  return (
    <span className={x.status}>
      <span className={open ? u.openDot : u.closedDot} />
      {open ? (until ? `Open until ${until}` : 'Open now') : 'Closed now'}
    </span>
  );
}

function PlaceRow({ l, products, onSelect }: { l: Location; products: Product[] | undefined; onSelect: () => void }) {
  const from = lowestPrice(products);
  const ar = businessArabic(l.business);
  const sample = (products ?? [])
    .slice(0, 3)
    .map((p) => productName(p))
    .join(', ');
  return (
    <li>
      <button type="button" className={x.row} onClick={onSelect}>
        {/* eslint-disable-next-line @next/next/no-img-element -- small static placeholder photos */}
        <img className={x.rowPhoto} src={photoUrl(businessPhoto(l.business), 'sm')} alt="" loading="lazy" />
        <span className={x.rowText}>
          <span className={x.rowName}>
            {businessName(l.business)}
            {ar && (
              <span className={`${u.arabic} ${x.rowArabic}`} lang="ar">
                {ar}
              </span>
            )}
          </span>
          <OpenStatus l={l} />
          {sample && <span className={x.rowMeta}>{sample}</span>}
        </span>
        <span className={x.rowSide}>
          {from !== undefined && <span className={x.rowPrice}>From {money(from)}</span>}
          <IconChevronRight size={18} />
        </span>
      </button>
    </li>
  );
}

function PlanCard() {
  return (
    <Link href="/plan" className={x.planCard}>
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative background photo */}
      <img src={photoUrl('dunes')} alt="" className={x.planPhoto} />
      <span className={x.planText}>
        <span className={x.planTitle}>Plan my day</span>
        <span className={`${u.arabic} ${x.planArabic}`} lang="ar">
          خطط يومك
        </span>
        <span className={x.planLine}>Tell us who is coming and what you love. We build a route through places that are open while you are there.</span>
      </span>
      <span className={x.planGo} aria-hidden="true">
        <IconChevronRight size={20} />
      </span>
    </Link>
  );
}

function PlacePreview({ l, products, onBack }: { l: Location; products: Product[] | undefined; onBack: () => void }) {
  const name = businessName(l.business);
  const ar = businessArabic(l.business);
  return (
    <div className={x.preview}>
      <button type="button" className={x.back} onClick={onBack}>
        <IconChevronLeft size={18} />
        All places
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
      <img className={x.previewPhoto} src={photoUrl(businessPhoto(l.business))} alt="" />
      <div className={u.stack} style={{ gap: '0.35rem' }}>
        <div className={u.spread} style={{ alignItems: 'flex-start' }}>
          <h2 className={u.title}>{name}</h2>
          {ar && (
            <span className={`${u.arabic} ${x.previewArabic}`} lang="ar">
              {ar}
            </span>
          )}
        </div>
        <OpenStatus l={l} />
        <span className={x.verified}>
          <IconShield size={16} />
          Verified by the Liwa community team
        </span>
      </div>
      {products && products.length > 0 && (
        <ul className={x.products}>
          {products.slice(0, 6).map((p) => {
            const price = lowestPrice([p]);
            return (
              <li key={p.id}>
                <span>{productName(p)}</span>
                {price !== undefined && <span className={u.tabular}>{money(price)}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <div className={x.previewActions}>
        <Link className={`${u.btn} ${u.btnBlock}`} href={`/businesses/${l.business.id}`}>
          Visit the store
        </Link>
        <a className={`${u.btn} ${u.btnSecondary}`} href={directionsUrl(l.branch.coordinates.latitude, l.branch.coordinates.longitude)} target="_blank" rel="noreferrer">
          <IconNavigate size={18} />
          Directions
        </a>
      </div>
      <p className={u.hint}>{l.branch.publicAddress}</p>
    </div>
  );
}

export function ExplorePage() {
  const { locations, error, loading } = useLocations();
  const catalog = useCatalog(locations);
  const desktop = useIsDesktop();
  const vh = useViewportHeight();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<string | null>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [tilted, setTilted] = useState(true);

  const businesses = useMemo(() => uniqueBusinesses(locations), [locations]);
  const visible = useMemo(() => {
    const q = query.trim();
    const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
    const active = FILTERS.find((f) => f.label === filter);
    return businesses.filter((l) => {
      const products = catalog?.get(l.business.id);
      if (openOnly && l.branch.isOpenNow === false) return false;
      if (active && !sells(l, products, active.re)) return false;
      if (re && !sells(l, products, re) && !re.test(l.branch.publicAddress)) return false;
      return true;
    });
  }, [businesses, catalog, query, filter, openOnly]);

  const visibleIds = useMemo(() => new Set(visible.map((l) => l.business.id)), [visible]);
  const places = useMemo(() => businesses.map((l) => toPlace(l, { dim: !visibleIds.has(l.business.id) })), [businesses, visibleIds]);
  const padding = useMemo(() => sheetPadding(desktop, vh), [desktop, vh]);
  const current = selected ? businesses.find((l) => l.business.id === selected) : undefined;
  const openCount = businesses.filter((l) => l.branch.isOpenNow !== false).length;

  const select = (id: string | null) => {
    setSelected(id);
    if (id) setExpanded(false);
  };

  return (
    <div className={x.screen}>
      <LiwaMap className={x.map} places={places} selectedId={selected} onSelect={select} padding={padding} tilted={tilted} label="3D map of Liwa businesses" />

      <div className={x.topLeft}>
        <span className={x.brandPill}>
          <span className={u.arabic} lang="ar">
            ليوا
          </span>
          Liwa
          <span className={u.demoBadge}>Demo data</span>
        </span>
      </div>
      <div className={x.topRight}>
        <button type="button" className={u.iconButton} onClick={() => setTilted((t) => !t)} aria-pressed={tilted} aria-label={tilted ? 'Switch to a flat map' : 'Switch to the 3D map'}>
          {tilted ? <span className={x.toggleText}>2D</span> : <IconCube size={20} />}
        </button>
      </div>

      <MapSheet label="Places in Liwa" expanded={expanded} onExpandedChange={setExpanded}>
        {current ? (
          <PlacePreview l={current} products={catalog?.get(current.business.id)} onBack={() => select(null)} />
        ) : (
          <div className={x.list}>
            <div className={x.head}>
              <h1 className={u.title}>Liwa today</h1>
              <p className={u.muted}>
                {loading
                  ? 'Finding the family businesses of Liwa…'
                  : error
                    ? 'The live map is offline for a moment.'
                    : `${openCount} family ${openCount === 1 ? 'business is' : 'businesses are'} open now`}
              </p>
            </div>

            <label className={x.search}>
              <IconSearch size={20} />
              <span className={u.srOnly}>Search places and products</span>
              <input type="search" placeholder="Search honey, coffee, crafts" value={query} onChange={(e) => setQuery(e.target.value)} onFocus={() => !desktop && setExpanded(true)} />
            </label>

            <div className={u.chips} role="group" aria-label="Filter places">
              <button type="button" className={u.chip} aria-pressed={openOnly} onClick={() => setOpenOnly((v) => !v)}>
                Open now
              </button>
              {FILTERS.map((f) => (
                <button key={f.label} type="button" className={u.chip} aria-pressed={filter === f.label} onClick={() => setFilter((cur) => (cur === f.label ? null : f.label))}>
                  {f.label}
                </button>
              ))}
            </div>

            <PlanCard />

            <div className={u.spread}>
              <h2 className={u.h3}>Family businesses</h2>
              <span className={`${u.caption} ${u.muted}`} aria-live="polite">
                {loading ? '' : `${visible.length} of ${businesses.length}`}
              </span>
            </div>

            {error && (
              <p className={u.error} role="alert">
                {errorMessage(error) || 'The businesses could not be loaded.'}
              </p>
            )}
            <ul className={x.rows}>
              {loading && [0, 1, 2].map((i) => <li key={i} className={u.skeleton} style={{ height: 84 }} />)}
              {visible.map((l) => (
                <PlaceRow key={l.business.id} l={l} products={catalog?.get(l.business.id)} onSelect={() => select(l.business.id)} />
              ))}
            </ul>
            {!loading && !error && visible.length === 0 && (
              <p className={u.notice}>
                Nothing matches yet. Try another word, or{' '}
                <button
                  type="button"
                  className={u.textButton}
                  onClick={() => {
                    setQuery('');
                    setFilter(null);
                    setOpenOnly(false);
                  }}
                >
                  show every place
                </button>
                .
              </p>
            )}
          </div>
        )}
      </MapSheet>
    </div>
  );
}
