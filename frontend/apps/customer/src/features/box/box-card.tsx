'use client';

// The Liwa Box entry on the Explore sheet, right after the "Plan my day" card (composed by cust-discovery). It shows
// only when a box is open: one box links straight to its builder, several to /box. Nothing while loading or on error.
import Link from 'next/link';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { photoUrl } from '@/core/photos';
import { ICON_FLIP_RTL, IconChevronRight } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { boxCopy } from './copy';
import { campaignShops, useBoxCampaigns } from './data';
import b from './box.module.css';

export function BoxCard() {
  const t = useT(boxCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const { boxes } = useBoxCampaigns();
  if (!boxes || boxes.length === 0) return null;
  const first = boxes[0];
  const href = boxes.length === 1 ? `/box/${first.id}` : '/box';
  return (
    <Link href={href} className={b.boxCard}>
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative background photo */}
      <img src={photoUrl('honey')} alt="" className={b.boxPhoto} />
      <span className={b.boxText}>
        <span className={b.boxTitle}>{t('name')}</span>
        {locale === 'en' && (
          <span className={`${u.arabic} ${b.boxArabic}`} lang="ar">
            {t('nameAr')}
          </span>
        )}
        <span className={b.boxLine}>
          {t('card.line', { count: first.rules.itemCount, shops: campaignShops(first).length, price: f.money(first.priceMinor) })}
        </span>
      </span>
      <span className={b.boxGo} aria-hidden="true">
        <IconChevronRight size={20} className={ICON_FLIP_RTL} />
      </span>
    </Link>
  );
}

/** "Build a Liwa Box" for empty states (the /orders empty state), only while a box is open. */
export function BuildBoxLink({ className }: { className?: string }) {
  const t = useT(boxCopy);
  const { boxes } = useBoxCampaigns();
  if (!boxes || boxes.length === 0) return null;
  return (
    <Link className={className ?? u.textButton} href={boxes.length === 1 ? `/box/${boxes[0].id}` : '/box'}>
      {t('rows.build')}
    </Link>
  );
}
