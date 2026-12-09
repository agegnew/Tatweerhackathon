'use client';

import Link from 'next/link';
import type { CSSProperties } from 'react';
import type { Page } from '@/core/api';
import { hoursToday, initial, money, toneFor } from '@/core/format';
import s from '@/core/ui/site.module.css';
import { useApi } from '@/core/use-api';
import { businessName, lowestPrice, useLocations, usePins, type Location, type Product } from './data';
import { LiwaMap } from './liwa-map';

const DEMO_VISITORS = [
  { email: 'visitor@example.invalid', note: 'Visitor whose passport already has a stamp' },
  { email: 'visitor2@example.invalid', note: 'Visitor with an empty passport' },
];

function uniqueBusinesses(locations: Location[] | undefined): Location[] {
  const seen = new Set<string>();
  return (locations ?? []).filter((l) => !seen.has(l.business.id) && seen.add(l.business.id));
}

export function BusinessCard({ loc }: { loc: Location }) {
  const products = useApi<Page<Product>>(`/businesses/${loc.business.id}/products?limit=50`);
  const from = lowestPrice(products.data?.data);
  const name = businessName(loc.business);
  const count = products.data?.data.length;
  return (
    <Link href={`/businesses/${loc.business.id}`} className={s.bizCard}>
      <div className={`${s.tile} ${s.bizTile}`} style={{ backgroundColor: toneFor(loc.business.id) }} aria-hidden="true">
        {initial(name)}
      </div>
      <div className={s.bizBody}>
        <span className={s.bizName}>{name}</span>
        <span className={s.bizMeta}>{hoursToday(loc.branch.hours)}</span>
        {from !== undefined && (
          <span>
            <span className={s.price}>From {money(from)}</span>
            {count ? <span className={s.bizMeta}>, {count === 1 ? '1 product' : `${count} products`}</span> : null}
          </span>
        )}
      </div>
    </Link>
  );
}

function CardSkeletons() {
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className={s.skeleton} style={{ height: 270 }} />
      ))}
    </>
  );
}

export function HomePage() {
  const { locations, error } = useLocations();
  const pins = usePins(locations, (l) => hoursToday(l.branch.hours));
  const businesses = uniqueBusinesses(locations);
  const tilts = ['-6deg', '4deg', '-2deg'];

  return (
    <>
      <div className={s.wrap}>
        <section className={s.hero} aria-labelledby="hero-title">
          <div className={s.heroText}>
            <h1 id="hero-title" className={s.display}>
              Buy from the family businesses of Liwa
            </h1>
            <p className={s.lede}>
              Find honey, dates, coffee and crafts made by Liwa’s families on the map. Order ahead for pickup or pay at the
              stall, and every purchase stamps your Liwa passport.
            </p>
            <div className={s.actions}>
              <Link className={s.btn} href="/explore">
                Explore the map
              </Link>
              <a className={`${s.btn} ${s.btnGhost}`} href="#how">
                How Liwa works
              </a>
            </div>
            <p className={`${s.small} ${s.muted}`} style={{ margin: 0 }}>
              {error
                ? 'The live map is offline for a moment. Try again shortly.'
                : businesses.length
                  ? `${businesses.length} verified businesses on the map right now, live from the Liwa API.`
                  : 'Loading the businesses of Liwa…'}
            </p>
          </div>
          <div className={s.heroMap}>
            <LiwaMap pins={pins} label="Liwa oasis, Al Dhafra" />
          </div>
        </section>
      </div>

      <section className={s.section} aria-labelledby="biz-title" style={{ paddingTop: 0 }}>
        <div className={s.wrap}>
          <div className={s.sectionHead}>
            <div>
              <h2 id="biz-title" className={s.h2}>
                Family businesses in Liwa
              </h2>
              <p>Every business is verified by the community team before it appears here. Prices come from the merchant.</p>
            </div>
            <Link className={`${s.btn} ${s.btnGhost}`} href="/explore">
              See them on the map
            </Link>
          </div>
          <div className={s.bizGrid}>{businesses.length ? businesses.map((l) => <BusinessCard key={l.business.id} loc={l} />) : <CardSkeletons />}</div>
        </div>
      </section>

      <section id="how" className={s.section} aria-labelledby="how-title" style={{ paddingTop: 0 }}>
        <div className={s.wrap}>
          <div className={s.sectionHead}>
            <h2 id="how-title" className={s.h2}>
              How Liwa works
            </h2>
          </div>
          <ol className={s.steps}>
            <li>
              <h3 className={s.h3}>Find a family business</h3>
              <p>Browse the map before you set off, see what each business sells and when it is open.</p>
            </li>
            <li>
              <h3 className={s.h3}>Order ahead or pay at the stall</h3>
              <p>Order online for pickup, or scan the merchant’s code at the stall and pay with AirPay. The merchant confirms every sale.</p>
            </li>
            <li>
              <h3 className={s.h3}>Collect your passport stamp</h3>
              <p>Each completed purchase stamps your Liwa passport. After the festival, reorder from the families you met.</p>
            </li>
          </ol>
        </div>
      </section>

      <section className={s.band} aria-labelledby="passport-title">
        <div className={`${s.wrap} ${s.bandInner}`}>
          <div style={{ display: 'grid', gap: '1.25rem' }}>
            <h2 id="passport-title" className={s.h2}>
              Your Liwa passport fills up as you shop local
            </h2>
            <p className={s.lede}>
              A stamp for every real purchase, checked by the merchant who sold it. Stamps count toward challenges and rewards
              from the businesses you visit.
            </p>
            <div className={s.actions}>
              <Link className={s.btn} href="/passport">
                Open your passport
              </Link>
            </div>
          </div>
          <div className={s.stampSheet} aria-hidden="true">
            {[0, 1, 2].map((i) => {
              const b = businesses[i];
              return (
                <div key={i} className={s.stamp} style={{ transform: `rotate(${tilts[i]})` } as CSSProperties}>
                  <span className={s.stampName}>{b ? businessName(b.business).replace(/^Demo\s+/i, '') : 'Liwa'}</span>
                  <span className={s.stampMeta}>Purchase</span>
                </div>
              );
            })}
            {[0, 1, 2].map((i) => (
              <div key={`e${i}`} className={`${s.stamp} ${s.stampEmpty}`}>
                <span className={s.stampMeta}>Your next stamp</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className={s.section} aria-labelledby="demo-title">
        <div className={s.wrap}>
          <div className={s.demo}>
            <div style={{ display: 'grid', gap: '0.75rem', alignContent: 'start' }}>
              <h2 id="demo-title" className={s.h2}>
                Try the live demo
              </h2>
              <p className={s.muted} style={{ margin: 0 }}>
                The businesses and accounts here are demo data. Sign in with a demo visitor: the sign-in code is shown on screen,
                and payments go through the AirPay simulator, so no card is charged.
              </p>
              <p style={{ margin: 0 }}>
                <Link href="/progress">See how far the build has come</Link>
              </p>
            </div>
            <ul className={s.accounts}>
              {DEMO_VISITORS.map((a) => (
                <li key={a.email}>
                  <span>
                    <span className={s.code}>{a.email}</span>
                    <br />
                    <span className={`${s.small} ${s.muted}`}>{a.note}</span>
                  </span>
                  <Link className={`${s.btn} ${s.btnGhost} ${s.btnSmall}`} href={`/sign-in?email=${encodeURIComponent(a.email)}&next=/passport`}>
                    Sign in as this visitor
                  </Link>
                </li>
              ))}
              <li>
                <span className={`${s.small} ${s.muted}`}>Any other email address works too: Liwa creates a new visitor account when you sign in.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}
