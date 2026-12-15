'use client';

// One campaign on the Campaigns list: the whole card is a single tap target that opens the terms. Needs-answer cards
// also show the primary "Review and answer" inside (same destination, so there is no nested control).
import Link from 'next/link';
import { LocalizedText, useFormat, useT } from '@liwa/i18n';
import { Button, StatusChip, buttonClass } from '@liwa/ui';
import { ICON_FLIP_RTL, IconChevronRight } from '@liwa/ui/icons';
import { useBusiness } from '@/core/business';
import { SimBadge, moneyCopy } from '@/features/money';
import { campCopy } from './copy';
import { CHIP_TONE, type ChipState } from './state';
import type { CampaignEntry } from './use-campaigns';
import s from './campaigns.module.css';

export interface CampaignCardProps {
  entry: CampaignEntry;
  chip: ChipState;
  /** "New terms (v2) need your answer…" on the served card when a newer version waits. */
  newer?: { version: number; served: number | null } | null;
  /** Open Liwa Box orders of this campaign still to hand over (only when they can be attributed). */
  boxToDo?: number;
  onRetry?: () => void;
}

export function CampaignCard({ entry, chip, newer, boxToDo, onRetry }: CampaignCardProps) {
  const t = useT(campCopy);
  const tm = useT(moneyCopy);
  const fmt = useFormat();
  const { businessId, isVerified } = useBusiness();
  const { participation: p, detail } = entry;
  const href = `/${businessId}/campaigns/${p.id}`;
  const chipLabel = t(`chip.${chip}`, { n: p.campaignVersion });
  const needs = chip === 'INVITED' || chip === 'PROPOSED';

  if (!detail) {
    // The terms failed to load: a compact card with a retry, never a blank page.
    return (
      <div className={s.compact}>
        <div className={s.compactRow}>
          <span className={s.cardTitle}>{p.campaign?.name ? <LocalizedText value={p.campaign.name} /> : t('title')}</span>
          <StatusChip tone={CHIP_TONE[chip]} label={chipLabel} size="s" />
        </div>
        <div className={s.compactRow}>
          <span className={s.cardMeta}>{t('termsFailed')}</span>
          {onRetry && (
            <Button variant="secondary" size="s" onClick={onRetry}>
              {t('ui.retry')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  const terms = detail.campaignTerms;
  const rules = terms.rules;
  const plan = terms.fulfillmentPlan;
  const boxLine =
    terms.kind === 'BOX' && rules && terms.priceMinor !== undefined
      ? `${t('cardBox', { count: rules.itemCount, price: fmt.money(terms.priceMinor), min: rules.minimumDistinctBusinesses, max: rules.maximumDistinctBusinesses })}${
          plan ? ` · ${tm(`mode.${plan.mode}`)}` : ''
        }`
      : t(`kind.${terms.kind}`);

  // "3 products · you receive AED 15.00 per item · 50 each committed"
  let yours: string | null = null;
  if (!needs && p.products.length > 0) {
    const payouts = p.products.map((x) => x.payoutPerUnitMinor);
    const allocs = p.products.map((x) => x.allocatedQuantity);
    const min = Math.min(...payouts);
    const max = Math.max(...payouts);
    const payoutText = min === max ? t('payoutSame', { amount: fmt.money(min) }) : t('payoutRange', { min: fmt.money(min), max: fmt.money(max) });
    const unitsText = allocs.every((a) => a === allocs[0])
      ? t('unitsEach', { n: fmt.number(allocs[0]) })
      : t('unitsTotal', { n: fmt.number(allocs.reduce((a, b) => a + b, 0)) });
    yours = `${t('cardProducts', { count: p.products.length })} · ${payoutText} · ${unitsText}`;
  }

  return (
    <Link href={href} className={s.card}>
      <span className={s.cardHead}>
        <span className={s.cardTitle}>
          <LocalizedText value={terms.name} />
        </span>
        <StatusChip tone={CHIP_TONE[chip]} label={chipLabel} size="s" />
      </span>
      <span className={s.cardLine}>{boxLine}</span>
      <span className={s.cardMeta}>
        <span>{t('dates', { from: fmt.date(terms.startsAt), to: fmt.date(terms.endsAt) })}</span>
        {!needs && <span>{t('version', { n: p.campaignVersion })}</span>}
        {plan?.isSimulated && <SimBadge size="s" />}
      </span>
      {yours && <span className={s.cardLine}>{yours}</span>}
      {newer && (
        <span className={s.strip}>
          {newer.served !== null && newer.served !== newer.version
            ? t('newTerms', { n: newer.version, served: newer.served })
            : t('newTermsNotLive', { n: newer.version })}
        </span>
      )}
      {boxToDo !== undefined && boxToDo > 0 && <span className={s.cardLine}>{t('cardBoxOrders', { count: boxToDo })}</span>}
      {needs && !isVerified && <span className={s.cardMeta}>{t('notVerified')}</span>}
      {needs ? (
        <span className={`${buttonClass({ variant: 'primary', block: true })} ${s.cardCta}`}>
          {t('review')}
          <IconChevronRight size={18} className={ICON_FLIP_RTL} />
        </span>
      ) : (
        <span className={s.cardFoot}>
          <span />
          <IconChevronRight size={20} className={`${ICON_FLIP_RTL} ${s.chev}`} aria-hidden="true" />
        </span>
      )}
    </Link>
  );
}
