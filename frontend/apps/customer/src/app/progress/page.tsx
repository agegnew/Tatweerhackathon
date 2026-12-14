import type { CSSProperties } from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { BENEFICIARIES, HOLDER_FIELDS, MRZ, REPOSITORY_URL, ROADMAP, SNAPSHOT_DATE, STAMPS } from '../_landing/content';
import { kufi, plexMono, readex } from '../_landing/fonts';
import { LiveStatus } from '../_landing/live-status';
import styles from '../_landing/landing.module.css';

export const metadata: Metadata = {
  title: 'Liwa build progress, Tatweer Hackathon',
  description:
    'Liwa helps visitors discover local family businesses in Al Dhafra, pay at the stall, collect passport stamps and come back after the festival. Tatweer Hackathon, Track 2: Community.',
};

/** How far each inked stamp leans, so the page reads as stamped by hand. */
const TILTS = ['-4deg', '3deg', '-2deg', '5deg', '-3deg', '2deg'];

const nextStep = ROADMAP.findIndex((r) => !r.done);

export default function Home() {
  let inked = 0;
  return (
    <div className={`${styles.root} ${kufi.variable} ${readex.variable} ${plexMono.variable}`}>
      <div className={styles.wrap}>
        <header className={styles.header}>
          <Link href="/" className={styles.mark} style={{ color: 'inherit', textDecoration: 'none' }}>
            <span lang="ar" dir="rtl">
              ليوا
            </span>
            <span className={styles.markLatin}>Liwa</span>
          </Link>
          <nav className={styles.headerLinks} aria-label="Project links">
            <LiveStatus />
            <a href={REPOSITORY_URL}>Source on GitHub</a>
          </nav>
        </header>

        <main>
          <section className={styles.hero} aria-labelledby="hero-title">
            <div className={styles.heroText}>
              <h1 id="hero-title" className={styles.title}>
                A passport that brings visitors back to Liwa’s family businesses
              </h1>
              <p className={styles.lede}>
                Visitors find local producers before they arrive, pay at the stall, collect a stamp for every real visit and
                purchase, and reorder from home once the festival is over. Merchants keep the customers they met.
              </p>
              <div className={styles.actions}>
                <Link className={styles.primary} href="/">
                  Try the live app
                </Link>
                <a className={styles.secondary} href={REPOSITORY_URL}>
                  View the code on GitHub
                </a>
              </div>
            </div>
            <span className={styles.arabic} lang="ar" dir="rtl" aria-hidden="true">
              ليوا
            </span>
          </section>

          <section id="progress" className={styles.passport} aria-label={`Progress as of ${SNAPSHOT_DATE}`}>
            <div className={styles.dataPage}>
              <h2 className={styles.pageTitle}>
                <span>Community passport</span>
                <span className={styles.pageTitleArabic} lang="ar" dir="rtl">
                  جواز ليوا
                </span>
              </h2>
              <div className={styles.holder}>
                <div className={styles.photo} lang="ar" dir="rtl" aria-hidden="true">
                  ليوا
                </div>
                <dl className={styles.fields}>
                  {HOLDER_FIELDS.map((f) => (
                    <div key={f.label}>
                      <dt>{f.label}</dt>
                      <dd>{f.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <p className={styles.mrz} aria-hidden="true">
                {MRZ.join('\n')}
              </p>
            </div>

            <div className={styles.stampPage}>
              <h2 className={styles.stampsHeading}>Progress, stamped {SNAPSHOT_DATE}</h2>
              <ul className={styles.stamps}>
                {STAMPS.map((s) => {
                  const style = s.done ? ({ '--tilt': TILTS[inked % TILTS.length], '--i': inked++ } as CSSProperties) : undefined;
                  return (
                    <li key={s.title} className={`${styles.stamp} ${s.done ? styles.stampDone : styles.stampPending}`} style={style}>
                      <span className={styles.srOnly}>{s.done ? 'Done: ' : 'Next: '}</span>
                      <span className={styles.stampTitle}>{s.title}</span>
                      <span className={styles.stampValue}>{s.value}</span>
                      <span className={styles.stampDetail}>{s.detail}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>

          <section className={styles.section} aria-labelledby="gains-title">
            <h2 id="gains-title" className={styles.sectionTitle}>
              Who gains in Al Dhafra
            </h2>
            <dl className={styles.gains}>
              {BENEFICIARIES.map((b) => (
                <div key={b.who}>
                  <dt>{b.who}</dt>
                  <dd>{b.gain}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className={styles.section} aria-labelledby="road-title">
            <h2 id="road-title" className={styles.sectionTitle}>
              Road to the finals
            </h2>
            <ol className={styles.road}>
              {ROADMAP.map((r, i) => (
                <li key={r.step} data-done={r.done}>
                  <span className={styles.roadStep}>
                    {r.step}
                    <span className={styles.roadState}>{r.done ? 'Done' : i === nextStep ? 'Next' : 'Planned'}</span>
                  </span>
                  <span className={styles.roadDetail}>{r.detail}</span>
                </li>
              ))}
            </ol>
          </section>
        </main>

        <footer className={styles.footer}>
          <span>Built by Agegnew, Nati and Simeion for the Tatweer Hackathon, Track 2: Community.</span>
          <a href={REPOSITORY_URL}>github.com/agegnew/Tatweerhackathon</a>
        </footer>
      </div>
    </div>
  );
}
