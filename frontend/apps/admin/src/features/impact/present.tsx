'use client';

// "Present" (admin-programs §2.1, optional): the same numbers as three full-screen slides (Who / What / Proof) for the
// finals pitch. No extra calls. Arrow keys (mirrored in Arabic), swipe, or the buttons move; Esc closes. A native
// <dialog> keeps focus inside and makes the page behind inert.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { RegionalImpact } from '@liwa/api-client';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { IconChevronLeft, IconChevronRight, IconClose } from '@liwa/ui/icons';
import { formatPeriod, type Period } from '@liwa/utils';
import { impactCopy } from './copy';
import s from './impact.module.css';

interface Slide {
  title: string;
  figures: Array<{ value: ReactNode; label: string; note?: string }>;
}

export function PresentView({ open, onClose, data, period, regionName }: { open: boolean; onClose: () => void; data: RegionalImpact; period: Period; regionName: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d || !open) return;
    if (!d.open) d.showModal();
    return () => {
      if (d.open) d.close();
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={s.present}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {open && <Slides data={data} period={period} regionName={regionName} onClose={onClose} />}
    </dialog>
  );
}

function Slides({ data, period, regionName, onClose }: { data: RegionalImpact; period: Period; regionName: string; onClose: () => void }) {
  const t = useT(impactCopy);
  const f = useFormat();
  const { locale, dir } = useLocale();
  const [i, setI] = useState(0);
  const start = useRef<number | null>(null);
  const r = data.gains.recorded;
  const p = data.proof;
  const pct = (v: number, d: number) => (d > 0 ? ` (${f.percent(v / d)})` : '');

  const slides: Slide[] = [
    {
      title: t('who'),
      figures: [
        { value: f.number(data.who.verifiedBusinesses), label: t('tiles.verified') },
        { value: f.number(data.who.earningBusinesses), label: t('tiles.earning'), note: t('tiles.earningSub', { count: data.who.newlyEarningBusinesses }) },
        { value: f.number(data.who.campaignBusinesses), label: t('tiles.campaign') },
      ],
    },
    {
      title: t('what'),
      figures: [
        { value: <bdi>{f.money(r.netMinor)}</bdi>, label: t('tiles.net'), note: t('heroSplit', { gross: f.money(r.grossMinor), refunded: f.money(r.refundedMinor) }) },
        { value: <bdi>{f.money(r.inStoreNetMinor)}</bdi>, label: t('tiles.inStore'), note: `${t('tiles.online')}: ${f.money(r.onlineNetMinor)}` },
        { value: f.number(data.gains.rewardsRedeemed), label: t('tiles.rewards') },
      ],
    },
    {
      title: t('proof'),
      figures: [
        { value: f.number(p.customers), label: t('tiles.customers') },
        {
          value: p.customerOrders > 0 ? t('tiles.repeatOf', { value: f.number(p.repeatOrders), total: f.number(p.customerOrders) }) : '—',
          label: t('tiles.repeat'),
          note: p.customerOrders > 0 ? pct(p.repeatOrders, p.customerOrders).trim() : t('tiles.noOrders'),
        },
        { value: f.number(p.multiBusinessCustomers), label: t('tiles.multi') },
        { value: f.number(p.stampsAwarded.recorded), label: t('tiles.stamps') },
      ],
    },
  ];
  const go = (n: number) => setI(Math.max(0, Math.min(slides.length - 1, n)));
  const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
  const back = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
  const slide = slides[i];

  return (
    <div
      className={s.presentBody}
      role="region"
      aria-roledescription="carousel"
      aria-label={t('slides.label')}
      onKeyDown={(e) => {
        if (e.key === forward || e.key === 'PageDown' || e.key === ' ') go(i + 1);
        else if (e.key === back || e.key === 'PageUp') go(i - 1);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        start.current = e.clientX;
      }}
      onPointerUp={(e) => {
        if (start.current === null) return;
        const dx = e.clientX - start.current;
        start.current = null;
        if (Math.abs(dx) < 50) return;
        const towardsEnd = dir === 'rtl' ? dx > 0 : dx < 0;
        go(towardsEnd ? i + 1 : i - 1);
      }}
    >
      <div className={s.presentTop}>
        <span className={s.presentMeta}>
          {regionName} · {formatPeriod(period, locale)}
        </span>
        <button type="button" className={s.presentClose} onClick={onClose} aria-label={t('slides.close')} data-autofocus>
          <IconClose size={22} />
        </button>
      </div>
      <section className={s.presentSlide} aria-roledescription="slide" aria-label={t('slides.position', { n: i + 1, total: slides.length })} aria-live="polite">
        <h2 className={s.presentTitle}>{slide.title}</h2>
        <dl className={s.presentFigures}>
          {slide.figures.map((fig) => (
            <div key={fig.label} className={s.presentFigure}>
              <dt>{fig.label}</dt>
              <dd>
                <span className={s.presentValue}>{fig.value}</span>
                {fig.note && <span className={s.presentNote}>{fig.note}</span>}
              </dd>
            </div>
          ))}
        </dl>
        {data.includesDemoBusinesses && <p className={s.presentNote}>{t('summary.demo').trim()}</p>}
      </section>
      <div className={s.presentNav}>
        <button type="button" className={s.presentButton} onClick={() => go(i - 1)} disabled={i === 0} aria-label={t('slides.prev')}>
          {dir === 'rtl' ? <IconChevronRight size={24} /> : <IconChevronLeft size={24} />}
        </button>
        <span className={s.presentDots} aria-hidden="true">
          {slides.map((sl, n) => (
            <span key={sl.title} className={n === i ? s.dotOn : s.dot} />
          ))}
        </span>
        <span className={s.srOnly}>{t('slides.position', { n: i + 1, total: slides.length })}</span>
        <button type="button" className={s.presentButton} onClick={() => go(i + 1)} disabled={i === slides.length - 1} aria-label={t('slides.next')}>
          {dir === 'rtl' ? <IconChevronLeft size={24} /> : <IconChevronRight size={24} />}
        </button>
      </div>
    </div>
  );
}
