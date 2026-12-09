'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { errorMessage } from '@/core/api';
import { hoursToday, initial, toneFor } from '@/core/format';
import s from '@/core/ui/site.module.css';
import { businessName, useLocations, usePins } from './data';
import { LiwaMap } from './liwa-map';

export function ExplorePage() {
  const { locations, error, loading } = useLocations();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const pins = usePins(locations, (l) => `${hoursToday(l.branch.hours)}. ${l.branch.publicAddress}`);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (locations ?? []).filter((l) => !q || businessName(l.business).toLowerCase().includes(q) || l.branch.publicAddress.toLowerCase().includes(q));
  }, [locations, query]);

  return (
    <div className={s.explore}>
      <section className={s.exploreList} aria-labelledby="explore-title">
        <div className={s.exploreHead}>
          <h1 id="explore-title" className={s.h2}>
            Explore Liwa
          </h1>
          <label className={s.field}>
            <span className={s.srOnly}>Search businesses</span>
            <input className={s.input} type="search" placeholder="Search by name or place" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <span className={`${s.small} ${s.muted}`} aria-live="polite">
            {loading ? 'Loading businesses…' : error ? '' : `${visible.length} ${visible.length === 1 ? 'business' : 'businesses'}`}
          </span>
        </div>
        <ul className={s.exploreItems}>
          {error && (
            <li className={s.error} role="alert">
              {errorMessage(error) || 'The businesses could not be loaded.'}
            </li>
          )}
          {loading && [0, 1, 2].map((i) => <li key={i} className={s.skeleton} style={{ height: 80, margin: '0.5rem' }} />)}
          {visible.map((l) => {
            const name = businessName(l.business);
            return (
              <li key={`${l.business.id}-${l.branch.id}`}>
                <button type="button" className={s.exploreItem} aria-pressed={selected === l.business.id} onClick={() => setSelected(l.business.id)}>
                  <span className={`${s.tile} ${s.itemTile}`} style={{ backgroundColor: toneFor(l.business.id) }} aria-hidden="true">
                    {initial(name)}
                  </span>
                  <span style={{ display: 'grid', gap: '0.1rem' }}>
                    <span className={s.h3}>{name}</span>
                    <span className={`${s.small} ${s.muted}`}>{hoursToday(l.branch.hours)}</span>
                    <span className={`${s.small} ${s.muted}`}>{l.branch.publicAddress}</span>
                  </span>
                </button>
                {selected === l.business.id && (
                  <div style={{ padding: '0 0.75rem 0.75rem 4.75rem' }}>
                    <Link className={`${s.btn} ${s.btnSmall}`} href={`/businesses/${l.business.id}`}>
                      Visit the store
                    </Link>
                  </div>
                )}
              </li>
            );
          })}
          {!loading && !error && visible.length === 0 && (
            <li className={s.muted} style={{ padding: '1rem' }}>
              No business matches “{query}”. Try another name.
            </li>
          )}
        </ul>
      </section>
      <div className={s.exploreMap}>
        <LiwaMap pins={pins} selectedId={selected} onSelect={setSelected} scrollZoom maxZoom={16} />
      </div>
    </div>
  );
}
