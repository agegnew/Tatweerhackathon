'use client';

// The stamp after a payment or a receipt claim (cust-pay §2.2.2), from `order.stampStatus` (else the checkout's
// loyaltyStatus). A stamp only shows in full colour once the backend has AWARDED it, and it animates once: on the change
// from pending to AWARDED seen in this tab (FE-017 "completed stamp appears once").
import type { ReactNode } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { dayOfMonth } from '@/core/format';
import u from '@/core/ui/ui.module.css';
import { StampCard } from '@/features/passport';
import { payCopy } from './copy';
import s from './pay.module.css';
import type { MerchantInfo } from './sale-parts';

export interface StampOutcomeProps {
  stampStatus: string | undefined;
  merchant: MerchantInfo;
  channel?: string;
  /** When the purchase happened (for the LIWA seal). */
  when?: string;
  /** True once, when this tab saw the stamp turn AWARDED. */
  isNew?: boolean;
  /** For UNCLAIMED (guest): the save action or instructions. */
  save?: ReactNode;
}

export function StampOutcome({ stampStatus, merchant, channel, when, isNew, save }: StampOutcomeProps) {
  const t = useT(payCopy);
  const f = useFormat();
  if (!stampStatus || stampStatus === 'PENDING_PAYMENT') return null;

  if (stampStatus === 'INELIGIBLE') {
    return <p className={`${u.notice}`}>{t('stamp.ineligible')}</p>;
  }

  if (stampStatus === 'UNCLAIMED') {
    return (
      <section className={`${u.card} ${u.cardPad} ${s.saveCard}`} aria-labelledby="save-title">
        <h2 id="save-title" className={u.h3}>
          {t('stamp.saveTitle')}
        </h2>
        {save ?? <p className={`${u.small} ${u.muted}`}>{t('stamp.saveAsk')}</p>}
      </section>
    );
  }

  const awarded = stampStatus === 'AWARDED';
  const reversed = stampStatus === 'REVERSED';
  const stamp = when ?? new Date().toISOString();
  const kind = channel === 'ONLINE' ? t('stamp.kindOnline') : channel === 'BOX' ? t('stamp.kindBox') : t('stamp.kindInPerson');
  const pill = awarded ? t('stamp.awarded') : reversed ? t('stamp.reversed') : t('stamp.notYet');
  const note =
    stampStatus === 'PENDING_FULFILLMENT'
      ? t('stamp.pendingFulfillment')
      : stampStatus === 'PENDING_SYNC'
        ? t('stamp.pendingSync')
        : reversed
          ? t('stamp.reversedBody')
          : null;

  return (
    <section className={u.stack} aria-labelledby="stamp-title">
      <div className={u.spread}>
        <h2 id="stamp-title" className={u.h2}>
          {t('stamp.title')}
        </h2>
        <span className={`${u.pill} ${awarded ? u.pillGreen : ''}`} role="status">
          {pill}
        </span>
      </div>
      <StampCard
        name={merchant.name}
        arabic={merchant.arabic && merchant.arabic !== merchant.name ? merchant.arabic : undefined}
        photo={merchant.photo}
        dateLabel={f.date(stamp, 'short')}
        day={dayOfMonth(stamp)}
        kind={kind}
        status={awarded ? undefined : pill}
        pending={!awarded}
        isNew={awarded && isNew}
      />
      {note && <p className={`${u.small} ${u.muted}`}>{note}</p>}
    </section>
  );
}
